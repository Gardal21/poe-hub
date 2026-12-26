import type { CraftMod, CraftSeries, GearItem } from './types.ts'

const NUMBER = /-?\d[\d.]*/g
/** A line without its numbers: the same for every tier and every roll. */
export const skeleton = (text: string) => text.replace(/[+-]?\(?-?\d[\d.]*(?:-[\d.]+)?\)?/g, '#').replace(/\s+/g, ' ').trim().toLowerCase()
/** The lowest and highest value of each number of a line. */
const ranges = (text: string) => [...text.matchAll(/\((-?\d[\d.]*)-(-?\d[\d.]*)\)|-?\d[\d.]*/g)].map(r => [r[1] ?? r[0], r[2] ?? r[0]].map(x => Math.abs(Number(x))).sort((a, b) => a - b) as [number, number])
const values = (text: string) => (text.match(NUMBER) ?? []).map(x => Math.abs(Number(x)))
/** Whether every value of a line falls in the range of its tier. */
export const within = (tier: string[], lines: string[]) => { const got = values(lines.join('/')); return ranges(tier.join('/')).every(([lo, hi], i) => got[i] >= lo && got[i] <= hi) }

/** Sources that give an item one modifier at most. */
export const ONE: Partial<Record<CraftSeries['source'], string>> = { veiled: 'Un item può avere un solo mod svelato', bloodforged: 'Un item può avere un solo mod Bloodforged', emotion: 'Un jewel può avere un solo mod dato da una Liquid Emotion' }
/** An item to make again: its modifiers become the wanted ones, each with its tier. `lost`: those that cannot be asked for. */
export function wantsOf(mods: CraftMod[], list: CraftSeries[]): { wants: Map<string, number>; lost: string[] } {
  const wants = new Map<string, number>(), lost: string[] = [], taken: CraftSeries[] = [], middle = (text: string) => { const r = ranges(text)[0]; return r ? r[0] + r[1] : 0 }
  for (const m of mods) {
    let s = m.tier ? list.find(x => x.key === m.key && x.source !== 'genesis') : undefined, tier = m.tier
    if (!s && m.crafted) {
      // what the bench gave: the best tier it is still worth, or the last one
      const text = m.text.join(' / ')
      s = list.find(x => x.side === m.side && x.bench && skeleton(x.bench.text) === skeleton(text))
      if (s) tier = (s.tiers.findIndex(t => middle(t.text[0]) <= middle(text)) + 1) || s.tiers.length
    }
    if (!s || taken.some(x => (x.side === s.side && x.group === s.group) || (ONE[s.source] && x.source === s.source))) { lost.push(m.text.join(' / ') || m.affix || 'un mod che non riconosco'); continue }
    taken.push(s); wants.set(s.key, tier)
  }
  return { wants, lost }
}

type Line = GearItem['mods'][number]
interface Option { s: CraftSeries; at: number; lines: { i: number; ranges: [number, number][] }[] }

/**
 * Which modifiers make the lines of an item: the game shows only the sums, so two that give the same thing become one line.
 * Looks for the fewest that explain every value, at most `most` on each side; what nothing explains is kept as it is.
 */
