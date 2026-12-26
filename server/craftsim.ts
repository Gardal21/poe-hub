import type { CraftItem, CraftMod } from '../shared/types.ts'
import { keyOf, sideOf, type Series } from './craft.ts'
import type { Cost, RawMod } from './craftdata.ts'
import { LOST, RECOMBINED, type Op, type Side } from './craftmath.ts'
import { FRESH, resists, type Spare, type Way, type Workshop } from './craftways.ts'

/** The state of an item with respect to the goal. */
export function readItem(shop: Workshop, item: CraftItem): number {
  const { k } = shop.model, found = shop.wants.map(shop.series), status = found.map(() => 0), junk: [number, number] = [0, 0]
  const locked = found.map(() => false), held: [number, number] = [0, 0]
  let mark = 0, made = 0
  for (const m of item.mods) {
    const i = found.findIndex(s => (s.group === m.group || s.key === m.key) && s.side === m.side), at = i >= 0 ? i + 1 : k + 1 + sideOf(m)
    if (i >= 0) locked[i] = !!m.fractured; else if (m.fractured) held[sideOf(m)] = Math.min(3, held[sideOf(m)] + 1)
    if (i >= 0) status[i] = m.key === found[i].key && m.tier > 0 && m.tier <= shop.wants[i].tier ? 1 : 2
    else junk[sideOf(m)] = Math.min(3, junk[sideOf(m)] + 1)
    if (m.special) mark = at
    if (m.crafted) made = at
  }
  if (item.corrupted && !(item.rarity === 2 && status.every(x => x === 1))) return LOST
  return shop.model.code({ rarity: item.rarity, zone: item.influenced ? 1 : 0, mark, made, locked, held, status, junk })
}

/** What the simulator tells about an action: the options of a reveal, and what was spent on items made apart. */
export interface Witness { offered: string[][]; spent: Cost }

const onItem = (s: Series, i: number): CraftMod => ({ key: s.key, side: s.side, group: s.group, tier: i + 1, level: s.tiers[i].level, affix: s.tiers[i].affix, text: s.tiers[i].text })
const pick = <T>(all: T[], weight: (x: T) => number, rnd: () => number): T | undefined => { let x = rnd() * all.reduce((n, y) => n + weight(y), 0); return all.find(y => (x -= weight(y)) < 0) ?? all.at(-1) }

/** Makes one of the items for another, the way the plan does it. */
export function make(spare: Spare, rnd: () => number, seen?: Witness): CraftItem {
  let item: CraftItem = { rarity: 0, mods: [] }
  seen?.spent.push([FRESH, 1])
  for (;;) {
    const s = spare.space.reach(readItem(spare.shop, item)), a = spare.space.action(spare.sol, s), w = a && spare.shop.ways[a.rule]
    if (!w || w.id === 'take') return item
    seen?.spent.push(...w.parts)
    item = play(spare.shop, w, item, rnd) ?? item
  }
}

