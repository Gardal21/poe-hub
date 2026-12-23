import type { Game, GameConfig, League } from '../shared/types.ts'
import { DAY, GAMES, HOUR, USER_AGENT, currentLeague, registry, startOf } from './config.ts'
import { db } from './db.ts'

export interface Market { league: string; market_pair: [string, string]; volume_traded: Record<string, number> }

/**
 * Volume-weighted price of every item in one league-hour, in base currency.
 * Uses quantities that actually changed hands, so unfilled price-fixing offers do not count.
 */
export function priceHour(markets: Market[], league: string, cfg: Pick<GameConfig, 'base' | 'refs'>) {
  const traded = markets.filter(m => m.league === league && m.market_pair.every(i => m.volume_traded[i] > 0))
  const rate = new Map([[cfg.base.id, 1]])
  for (const ref of cfg.refs) {
    const m = traded.find(m => m.market_pair.includes(ref) && m.market_pair.includes(cfg.base.id))
    if (m) rate.set(ref, m.volume_traded[cfg.base.id] / m.volume_traded[ref])
  }
  const out = new Map<string, { qty: number; val: number }>()
  for (const m of traded) {
    const [a, b] = m.market_pair
    for (const [item, ref] of [[a, b], [b, a]]) {
      const r = rate.get(ref)
      if (r === undefined || item === cfg.base.id) continue
      const acc = out.get(item) ?? { qty: 0, val: 0 }
      acc.qty += m.volume_traded[item]
      acc.val += m.volume_traded[ref] * r
      out.set(item, acc)
    }
  }
  return out
}

const RECENT = 72 * HOUR
const ARCHIVE_DAYS = 90

/** Which hours to keep: every hour lately, every 6 hours earlier in this league, one a day for past leagues. */
export function wantedHours(leagues: League[], current: League, now: number) {
  const last = Math.floor(now / HOUR) * HOUR - HOUR
  const live: number[] = []
  for (let h = last; h >= startOf(current); h -= HOUR) {
    if (h > last - RECENT || h % (6 * HOUR) === 0) live.push(h)
  }
  const archive: number[] = []
  for (const l of leagues) {
    if (l.id === current.id) continue
    const next = leagues.find(o => startOf(o) > startOf(l))
    const end = Math.min(startOf(l) + ARCHIVE_DAYS * DAY, next ? startOf(next) : Infinity)
    for (let h = startOf(l) + 20 * HOUR; h < end; h += DAY) archive.push(h)
  }
  return { live, archive }
}

const stmt = {
  has: db.prepare('SELECT 1 FROM hours WHERE game = ? AND hour = ?'),
  addHour: db.prepare('INSERT OR IGNORE INTO hours VALUES (?, ?)'),
  addSeries: db.prepare('INSERT OR IGNORE INTO series (game, league, item) VALUES (?, ?, ?)'),
  series: db.prepare('SELECT id FROM series WHERE game = ? AND league = ? AND item = ?'),
  addPx: db.prepare('INSERT OR REPLACE INTO px VALUES (?, ?, ?, ?)'),
  unknown: db.prepare(`INSERT INTO unknown_leagues VALUES (?, ?, ?, ?)
    ON CONFLICT DO UPDATE SET markets = excluded.markets, first_seen = MIN(first_seen, excluded.first_seen)`),
}

async function fetchHour(game: Game, hour: number): Promise<Market[]> {
  const url = `https://web.poecdn.com/api/currency-exchange/${game === 'poe2' ? 'poe2/' : ''}${hour}`
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(60_000) }).catch((e: Error) => e)
    if (!(res instanceof Error)) {
      if (res.ok) return (await res.json()).markets
      if (res.status !== 429 && res.status < 500) throw new Error(`${url}: HTTP ${res.status}`)
    }
    if (attempt === 3) throw new Error(`${url}: ${res instanceof Error ? res.message : `HTTP ${res.status}`}`)
    const retryAfter = res instanceof Error ? 0 : Number(res.headers.get('retry-after')) || 0
    await new Promise(r => setTimeout(r, Math.max(retryAfter, 2 ** attempt * 2) * 1000))
  }
}

function store(game: Game, hour: number, markets: Market[], isLive: boolean) {
  const cfg = registry[game]
  db.exec('BEGIN')
  try {
    for (const l of cfg.leagues) {
      for (const [item, { qty, val }] of priceHour(markets, l.id, cfg)) {
        stmt.addSeries.run(game, l.id, item)
        stmt.addPx.run((stmt.series.get(game, l.id, item) as { id: number }).id, hour, qty, val)
      }
    }
    if (isLive) {
      const count = new Map<string, number>()
      for (const m of markets) count.set(m.league, (count.get(m.league) ?? 0) + 1)
      for (const [id, n] of count) {
        if (isNewPublicLeague(id, n, cfg)) stmt.unknown.run(game, id, n, hour)
      }
    }
    stmt.addHour.run(game, hour)
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}

/** Skips private leagues "(PL123)", permanent leagues and hardcore/ruthless variants. */
export function isNewPublicLeague(id: string, markets: number, cfg: GameConfig) {
  return markets >= 100 && !/\(PL\d+\)$/.test(id) && !/^(Standard|Hardcore|HC|Ruthless|Early Access)\b/.test(id) && !cfg.leagues.some(l => l.id === id)
}

export const sync = { running: false, error: null as string | null, version: 0 }

export function missing(game: Game, now = Date.now() / 1000) {
  const { live, archive } = wantedHours(registry[game].leagues, currentLeague(game), now)
  const need = (hs: number[]) => hs.filter(h => !stmt.has.get(game, h))
  return { live: need(live), archive: need(archive) }
}

/** Current leagues first, newest hours first; then past leagues. Four requests at a time. */
export async function runSync() {
  if (sync.running) return
  sync.running = true
  sync.error = null
  try {
    const todo = GAMES.map(g => ({ g, ...missing(g) }))
    const jobs = [
      ...todo.flatMap(t => t.live.map((h, i) => ({ g: t.g, h, i, live: true }))).sort((a, b) => a.i - b.i),
      ...todo.flatMap(t => t.archive.map((h, i) => ({ g: t.g, h, i, live: false }))).sort((a, b) => a.i - b.i),
    ]
    const worker = async () => {
      for (let j = jobs.shift(); j; j = jobs.shift()) {
        const markets = await fetchHour(j.g, j.h)
        // the newest hour may not be published yet: leave it for the next run
        if (!markets.length && j.h > Date.now() / 1000 - 6 * HOUR) continue
        store(j.g, j.h, markets, j.live)
        sync.version++
      }
    }
    const results = await Promise.allSettled(Array.from({ length: 4 }, worker))
    const failed = results.find(r => r.status === 'rejected')
    if (failed) sync.error = String(failed.reason.message ?? failed.reason)
  } finally {
    sync.running = false
  }
}

/** After registering a league, forget its hours so they are fetched again with it included. */
export function forgetHoursSince(game: Game, hour: number) {
  db.prepare('DELETE FROM hours WHERE game = ? AND hour >= ?').run(game, hour)
  db.prepare('DELETE FROM unknown_leagues WHERE game = ?').run(game)
}