export function explain(lines: Line[], list: CraftSeries[], most = 3): CraftMod[] {
  const named = lines.map(l => skeleton(l.text)), rolled = lines.map(l => values(l.text)), options: Option[] = []
  for (const s of list) {
    const at = s.tiers[0].text.map(t => named.indexOf(skeleton(t)))
    if (at.includes(-1) || new Set(at).size < at.length || s.source === 'genesis') continue
    s.tiers.forEach((t, n) => options.push({ s, at: n, lines: at.map((i, j) => ({ i, ranges: ranges(t.text[j]) })) }))
  }
  // the bench gives values of its own, below the ones of the table; the emotions of PoE 2 do not
  const bench = !list.some(s => s.source === 'emotion'), own = lines.map(l => bench && !!l.crafted), weight = (o: Option) => Math.log(o.s.tiers[o.at].weight || 0.5) + (o.s.source === 'normal' ? 0 : -4)
  let best: { score: number; picks: Option[]; left: number[] } = { score: -Infinity, picks: [], left: lines.map((_, i) => i) }, budget = 40_000
  const low = rolled.map(v => v.map(() => 0)), high = rolled.map(v => v.map(() => 0)), picks: Option[] = [], left: number[] = [], count = { Prefix: 0, Suffix: 0 }
  const fits = (i: number) => rolled[i].every((v, n) => v >= low[i][n] - 0.051 && v <= high[i][n] + 0.051)
  const visit = (from: number, score: number) => {
    if (budget-- < 0 || score <= best.score) return
    let i = from
    // the lines before are settled; one touched later by a modifier with two lines is looked at again at the end
    while (i < lines.length && (own[i] || left.includes(i) || (picks.some(p => p.lines.some(l => l.i === i)) && fits(i)))) i++
    if (i === lines.length) {
      if (lines.every((_, j) => own[j] || left.includes(j) || fits(j))) best = { score, picks: [...picks], left: [...left, ...lines.flatMap((_, j) => (own[j] ? [j] : []))] }
      return
    }
    for (const o of options) {
      if (count[o.s.side] >= most || !o.lines.some(l => l.i === i) || picks.some(p => p.s.group === o.s.group && p.s.side === o.s.side)) continue
      if (o.lines.some(l => own[l.i] || left.includes(l.i) || l.ranges.some(([lo], n) => low[l.i][n] + lo > rolled[l.i][n] + 0.051))) continue
      const move = (by: 1 | -1) => { count[o.s.side] += by; for (const l of o.lines) l.ranges.forEach(([lo, hi], n) => { low[l.i][n] += by * lo; high[l.i][n] += by * hi }) }
      move(1); picks.push(o)
      visit(i, score - 20 + weight(o))
      picks.pop(); move(-1)
    }
    if (!picks.some(p => p.lines.some(l => l.i === i))) { left.push(i); visit(i + 1, score - 200); left.pop() }
  }
  visit(0, 0)
  const flags = (l: Line) => ({ ...(l.fractured ? { fractured: true } : {}), ...(l.desecrated ? { special: true } : {}), ...(l.crafted && !bench ? { crafted: true } : {}) })
  const mods = best.picks.map((o): CraftMod => {
    const t = o.s.tiers[o.at], mine = o.lines.map(l => lines[l.i]), shared = o.lines.some(l => best.picks.some(p => p !== o && p.lines.some(x => x.i === l.i)))
    return { key: o.s.key, side: o.s.side, group: o.s.group, tier: o.at + 1, level: t.level, affix: t.affix, text: shared ? t.text : mine.map(l => l.text), ...Object.assign({}, ...mine.map(flags)), ...(['veiled', 'desecrated'].includes(o.s.source) ? { special: true } : {}), ...(o.s.source === 'bloodforged' ? { fractured: true } : {}), ...(o.s.source === 'emotion' ? { crafted: true } : {}) }
  })
  for (const i of best.left) {
    const l = lines[i], room = (side: 'Prefix' | 'Suffix') => mods.filter(m => m.side === side).length < most
    // quality or a special base can push a value out of its range: it is still that modifier, and its best tier
    const like = !own[i] && list.filter(s => s.tiers[0].text.length === 1 && skeleton(s.tiers[0].text[0]) === named[i] && (!l.side || s.side === l.side) && room(s.side) && !mods.some(m => m.group === s.group && m.side === s.side)).sort((x, y) => Number(y.source === 'normal') - Number(x.source === 'normal'))[0]
    if (like) {
      const at = like.tiers.findIndex(t => ranges(t.text[0]).every(([lo], n) => rolled[i][n] >= lo))
      if (at >= 0) { const t = like.tiers[at]; mods.push({ key: like.key, side: like.side, group: like.group, tier: at + 1, level: t.level, affix: t.affix, text: [l.text], ...flags(l) }); continue }
    }
    let side = l.side ?? list.find(s => s.tiers[0].text.some(t => skeleton(t) === named[i]))?.side ?? 'Suffix'
    if (!room(side)) side = side === 'Prefix' ? 'Suffix' : 'Prefix'
    if (room(side)) mods.push({ key: `altro-${i}`, side, group: `altro-${i}`, tier: 0, level: 1, affix: '', text: [l.text], ...flags(l), ...(l.crafted ? { crafted: true } : {}) })
  }
  return mods
}

/** "+(41-45)% to Fire Resistance" is "Fire Resistance": enough to name a modifier in a sentence. */
export function brief(text: string[]) {
  const s = text.map(l => l.replace(/[+-]?\(?-?\d[\d.]*(?:-[\d.]+)?\)?%?/g, ' ').replace(/\s+/g, ' ').trim().replace(/^to (?=\S)/, '').replace(/^Adds to /, 'Adds ')).join(' e ')
  return s.charAt(0).toUpperCase() + s.slice(1)
}
const one = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 1 }), whole = new Intl.NumberFormat('it-IT', { notation: 'compact', maximumFractionDigits: 1 })
/** A chance in words. */
export const odds = (p: number) => (p > 0.9995 ? 'sicuro' : p >= 0.01 ? `${one.format(p * 100)}%` : p > 0 ? `1 su ${whole.format(Math.round(1 / p))}` : 'mai')