/** Does to a real item what the orb does in the game; null when the game would refuse. */
export function play(shop: Workshop, way: Way, item: CraftItem, rnd: () => number, seen?: Witness): CraftItem | null {
  let { rarity, mods, influenced } = item
  const { list, later } = shop.t, count = (side: Side) => mods.filter(m => sideOf(m) === side).length, { most } = shop.model, cap = () => (rarity === 2 ? most : rarity)
  if (way.id === FRESH) return { rarity: 0, mods: [] }
  if (item.corrupted || !shop.model.fits(way.needs, readItem(shop, item))) return null
  const taken = () => new Set(mods.map(m => m.group)), room = (side?: Side) => [0, 1].map(x => count(x as Side) < cap() && (side === undefined || side === x))
  const add = (draw: number, side?: Side, like = false, fractured = false) => {
    // a modifier typed or pasted has no types: the ones of its series are looked up
    const types = like ? [...new Set(mods.flatMap(m => list.find(s => s.key === m.key)?.tags ?? []))] : undefined, open = room(side), full = taken()
    const hit = pick(shop.pool(draw, later && !influenced, types).filter(x => open[x.side] && !full.has(x.s.group)), x => x.w, rnd)
    if (!hit) return false
    mods = [...mods, fractured ? { ...onItem(hit.s, hit.i), fractured } : onItem(hit.s, hit.i)]
    return true
  }
  /** Three options, and the one that suits the goal best. */
  const reveal = (op: Pick<Extract<Op, { do: 'reveal' }>, 'first' | 'rest' | 'side' | 'again'>, special: boolean) => {
    const from = [op.first, op.rest, op.rest].map(d => shop.pool(d, later && !influenced)), full = taken(), open = room(op.side).map((ok, side) => ok && from.some(p => p.some(x => x.side === side && !full.has(x.s.group))))
    const side = pick(([0, 1] as const).filter(x => open[x]), () => 1, rnd)
    if (side === undefined) return false
    const total = (i: number) => [op.first, op.rest, op.rest].reduce((n, d) => n + shop.draws[d].good[i], 0)
    // the rarest wanted one, then a harmless one, then one with a tier too low
    const worth = (m: CraftMod) => { const i = shop.wants.findIndex(w => { const s = shop.series(w); return s.group === m.group && s.side === m.side }); return i < 0 ? 0 : m.key === shop.wants[i].key && m.tier <= shop.wants[i].tier ? 1 + 1 / (1 + total(i)) : -1 }
    const three = () => { const out: CraftMod[] = []; for (const p of from) { const x = pick(p.filter(y => y.side === side && !full.has(y.s.group) && !out.some(m => m.group === y.s.group)), y => y.w, rnd); if (x) out.push(onItem(x.s, x.i)) } seen?.offered.push(out.map(m => m.text.join(' / '))); return out.sort((a, b) => worth(b) - worth(a)) }
    let [best] = three()
    if (op.again && !(worth(best) > 0)) [best] = three()
    mods = [...mods, special ? { ...best, special: true } : best]
    return true
  }
  /** Whether it is worth keeping, and how much the others are worth: the special ones go first, then the lowest tiers. */
  const good = (m: CraftMod) => shop.wants.some(w => w.key === m.key && m.tier > 0 && m.tier <= w.tier)
  const useless = (m: CraftMod) => (shop.wants.some(w => { const s = shop.series(w); return s.group === m.group && s.side === m.side }) ? 1000 : 0) + (m.special ? 200 : m.crafted ? 100 : 0) + (m.tier || 50)
  const ops: Op[] = [...way.ops]
  let last: CraftMod | undefined
  for (let at = 0; at < ops.length; at++) {
    const op = ops[at]
    if (op.do === 'rarity') rarity = op.to === 0 && mods.length ? 1 : op.to
    else if (op.do === 'clear') mods = mods.filter(m => m.fractured || sideOf(m) === op.keep)
    else if (op.do === 'add') { if (!add(op.draw, op.side, op.like)) return null }
    else if (op.do === 'fill') { const total = pick(op.totals, x => x[1], rnd)![0]; while (mods.length < total && add(op.draw)); }
    else if (op.do === 'remove') {
      if (op.full && (op.side === undefined ? mods.length < 2 * most : count(op.side) < most)) continue
      const forced = op.room !== undefined && count(op.room) >= most ? op.room : undefined, only = op.side ?? forced
      if (forced !== undefined && op.side !== undefined && op.side !== forced) return null
      let loose = mods.filter(m => !m.fractured && (only === undefined || only === sideOf(m)) && (!op.marked || m.special))
      if (op.blank && loose.length && rnd() < op.blank / (loose.length + op.blank)) continue
      if (op.lowest) { const min = Math.min(...loose.map(m => m.level)); loose = loose.filter(m => m.level === min) }
      const gone = pick(loose, () => 1, rnd)
      if (!gone) return null
      last = gone; mods = mods.filter(m => m !== gone)
    } else if (op.do === 'fracture') { const m = pick(mods.filter(x => !x.special), () => 1, rnd)!; mods = mods.map(x => (x === m ? { ...x, fractured: true } : x)) }
    else if (op.do === 'flux') {
      const other = ['Fire', 'Cold', 'Lightning'].filter(e => e !== op.to), m = pick(mods.filter(x => !x.fractured && resists(x.text, other)), () => 1, rnd)
      if (!m) return null
      // chaos has fewer tiers, and lower ones
      const low = (n: number) => (op.to === 'Chaos' ? [4, 8, 12, 16, 16, 20, 20, 24][Math.min(7, Math.floor((n - 6) / 5))] ?? 4 : n), text = m.text[0].replace(/(Fire|Cold|Lightning) Resistance$/, `${op.to} Resistance`)
      const number = Number(text.match(/\d+/)![0]), least = /Maximum/.test(text) ? number : low(number)
      const s = list.find(x => x.source === 'normal' && x.side === m.side && resists(x.tiers[0].text, [op.to]) && /Maximum/.test(x.tiers[0].text[0]) === /Maximum/.test(text)), i = s ? s.tiers.findIndex(y => Number(y.text[0].match(/\d+/)![0]) <= least) : -1
      if (s && mods.some(x => x !== m && x.group === s.group)) return null
      mods = mods.map(x => (x !== m ? x : s && i >= 0 ? onItem(s, i) : { ...m, key: `flux|${text}`, group: `flux|${text}`, tier: 0, text: [text] }))
    } else if (op.do === 'reforge') {
      for (const side of [0, 1] as const) {
        const gone = mods.filter(m => sideOf(m) === side && !good(m) && !m.fractured).sort((a, b) => useless(b) - useless(a)).slice(0, op.marks[side])
        if (gone.length < op.marks[side]) return null
        mods = mods.filter(m => !gone.includes(m))
      }
      for (const side of [0, 1] as const) for (let n = op.marks[side]; n > 0; n--) if (!add(op.draw, side, false, true)) return null
    } else if (op.do === 'either') {
      const group = (o: typeof op.of[number]) => (shop.mods.get(o.mod) as RawMod).group, open = () => pick(op.of.filter(o => count(o.side) < cap() && !taken().has(group(o))), () => 1, rnd)
      let one = open()
      if (!one) {
        // an orb had already given one of the two, and the other has no place: what goes is something that leaves room
        const all = last ? [...mods, last] : mods, gone = pick(all.filter(m => { mods = all.filter(x => x !== m); return !m.fractured && open() }), () => 1, rnd)
        if (!gone) return null
        mods = all.filter(m => m !== gone)
        if (!(one = open())) return null
      }
      ops.splice(at + 1, 0, one)
    } else if (op.do === 'give') {
      const raw = shop.mods.get(op.mod) as RawMod
      if (count(op.side) >= cap() || taken().has(raw.group)) return null
      const s = list.find(x => x.tiers.some(y => y.id === raw.id))
      const m = s ? onItem(s, s.tiers.findIndex(y => y.id === raw.id)) : { key: op.good ? shop.wants[op.want].key : keyOf(raw), side: raw.type, group: raw.group, tier: op.good ? shop.wants[op.want].tier : 0, level: raw.level, affix: raw.affix, text: raw.text }
      if (op.crafted && mods.some(x => x.crafted)) return null
      mods = [...mods, { ...m, ...(op.fractured ? { fractured: true } : {}), ...(op.crafted ? { crafted: true } : {}) }]
    } else if (op.do === 'reveal') { if (!reveal(op, true)) return null }
    else if (op.do === 'putrefy') { const total = pick(op.totals, x => x[1], rnd)![0]; while (mods.length < total && reveal(op, false)); return { rarity: 2, mods, corrupted: true } }
    else if (op.do === 'influence') influenced = true
    else if (op.do === 'half') {
      const bag = mods.map(m => ({ m, at: rnd() })).sort((a, b) => a.at - b.at).map(x => x.m), halves = [bag.slice(0, bag.length >> 1), bag.slice(bag.length >> 1)]
      const worth = (list: CraftMod[]) => { const s = shop.model.state(readItem(shop, { ...item, mods: list })); return s.status.reduce((n, x) => n + (x === 1 ? 100 : x ? -10 : 0), 0) - s.junk[0] - s.junk[1] }
      mods = worth(halves[0]) >= worth(halves[1]) ? halves[0] : halves[1]
    } else if (op.do === 'undo') {
      const old = shop.model.state(readItem(shop, item)).status, now = shop.model.state(readItem(shop, { ...item, rarity, mods })).status
      if (!now.some((x, i) => x === 1 && old[i] !== 1) || old.some((x, i) => x === 1 && now[i] !== 1)) return item
    } else if (op.do === 'merge') {
      const all = [...mods, ...make(way.apart![0], rnd, seen).mods], kept: CraftMod[] = []
      for (const side of [0, 1] as const) {
        let mine = all.filter(m => sideOf(m) === side)
        const n = pick(RECOMBINED[mine.length].map((p, i) => [i, p]), x => x[1], rnd)![0]
        // never two of the same group
        while (kept.filter(m => sideOf(m) === side).length < n && mine.length) { const m = pick(mine, () => 1, rnd)!; kept.push(m); mine = mine.filter(x => x.group !== m.group) }
      }
      if (rarity < 2 && [0, 1].every(side => kept.filter(m => sideOf(m) === side).length < 2)) rarity = 1; else rarity = 2
      mods = kept
    } else if (op.do === 'become') {
      const made = way.apart!.map(s => make(s, rnd, seen))
      if (rnd() >= op.odds) return item
      // of each item only what it was made for goes on
      mods = way.apart!.flatMap((s, i) => { const w = s.shop.wants[0], m = made[i].mods.find(x => x.key === w.key)!, up = list.find(x => x.source === 'elevated' && x.from === s.shop.series(w).tiers[m.tier - 1].id && shop.wants.some(y => y.key === x.key)); return [up ? onItem(up, 0) : m] })
      rarity = 2; influenced = later || undefined
    } else if (op.do === 'craft') {
      if (mods.some(m => m.crafted)) return null
      const made = op.wants.map((w, i): CraftMod => { const s = shop.series(shop.wants[w]); return { key: s.key, side: s.side, group: s.group, tier: shop.wants[w].tier, level: 1, affix: 'al banco', text: [op.texts[i]], crafted: true } })
      if (op.meta) made.push({ key: 'multi', side: 'Suffix', group: 'multi', tier: 0, level: 1, affix: 'al banco', text: [op.meta], crafted: true })
      mods = [...mods, ...made]
      if (count(0) > most || count(1) > most) return null
    }
  }
  return { rarity, mods, ...(influenced ? { influenced } : {}) }
}
