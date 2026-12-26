import fs from 'node:fs'
import path from 'node:path'
import type { BuildItem, Game, ModWorth, TradeLine, TradeMod } from '../shared/types.ts'
import { ROOT } from './config.ts'
import { BadRequest } from './errors.ts'

/** Modifiers that Path of Building and the trade site call by different numbers: physical damage on the weapon itself. */
const SAME: Record<number, number> = { 1805374733: 1509134228 }

/** Every modifier the trade site can look for, as Path of Building lists them: by where it comes from, then by its text. */
type Stats = Map<string, Map<string, string[]>>
const lists = new Map<string, Stats>()
const plain = (s: string) => s.replace(/\\n/g, ' ').replace(/\+(?=[#\d])/g, '').replace(/\s+/g, ' ').trim().toLowerCase()
function stats(g: Game): Stats {
  const file = path.join(ROOT, 'engine', g, 'src', 'Data', 'TradeSiteStats.lua'), made = fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs, key = `${g} ${made}`
  let all = lists.get(key)
  if (!all) {
    all = new Map()
    for (const [, from, id, text] of made ? fs.readFileSync(file, 'utf8').matchAll(/\["id"\] = "([a-z]+)\.([^"]+)",\s*\["text"\] = "((?:[^"\\]|\\.)*)"/g) : []) {
      const list = all.get(from) ?? all.set(from, new Map()).get(from)!, k = plain(text)
      list.set(k, [...list.get(k) ?? [], `${from}.${id}`])
      // the site says which kind of item a few of them are for, the item does not
      const short = k.replace(/ \((?:shields|charm|flask|global)\)$/, '')
      if (short !== k) list.set(short, [...list.get(short) ?? [], `${from}.${id}`])
    }
    lists.set(key, all)
  }
  return all
}

const vendored = new Map<Game, Set<string>>()
function known(g: Game) {
  let ids = vendored.get(g)
  if (!ids) {
    const text = fs.readFileSync(path.join(ROOT, 'public', 'vendor-data', g === 'poe1' ? 'apt' : 'ee2', 'data', 'en', 'stats.ndjson'), 'utf8')
    vendored.set(g, ids = new Set([...text.match(/\b(?:explicit|implicit)\.stat_\d+/g) ?? [], ...['explicit', 'implicit'].flatMap(k => [...stats(g).get(k)?.values() ?? []].flat())]))
  }
  return ids
}

/** Leaves a number only on the modifiers the site can look for: one it does not know spoils the whole search. */
export function searchable(g: Game, mods: ModWorth[] = []) {
  for (const m of mods) {
    if (!m.hash) continue
    const hash = SAME[m.hash] ?? m.hash
    m.hash = known(g).has(`${/Exarch|Eater/.test(m.type) ? 'implicit' : 'explicit'}.stat_${hash}`) ? hash : undefined
  }
}

const NUMBER = /\d+(?:\.\d+)?/g
/** The site writes some modifiers only one way round: "20% reduced" is then "-20% increased". */
const OPPOSITE: [RegExp, string][] = [[/\breduced\b/, 'increased'], [/\bincreased\b/, 'reduced'], [/\bless\b/, 'more'], [/\bmore\b/, 'less']]
/** Local modifiers have a text of their own on the site; the kind of item says which ones they are. Not knowing it, either will do. */
const LOCAL = { weapon: /attack speed|accuracy rating|culling strike/, armour: /armour|evasion rating|energy shield|block chance/ }

/** Which numbers of a line the site leaves open, from none to all: the text it has decides. */
function find(list: Map<string, string[]> | undefined, line: string, gear?: BuildItem['gear']) {
  const spots = [...line.matchAll(NUMBER)]
  if (!list || spots.length > 6) return null
  const wordings: [string, number][] = [[line, 1], ...OPPOSITE.filter(([a]) => a.test(line)).map(([a, b]): [string, number] => [line.replace(a, b), -1])]
  for (const [text, sign] of wordings) {
    const at = [...text.matchAll(NUMBER)]
    for (let all = 2 ** at.length - 1; all >= 0; all--) {
      const open = at.filter((_, i) => all & (1 << i))
      let out = '', from = 0
      for (const m of open) { out += text.slice(from, m.index).replace(/[+-]$/, '') + '#'; from = m.index + m[0].length }
      const k = plain(out + text.slice(from)), here = list.get(`${k} (local)`), any = list.get(k), local = gear ? gear !== 'other' && LOCAL[gear].test(k) && here : here && any && [...here, ...any], ids = local || any || list.get(k.endsWith('s') ? k.slice(0, -1) : `${k}s`) || list.get(`${k} passage`)
      if (ids) return { ids, sign, which: at.flatMap((_, i) => (all & (1 << i) ? [i] : [])) }
    }
  }
  return null
}
/** Whether the site has a modifier written like this, wherever it comes from. */
export function isMod(g: Game, line: string) {
  if (/#/.test(line) || !/\p{L}{2}/u.test(line)) return false
  const all = stats(g)
  return ['explicit', 'implicit', 'enchant', 'rune', 'desecrated', 'fractured', 'crafted', 'skill'].some(k => find(all.get(k), line))
}
/** The value the site compares: the average when a line has more than one. */
function valueOf(line: string | undefined, which: number[], sign: number) {
  const all = [...(line ?? '').matchAll(/[+-]?\d+(?:\.\d+)?/g)].map(m => Number(m[0])), some = which.map(i => all[i])
  return some.length && some.every(Number.isFinite) ? sign * some.reduce((a, b) => a + b, 0) / some.length : undefined
}

/** The modifiers of an item as the trade site knows them. A line that goes on under another is put together again. */
export function tradeMods(g: Game, lines: TradeLine[], gear?: BuildItem['gear']): TradeMod[] {
  const all = stats(g), out: TradeMod[] = []
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], from = l.kind === 'implicit' ? ['implicit', 'explicit', 'skill'] : l.kind === 'enchant' ? ['enchant'] : l.pick ? ['explicit', 'desecrated'] : ['explicit', 'skill']
    for (let n = Math.min(4, lines.length - i); n > 0; n--) {
      const part = lines.slice(i, i + n), join = (f: (x: TradeLine) => string | undefined) => part.map(x => f(x) ?? x.text).join(' ')
      const text = join(x => x.text), look = (k: string) => [find(all.get(k), text, gear) ?? []].flat()
      let hits = from.flatMap(look)
      if (!hits.length && l.kind !== 'enchant') hits = look('desecrated')
      if (!hits.length) continue
      const { which, sign } = hits[0], value = valueOf(text, which, sign), range = part.some(x => x.lo), lo = range ? valueOf(join(x => x.lo), which, sign) : undefined, hi = range ? valueOf(join(x => x.hi), which, sign) : undefined
      const ids = [...new Set((l.kind === 'implicit' ? hits.slice(0, 1) : hits).flatMap(h => h.ids))]
      const made = { ids, text: part.map(x => x.text).join(' / '), value, ...(lo !== undefined && hi !== undefined && lo !== hi ? { lo, hi } : {}), ...(l.pick ? { pick: true } : {}), ...(l.kind === 'implicit' || l.kind === 'enchant' ? { base: true } : {}) }
      // the same modifier twice, on an item that can have it from two places: the site adds them up
      const twin = out.find(m => m.ids[0] === ids[0] && !!m.base === !!made.base && m.value !== undefined && value !== undefined)
      if (twin) {
        if (twin.lo !== undefined || lo !== undefined) Object.assign(twin, { lo: (twin.lo ?? twin.value!) + (made.lo ?? value!), hi: (twin.hi ?? twin.value!) + (made.hi ?? value!) })
        const both = Math.round((twin.value! + value!) * 100) / 100
        Object.assign(twin, { text: twin.text.replace(String(twin.value), String(both)), value: both })
      } else if (!out.some(m => m.ids[0] === ids[0])) out.push(made)
      i += n - 1
      break
    }
  }
  return out
}

export function tradeFor(b: { game: Game; item: Pick<BuildItem, 'rarity' | 'lines' | 'trade' | 'gear'> }): { mods: TradeMod[] } {
  if (!['poe1', 'poe2'].includes(b.game) || !Array.isArray(b.item?.lines)) throw new BadRequest('Item non valido.')
  const mods = tradeMods(b.game, b.item.trade ?? b.item.lines.map(text => ({ text: text.replace(/ \(Not supported in PoB yet\)$/, '') })), b.item.gear)
  // found before the hub kept the rolls: what is written is the middle one, and a little less will do
  if (!b.item.trade && ['UNIQUE', 'RELIC'].includes(b.item.rarity)) for (const m of mods) if (m.value !== undefined && m.value > 0) Object.assign(m, { lo: m.value * .8, hi: m.value * 1.2 })
  return { mods }
}
