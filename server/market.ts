import type { Game, HistorySeries, League, LeagueDiff, Market, MarketRow, Outlook } from '../shared/types.ts'
import { DAY, DIVINE, HOUR, currentLeague, dayOf, registry, startOf } from './config.ts'
import { db } from './db.ts'
import { sync } from './exchange.ts'
import { describe } from './gamedata.ts'

type Sums = { qty: number; val: number }
/** item -> league day -> traded quantity and value */
type Daily = Map<string, Map<number, Sums>>

const dailyStmt = db.prepare(`
  SELECT s.item, CAST((p.hour - :start) / ${DAY} AS INTEGER) + 1 AS day, SUM(p.qty) AS qty, SUM(p.val) AS val
  FROM series s JOIN px p ON p.series = s.id
  WHERE s.game = :game AND s.league = :league AND p.hour >= :start GROUP BY s.item, day`)
const windowStmt = db.prepare(`
  SELECT s.item, SUM(p.qty) AS qty, SUM(p.val) AS val, COUNT(*) AS n
  FROM series s JOIN px p ON p.series = s.id
  WHERE s.game = ? AND s.league = ? AND p.hour > ? AND p.hour <= ? GROUP BY s.item`)
const lastStmt = db.prepare('SELECT MAX(hour) AS h FROM hours WHERE game = ?')

let cached = { version: -1, daily: new Map<string, Daily>() }
function daily(g: Game, l: League): Daily {
  if (cached.version !== sync.version) cached = { version: sync.version, daily: new Map() }
  const key = `${g}/${l.id}`
  let out = cached.daily.get(key)
  if (!out) {
    out = new Map()
    for (const r of dailyStmt.all({ game: g, league: l.id, start: startOf(l) }) as { item: string; day: number; qty: number; val: number }[]) {
      if (!out.has(r.item)) out.set(r.item, new Map())
      out.get(r.item)!.set(r.day, r)
    }
    cached.daily.set(key, out)
  }
  return out
}

const price = (s?: Sums) => (s && s.qty > 0 ? s.val / s.qty : null)

/** Volume-weighted price over a three-day window, to steady thin days. */
export function around(days: Map<number, Sums> | undefined, day: number) {
  const sum = { qty: 0, val: 0 }
  for (let d = day - 1; d <= day + 1; d++) {
    const s = days?.get(d)
    if (s) { sum.qty += s.qty; sum.val += s.val }
  }
  return price(sum)
}

export function median(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

const MIN_LEAGUES = 2
export function outlook(past: Daily[], item: string, day: number): Outlook | null {
  const base: number[] = [], div: number[] = []
  for (const l of past) {
    const from = around(l.get(item), day), to = around(l.get(item), day + 7)
    const dFrom = item === DIVINE ? from : around(l.get(DIVINE), day), dTo = item === DIVINE ? to : around(l.get(DIVINE), day + 7)
    if (from && to && dFrom && dTo) {
      base.push(to / from - 1)
      div.push(to / dTo / (from / dFrom) - 1)
    }
  }
  return base.length < MIN_LEAGUES ? null : { leagues: base.length, base: median(base), div: median(div) }
}

export function lastHour(g: Game) {
  return (lastStmt.get(g) as { h: number | null }).h
}

export function market(g: Game): Market {
  const cfg = registry[g], league = currentLeague(g), last = lastHour(g)
  const day = dayOf(league, Date.now() / 1000)
  if (!last) return { league, day, divPrice: null, divCh1: null, updated: null, rows: [] }

  const win = (from: number, to: number) => new Map((windowStmt.all(g, league.id, last - from * HOUR, last - to * HOUR) as (Sums & { item: string; n: number })[]).map(r => [r.item, r]))
  // current price: last 6 hours, or the last day for items that trade rarely
  const now6 = win(6, 0), now24 = win(24, 0)
  // comparison windows are 12 hours wide because older hours are stored every 6 hours
  const ago1 = win(30, 18), ago7 = win(174, 162)
  const at = (w: Map<string, Sums>, item: string) => (item === cfg.base.id ? 1 : price(w.get(item)))
  const cur = (item: string) => at(now6, item) ?? at(now24, item)
  const div = cur(DIVINE), div1 = at(ago1, DIVINE), div7 = at(ago7, DIVINE)
  const past = cfg.leagues.filter(l => l.id !== league.id).map(l => daily(g, l))

  const rows: MarketRow[] = []
  for (const [item, s] of now24) {
    const p = cur(item)
    if (!p || !div) continue
    const p1 = at(ago1, item), p7 = at(ago7, item)
    const change = (a: number, b: number | null) => (b ? a / b - 1 : null)
    rows.push({
      id: item, ...describe(g, item), price: p, priceDiv: p / div,
      ch1: change(p, p1), ch7: change(p, p7),
      ch1Div: p1 && div1 ? change(p / div, p1 / div1) : null, ch7Div: p7 && div7 ? change(p / div, p7 / div7) : null,
      flow: s.val / 24, outlook: outlook(past, item, day),
    })
  }
  rows.sort((a, b) => b.flow - a.flow)
  return { league, day, divPrice: div, divCh1: div && div1 ? div / div1 - 1 : null, updated: last + HOUR, rows }
}

/** Item ids traded on enough days to count as part of a league, not a one-off. */
export const regulars = (d: Daily, minDays: number) => new Set([...d].filter(([, days]) => days.size >= minDays).map(([id]) => id))

export function leagueDiff(g: Game): LeagueDiff {
  const cur = currentLeague(g), older = registry[g].leagues.filter(l => startOf(l) < startOf(cur))
  const previous = older.at(-1) ?? null
  if (!previous) return { previous, added: [], gone: [] }
  const now = daily(g, cur), before = older.map(l => daily(g, l))
  const named = (ids: Iterable<string>) => [...ids].map(id => ({ id, name: describe(g, id).name })).sort((a, b) => a.name.localeCompare(b.name))
  return {
    previous,
    added: named([...regulars(now, 2)].filter(id => !before.some(d => d.has(id)))),
    gone: named([...regulars(daily(g, previous), 5)].filter(id => !now.has(id))),
  }
}

export function history(g: Game, item: string): HistorySeries[] {
  return registry[g].leagues.map(l => {
    const d = daily(g, l), div = d.get(DIVINE)
    const points = [...(d.get(item) ?? new Map<number, Sums>())].flatMap(([day, s]) => {
      const base = price(s), dv = price(div?.get(day))
      return base ? [{ day, base, div: dv ? base / dv : null }] : []
    }).sort((a, b) => a.day - b.day)
    return { league: l, current: l.id === registry[g].current, points }
  }).filter(s => s.points.length)
}
