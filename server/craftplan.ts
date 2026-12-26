import type { CraftAdvice, CraftItem, CraftMethods, CraftMod, CraftPlan, CraftPlay, CraftRoute, CraftState, CraftStep, CraftWay, Want } from '../shared/types.ts'
import { priceList, sideOf, target, type PriceTable, type Target } from './craft.ts'
import { GOAL, LOST, Space, type Atlas, type Rule, type Solution, type State } from './craftmath.ts'
import { craftMethods, reasons } from './craftmethods.ts'
import { play, readItem, type Witness } from './craftsim.ts'
import { FRESH, Workshop, resists, type Way } from './craftways.ts'
import { BadRequest } from './errors.ts'

export function checkWants(t: Target, input: unknown): Want[] {
  const wants = (Array.isArray(input) ? input : []).map(w => ({ key: String(w?.key), tier: Number(w?.tier) }))
  const found = wants.map(w => t.list.find(s => s.key === w.key && s.source !== 'genesis'))
  if (found.some((s, i) => !s || !(wants[i].tier >= 1 && wants[i].tier <= s.tiers.length))) throw new BadRequest('Uno dei mod scelti non esce su questa base a questo livello.')
  for (const side of ['Prefix', 'Suffix']) if (found.filter(s => s!.side === side).length > (t.base.type === 'Jewel' ? 2 : 3)) throw new BadRequest(`Al massimo ${t.base.type === 'Jewel' ? 2 : 3} ${side === 'Prefix' ? 'prefissi' : 'suffissi'}.`)
  if (new Set(found.map(s => `${s!.side}|${s!.group}`)).size < found.length) throw new BadRequest('Due dei mod scelti si escludono a vicenda: non possono stare sullo stesso item.')
  if (found.filter(s => s!.source === 'bloodforged').length > 1) throw new BadRequest('Un item può avere un solo mod Bloodforged.')
  if (found.filter(s => s!.source === 'emotion').length > 1) throw new BadRequest('Un jewel può avere un solo mod dato da una Liquid Emotion.')
  if (found.filter(s => s!.source === 'veiled').length > 1) throw new BadRequest('Un item può avere un solo mod svelato.')
  return wants
}
/** Whatever the page sends becomes an item the rules can read: modifiers of the base are looked up again. */
export function checkItem(t: Target, input: any): CraftItem {
  const rarity = [0, 1, 2].includes(input?.rarity) ? input.rarity as 0 | 1 | 2 : 0, most = t.base.type === 'Jewel' ? 2 : 3, cap = rarity === 2 ? most : rarity
  const mods = (Array.isArray(input?.mods) ? input.mods.slice(0, 6) : []).map((m: any): CraftMod => {
    const s = t.list.find(x => x.key === m?.key), tier = Number(m?.tier), at = s?.tiers[tier - 1], side = s?.side ?? (m?.side === 'Suffix' ? 'Suffix' : 'Prefix'), flags = { ...(m?.fractured ? { fractured: true } : {}), ...(m?.crafted ? { crafted: true } : {}), ...(m?.special ? { special: true } : {}) }
    const text = (Array.isArray(m?.text) ? m.text : []).slice(0, 4).map((x: unknown) => String(x).slice(0, 200))
    // what the bench gives has values of its own; what is crafted in PoE 2 is a modifier like the others
    return s && at && !(m.crafted && t.g === 'poe1') ? { key: s.key, side, group: s.group, tier, level: at.level, affix: at.affix, text: at.text, ...flags }
      : { key: String(m?.key ?? '').slice(0, 200), side, group: s?.group ?? String(m?.group ?? m?.key ?? '').slice(0, 200), tier: s && at ? tier : 0, level: 1, affix: String(m?.affix ?? '').slice(0, 80), text, ...flags }
  })
  for (const side of ['Prefix', 'Suffix']) if (mods.filter((m: CraftMod) => m.side === side).length > cap) throw new BadRequest(rarity === 2 ? `Un ${most === 3 ? 'raro' : 'jewel raro'} ha al massimo ${most} ${side === 'Prefix' ? 'prefissi' : 'suffissi'}.` : rarity ? 'Un item magico ha al massimo un prefisso e un suffisso.' : 'Un item normale non ha mod.')
  if (mods.filter((m: CraftMod) => m.special).length > 1) throw new BadRequest(`Un item può avere un solo mod ${t.g === 'poe2' ? 'dissacrato' : 'svelato'}.`)
  if (t.g === 'poe2' && mods.filter((m: CraftMod) => m.crafted).length > 1) throw new BadRequest('Un item può avere un solo mod Crafted.')
  // a modifier that only the influence can give says that it is there already
  const influenced = t.later && (input?.influenced || mods.some((m: CraftMod) => m.tier && t.list.find(s => s.key === m.key)!.tiers[m.tier - 1].before === 0))
  return { rarity, mods, ...(influenced ? { influenced: true } : {}), ...(input?.corrupted ? { corrupted: true } : {}) }
}

/** A map of everything that can happen to an item on the way to a goal, with the best thing to do in each case. */
/** How many times the cheapest strategy another one may cost and still be told. */
const DEAREST = 50
export interface Known { key: string; atlas: Atlas; at: number; sol: Solution }

/** A set of actions, the states they lead to and the cheapest way through them. */
class Road {
  readonly shop: Workshop
  readonly ways: Way[]
  readonly space: Space
  private sol: Solution | null = null
  private size = 0
  private whole: { at: number; sol: Solution } | null = null
  readonly keep: boolean
  /** what costs more is not worth following */
  private limit?: number
  /** `keep`: always the same base, unless it is lost; `known`: the same road, already explored by another worker */
  constructor(shop: Workshop, ways: Way[], keep = false, known?: Omit<Known, 'key'>, limit?: number) {
    this.shop = shop; this.ways = ways; this.keep = keep; this.limit = limit
    if (known) this.whole = { at: known.at, sol: known.sol }
    // a free action would let a strategy go round in circles
    this.space = new Space(shop.model, ways.map((w): Rule => ({ ops: w.ops, needs: w.needs, cost: Math.max(1e-4, shop.cost(w)!), last: w.last })), ways.findIndex(w => w.id === FRESH), keep, undefined, known?.atlas)
  }
  /** The most that another strategy from the same item may cost, once the cheapest is known. */
  most(s: number) { return this.whole?.at === s && this.space.possible(this.whole.sol, s) ? Math.max(200, DEAREST * this.whole.sol.cost[s]) : undefined }
  /** Everything found out so far, for the other workers. */
  share(key: string): Known | null { return this.whole && this.whole.sol.cost.length === this.space.codes.length ? { key, atlas: this.space.share(), ...this.whole } : null }
  /** The place of an item on this road; an item never met before widens it. */
  at(code: number) {
    const s = this.space.reach(code), size = this.space.codes.length
    if (!this.sol || this.size !== size) { this.sol = this.space.solve({ limit: this.limit, whom: s, from: this.whole?.sol.cost.length === size ? this.whole.sol : undefined }); this.size = size }
    const { sol, space, ways } = this
    return { s, sol, cost: sol.cost[s], get uses() { return [...new Set([...space.visits(sol, s)].flatMap(([x]) => { const a = space.action(sol, x); return a ? [ways[a.rule]] : [] }))] } }
  }
  /** The same road with fewer actions, starting from what is known of this one. */
  private only(ways: Way[], s: number, sol: Solution, keep: boolean) { return new Road(this.shop, ways, keep, this.space.part(ways.map(w => this.ways.indexOf(w)), s, sol, keep), sol.limit) }
  private spend(start: number, sol: Solution) {
    const out = new Map<Way, number>()
    for (const [s, n] of this.space.visits(sol, start)) { const a = this.space.action(sol, s); if (a) out.set(this.ways[a.rule], (out.get(this.ways[a.rule]) ?? 0) + n * this.space.rules[a.rule].cost) }
    return out
  }
  /**
   * The cheapest way with only some actions, without those that barely help: a little dearer, but shorter to explain and to follow.
   */
  simpler(code: number, allowed: (w: Way) => boolean = () => true, keep = this.keep, tolerance = 0.03): Road | null {
    const s = this.space.reach(code), old = this.whole?.at === s && this.whole.sol.cost.length === this.space.codes.length ? this.whole.sol : undefined
    const sol = this.space.solve({ allowed: a => allowed(this.ways[a]), start: s, from: old, keep, limit: this.limit ?? this.most(s) })
    // the first question is about everything at once: its answer starts the others
    this.whole ??= { at: s, sol }
    if (!this.space.possible(sol, s)) return null
    const spend = this.spend(s, sol), limit = sol.cost[s] * (1 + tolerance), fresh = this.ways.find(w => w.id === FRESH)!
    const small = this.only([fresh, ...[...spend.keys()].filter(w => w !== fresh)], s, sol, keep), at = small.space.reach(code), banned = new Set<Way>()
    let now = small.space.solve({ start: at, limit: sol.limit, from: small.whole!.sol })
    // first whole families, then one action at a time
    const tries = [...new Set(small.ways.flatMap(w => w.kinds))].map(kind => small.ways.filter(w => w.kinds.includes(kind)))
    for (const [w, cost] of [...spend].sort((a, b) => a[1] - b[1])) if (w !== fresh && cost < sol.cost[s] * 0.15) tries.push([w])
    for (const list of tries) {
      const add = list.filter(w => !banned.has(w))
      if (!add.length) continue
      add.forEach(w => banned.add(w))
      const less = small.space.solve({ allowed: a => !banned.has(small.ways[a]), start: at, from: now, enough: limit, limit: sol.limit })
      if (less.cost[at] > limit || !small.space.possible(less, at)) add.forEach(w => banned.delete(w)); else now = less
    }
    return small.only(small.ways.filter(w => !banned.has(w)), at, now, keep)
  }
}

/** A goal on a base, with everything already worked out about it: planning and the simulator share it. */
export class Planner {
  readonly shop: Workshop
  readonly ways: Way[]
  readonly roads = new Map<string, Road>()
  constructor(shop: Workshop) {
    this.shop = shop
    this.ways = shop.ways.filter(w => !w.extra && shop.cost(w) !== null)
  }
  /** Everything the plans could use that is not `listed` on the exchange: the user may know what it costs. */
  manual(listed: (name: string) => boolean): CraftPlan['manual'] {
    const ways = this.shop.ways.filter(w => !w.extra), parts = [...ways, ...ways.flatMap(w => (w.apart ?? []).flatMap(s => s.shop.ways))].flatMap(w => w.parts.map(p => p[0]))
    return [...new Set(parts)].filter(n => n !== FRESH && !listed(n)).map(name => ({ name, price: this.shop.price(name) }))
  }
  private everything: Road | null = null
  /** The map of everything: made once, by whoever looks for the cheapest strategy, and read by all. */
  share(key: string) {
    const known = this.everything?.share(key) ?? null
    // from now on this one too reads the shared copy, and what was needed only to make it can go
    if (known) this.recall(known)
    return known
  }
  recall(known: Known) { this.everything = new Road(this.shop, this.ways.filter(ROUTES.best.allowed), false, known) }
  get explored() { return !!this.everything }
  /** Every action that leaves the item free to change again. */
  private get full() { return this.everything ??= new Road(this.shop, this.ways.filter(ROUTES.best.allowed)) }
  private keep(id: string, code: number, road: Road | null) {
    if (!road) return null
    this.roads.set(id, road)
    return this.describe(id, code)
  }
  best(code: number) {
    // two desecrated modifiers come only from the omen that corrupts
    return this.keep('best', code, this.full.simpler(code)) ?? (this.ways.some(ROUTES.corrupt.allowed) ? this.route('corrupt', code) : null)
  }
  /**
   * The ways that differ from the cheapest one, which takes `steps`: without one of its main tools, or built around another.
   * `worked`: it starts from an item with something on it, and the cheapest one may well throw it away.
   */
  others(steps: string[], worked = false): { id: string; name: string }[] {
    const used = this.ways.filter(w => steps.includes(w.id)), kinds = new Set(used.flatMap(w => w.kinds)), on = new Set(this.ways.flatMap(w => w.kinds))
    return Object.entries(ROUTES).filter(([id, r]) => id === 'mine' ? worked && steps.includes(FRESH) : (r.g ?? this.shop.t.g) === this.shop.t.g && id !== 'best' && (id.startsWith('-') ? kinds.has(id.slice(1)) : !r.core || on.has(id))
      // the best one already does without: it would come out again
      && !used.every(r.allowed)).map(([id, r]) => ({ id, name: r.name }))
  }
  /** One of them. */
  route(id: string, code: number): CraftRoute | null {
    const { allowed, core, keep } = ROUTES[id], blank = keep && !(id === 'mine' && this.state(code).fractured.length), fits = (w: Way) => allowed(w) && !(blank && w.id === 'Orb of Scouring'), mine = this.ways.filter(fits)
    const road = this.everything && mine.every(ROUTES.best.allowed) ? this.full.simpler(code, fits, keep) : new Road(this.shop, mine, keep, undefined, this.everything?.most(this.everything.space.reach(code))).simpler(code)
    // one built around a tool that ends up not using it is another one
    if (!road || (core && !road.at(code).uses.some(w => w.kinds.includes(id)))) return null
    return this.keep(id, code, road)
  }

  state(code: number): CraftState {
    const k = this.shop.wants.length
    if (code === GOAL || code === LOST) return { rarity: 2, good: code === GOAL ? this.shop.wants.map((_, i) => i) : [], bad: [], prefixes: 0, suffixes: 0, fractured: [], special: null, influenced: false, end: code === GOAL ? 'done' : 'lost' }
    const x = this.shop.model.state(code), of = (n: number) => x.status.flatMap((v, i) => (v === n ? [i] : []))
    const which = (n: number) => (!n ? null : n <= k ? n - 1 : n === k + 1 ? 'prefix' : 'suffix')
    return { rarity: x.rarity, good: of(1), bad: of(2), prefixes: x.junk[0], suffixes: x.junk[1], fractured: [...x.locked.flatMap((on, i) => (on ? [i] : [])), ...new Array(x.held[0]).fill('prefix'), ...new Array(x.held[1]).fill('suffix')], special: which(x.mark), influenced: x.zone === 1 }
  }

  private describe(id: string, code: number): CraftRoute | null {
    const road = this.roads.get(id)!, { s: start, sol } = road.at(code), sp = road.space, ways = road.ways, state = (s: number) => this.state(sp.codes[s])
    if (!start) return null
    const visits = sp.visits(sol, start), rows = new Map<number, [number, number][]>()
    for (const [s, n] of visits) { const a = sp.action(sol, s); if (a) (rows.get(a.rule) ?? rows.set(a.rule, []).get(a.rule)!).push([s, n]) }
    const closer = (s: number, t: number) => sol.cost[t] < sol.cost[s] - 1e-9 * Math.max(1, sol.cost[s])
    const total = (r: number) => rows.get(r)!.reduce((n, x) => n + x[1], 0)
    // in the order they come: next is the step that the ones still to place lead to the least; starting over goes last
    const flow = new Map<number, Map<number, number>>(), first = sp.action(sol, start)!.rule, back = (r: number) => r !== first && !!ways[r].reset
    for (const [s, n] of visits) {
      const a = sp.action(sol, s)
      if (a && !back(a.rule)) a.next.to.forEach((t, i) => { const r = t ? sp.action(sol, t)!.rule : -1; if (r >= 0 && r !== a.rule) { const m = flow.get(r) ?? flow.set(r, new Map()).get(r)!; m.set(a.rule, (m.get(a.rule) ?? 0) + n * a.next.p[i]) } })
    }
    const all = [first], wait = new Set([...rows.keys()].filter(r => r !== first && !back(r)))
    const early = (r: number) => { let all = 0, late = 0; for (const [from, n] of flow.get(r) ?? []) { all += n; if (wait.has(from)) late += n } return all ? late / all : 0 }
    while (wait.size) { const r = [...wait].sort((a, b) => early(a) - early(b))[0]; wait.delete(r); all.push(r) }
    all.push(...[...rows.keys()].filter(back).sort((a, b) => total(b) - total(a)))
    // the usual case first; for the first step, the item in hand
    const steps = all.map((rule): CraftStep => {
      const w = ways[rule], list = rows.get(rule)!.sort((a, b) => (rule === first ? Number(b[0] === start) - Number(a[0] === start) : 0) || b[1] - a[1]), uses = total(rule), [common] = list[0], next = sp.action(sol, common)!.next
      const then = new Map<number, CraftStep['then'][number] & { top: number }>()
      let chance = 0
      next.to.forEach((t, j) => {
        const p = next.p[j], step = t ? all.indexOf(sp.action(sol, t)!.rule) : -1, x = then.get(step)
        if (closer(common, t)) chance += p
        if (!x) then.set(step, { step, chance: p, state: state(t), similar: false, top: p })
        else { x.chance += p; if (p > x.top) { x.top = p; x.state = state(t) } }
      })
      return { ...this.show(w), ...(w.apart ? { prepare: w.apart.map(x => ({ name: x.name, cost: x.cost ?? 0, ways: x.uses.map(([y, n]) => ({ name: y.label, uses: n })) })) } : {}), name: w.label, cost: sp.rules[rule].cost, uses, repair: back(rule), chance, why: this.why(w, sp.codes[common]), when: list.slice(0, 3).map(([s, n]) => ({ state: state(s), share: n / uses })), others: Math.max(0, list.length - 3), then: [...then.values()].map(({ top, ...x }) => ({ ...x, similar: top < x.chance * 0.9 })).sort((a, b) => b.chance - a.chance) }
    })
    const buy = new Map<string, number>()
    const add = (w: Way, times: number) => { for (const [n, q] of w.parts) buy.set(n, (buy.get(n) ?? 0) + q * times); for (const s of w.apart ?? []) for (const [x, n] of s.uses) add(x, n * times) }
    for (const r of all) add(ways[r], total(r))
    const actions = all.filter(r => ways[r].id !== FRESH).reduce((n, r) => n + total(r), 0)
    // what is good on the item in hand, and how likely it is to be still there at the end
    const had = this.state(code).good, status = (c: number) => (c === LOST ? null : this.shop.model.state(c).status)
    const safe = had.length && ways[first].id !== FRESH ? sp.safely(sol, start, c => { const now = status(c); return !now || had.some(i => now[i] !== 1) }) : undefined
    return { id, name: ROUTES[id]?.name ?? '', ...(safe === undefined ? {} : { safe }), cost: sol.cost[start], unlucky: Math.max(sol.cost[start], sp.unlucky(sol, start, all.reduce((n, r) => n + total(r), 0))), actions, steps, buy: this.shop.parts([...buy].sort((a, b) => b[1] - a[1])) }
  }
  private why(w: Way, code: number) { const { shop } = this; return code < 0 ? [] : reasons(w, shop.model.state(code), { places: shop.model.most, wants: shop.wants.map(x => sideOf(shop.series(x))) }) }
  show(w: Way): CraftWay { return { id: w.id, family: w.family, label: w.label, parts: this.shop.parts(w.parts), note: w.note, ...(w.apart ? { apart: w.apart.reduce((n, s) => n + (s.cost ?? 0), 0) } : {}) } }

  /** What finishing costs from any item, once the map of everything is known: it is what tells one next action from another. */
  private values(code: number) {
    if (!this.explored) return null
    const { sol } = this.full.at(code), { at } = this.full.space
    return (c: number) => { const s = at.get(c), v = s === undefined ? Infinity : sol.cost[s]; return v < sol.limit / 2 ? v : Infinity }
  }
  /** Every action on the item as it is now: what it may give, what it may ruin, what it costs in the end and so its place among the others, or why it cannot be used. */
  options(item: CraftItem): CraftWay[] {
    const { shop } = this, { model } = shop, code = readItem(shop, item), k = shop.wants.length, now = code >= 0 ? model.state(code) : null, worth = k ? this.values(code) : null, seen = new Set<string>()
    const list = shop.ways.flatMap((w): CraftWay[] => {
      if (seen.has(w.id)) return []
      seen.add(w.id)
      const way = this.show(w), out = w.id === FRESH ? new Map([[model.code({ rarity: 0, status: shop.wants.map(() => 0), junk: [0, 0] }), 1]]) : item.corrupted || !now || !model.fits(w.needs, code) ? null : model.run(w.ops, code)
      // the plan knows of the modifiers nobody wants only how many they are: whether one more can come is asked to the item itself
      if (w.id !== FRESH && (!now || !(w.apart ? out : tryOut(shop, w, item, Math.random)))) return [{ ...way, off: whyNot(w, item, now, !!now && model.fits(w.needs, code)) }]
      if (!k || !out || !now) return [way]
      let gain = 0, lose = 0, total = shop.cost(w) ?? Infinity
      for (const [c, p] of out) {
        const status = c === GOAL ? now.status.map(() => 1) : c === LOST ? now.status.map(() => 0) : model.state(c).status, had = now.status
        if (status.some((x, i) => x === 1 && had[i] !== 1)) gain += p
        if (status.some((x, i) => x !== 1 && had[i] === 1)) lose += p
        if (worth && p > 0) total += p * worth(c)
      }
      return [{ ...way, gain, lose, ...(worth && total < Infinity ? { total } : {}) }]
    })
    // while the strategy is not known: what is spent on average for each modifier that comes, dearer when it ruins what is there
    const spent = (w: CraftWay) => w.parts.reduce((n, x) => n + (x.price ?? 1e6) * x.qty, 1 + (w.apart ?? 0)), rank = (w: CraftWay) => w.total ?? 1e12 * spent(w) * (1 + 5 * (w.lose ?? 0)) / ((w.gain ?? 0) + 1e-6)
    // a new base in place of a new base is nothing to propose
    if (k) list.filter(w => !w.off && !(w.id === FRESH && !item.rarity)).sort((a, b) => rank(a) - rank(b)).forEach((w, i) => { w.place = i + 1 })
    return list
  }

  /** Puts back a strategy worked out elsewhere, from the actions it takes. */
  follow(id: string, steps: string[]) {
    const ways = this.ways.filter(w => w.id === FRESH || steps.includes(w.id))
    if (!this.roads.has(id) && ways.length > 1) this.roads.set(id, new Road(this.shop, ways, ROUTES[id]?.keep))
  }

  /** The next thing to do on a road, whatever the item has become. */
  advise(id: string, item: CraftItem): CraftAdvice & { rule: Way } | null {
    const code = readItem(this.shop, item)
    if (!this.roads.has(id)) { id = 'best'; if (!this.roads.has(id)) this.best(code) }
    let road = this.roads.get(id), here = road?.at(code)
    // the actions of the plan may not be enough for an item changed by hand
    if (!road || !here || !road.space.possible(here.sol, here.s)) { road = this.full; here = road.at(code) }
    const { s, sol, cost } = here, a = s && road.space.possible(sol, s) ? road.space.action(sol, s) : null
    if (!a) return null
    let chance = 0
    a.next.to.forEach((t, i) => { if (sol.cost[t] < cost - 1e-9 * Math.max(1, cost)) chance += a.next.p[i] })
    return { way: this.show(road.ways[a.rule]), chance, left: cost, rule: road.ways[a.rule] }
  }
  done = (item: CraftItem) => this.shop.wants.length > 0 && this.shop.model.finish(readItem(this.shop, item)) === GOAL
}

const IS = ['bianco', 'magico', 'raro']
/** An action on the item. Some find no place by chance, above all when only one modifier in six makes room: enough tries that a possible one never looks impossible. */
function tryOut(shop: Workshop, w: Way, item: CraftItem, rnd: () => number, seen?: Witness) {
  for (let i = w.ops.some(o => o.do === 'remove') ? 60 : 12; i--;) { if (seen) { seen.offered = []; seen.spent = [] } const next = play(shop, w, item, rnd, seen); if (next) return next }
  return null
}
/** Why the game would refuse an action now, in a few words. `fits`: it is not for how the item is. */
function whyNot({ needs: n, ops }: Way, item: CraftItem, s: State | null, fits: boolean): string {
  if (item.corrupted || !s) return 'l\'item è corrotto'
  const adds = ops.filter(o => o.do === 'add'), side = adds[0]?.side, on = side === undefined ? '' : side ? ' tra i suffissi' : ' tra i prefissi'
  const full = adds.length > 1 ? `servono ${adds.length} posti liberi${on}` : `non c'è posto per un altro mod${on}`
  if (fits) return ops[0]?.do === 'flux' ? `nessuna resistenza può diventare ${ops[0].to}` : ops.some(o => o.do === 'give' || o.do === 'either') ? 'il suo mod c\'è già, o non ha posto' : full
  if (!n.rarity.includes(s.rarity)) return `serve un item ${n.rarity.map(r => IS[r]).join(' o ')}`
  if (n.zone !== undefined && n.zone !== s.zone) return n.zone ? 'serve prima l\'influenza' : 'l\'item ha già l\'influenza'
  if (n.unfractured && s.fractured) return 'ha già un mod fratturato'
  if (n.marked !== undefined && n.marked !== !!s.mark) return n.marked ? 'serve un mod dissacrato' : 'ha già un mod dissacrato o svelato'
  if (n.uncrafted && s.made) return 'ha già un mod Crafted'
  const most = Math.max(n.min ?? 0, n.loose ?? 0)
  if (s.count[0] + s.count[1] < most) return most > 1 ? `servono almeno ${most} mod` : 'serve almeno un mod'
  if (n.spare) return 'non ci sono abbastanza mod da segnare su quel lato'
  if (n.count) return `servono esattamente ${n.count[1]} ${n.count[0] ? 'suffissi' : 'prefissi'}`
  if (n.clean) return 'serve un item con solo mod che vuoi'
  return n.room !== undefined || n.misses ? full : 'adesso non si può usare'
}

const main = ['chaos', 'alter', 'essence', 'fossil', 'harvest', 'veiled', 'recomb', 'awakener', 'dominance', 'beast']
/** Everything but the other ways to reroll. */
const with1 = (kind: string, ...also: string[]) => (w: Way) => !w.kinds.some(k => (k === 'corrupt' || main.includes(k)) && k !== kind && !also.includes(k))
/** `corrupt` ends the item for good: never without saying so. */
const no = (...kinds: string[]) => (w: Way) => !w.kinds.some(k => k === 'corrupt' || kinds.includes(k))
/** `core`: only worth telling when it uses what it is named after. `keep`: on one base from beginning to end, or rolling cheap new ones would take the place of what gives the name. */
const ROUTES: Record<string, { name: string; g?: 'poe1' | 'poe2'; core?: boolean; keep?: boolean; allowed: (w: Way) => boolean }> = {
  best: { name: 'La strategia più economica', allowed: no() },
  mine: { keep: true, name: 'Continuando sul tuo item', allowed: no() },
  essence: { g: 'poe1', core: true, name: 'Con le essenze', allowed: with1('essence') },
  fossil: { g: 'poe1', core: true, keep: true, name: 'Con i fossili', allowed: with1('fossil') },
  harvest: { g: 'poe1', core: true, keep: true, name: 'Con Harvest', allowed: with1('harvest') },
  alter: { g: 'poe1', core: true, name: 'Con le Alteration', allowed: with1('alter') },
  chaos: { g: 'poe1', core: true, name: 'Solo Chaos e Alchemy', allowed: with1('chaos') },
  recomb: { g: 'poe1', core: true, name: 'Con il Recombinator', allowed: with1('recomb') },
  beast: { g: 'poe1', core: true, name: 'Con le bestie', allowed: with1('beast', 'alter') },
  veiled: { g: 'poe1', core: true, name: 'Con gli orb Veiled', allowed: with1('veiled') },
  awakener: { g: 'poe1', core: true, name: "Con l'Awakener's Orb", allowed: with1('awakener') },
  dominance: { g: 'poe1', core: true, name: "Con l'Orb of Dominance", allowed: with1('dominance') },
  '-lock': { g: 'poe1', name: 'Senza bloccare un lato al banco', allowed: no('lock') },
  '-fracture': { name: 'Senza Fracturing Orb', allowed: no('fracture') },
  '-eldritch': { g: 'poe1', name: 'Senza orb Eldritch', allowed: no('eldritch') },
  '-recomb': { g: 'poe1', name: 'Senza Recombinator', allowed: no('recomb') },
  '-beast': { g: 'poe1', name: 'Senza bestie', allowed: no('beast') },
  '-omen': { g: 'poe2', name: 'Senza omen', allowed: no('omen') },
  '-essence': { g: 'poe2', name: 'Senza essenze', allowed: no('essence') },
  '-alloy': { g: 'poe2', name: 'Senza Alloy', allowed: no('alloy') },
  '-abyss': { g: 'poe2', name: "Senza ossa dell'Abyss", allowed: no('abyss') },
  '-catalyst': { g: 'poe2', name: 'Senza catalizzatori', allowed: no('catalyst') },
  '-homogen': { g: 'poe2', name: 'Senza omen Homogenising', allowed: no('homogen') },
  '-forge': { g: 'poe2', name: 'Senza Forgemark', allowed: no('forge') },
  '-emotion': { g: 'poe2', name: 'Senza Liquid Emotion', allowed: no('emotion') },
  '-better': { g: 'poe2', name: 'Senza orb Greater e Perfect', allowed: no('better') },
  simple: { g: 'poe2', name: 'Solo orb, senza omen, essenze, ossa, Forgemark e Fracturing', allowed: no('omen', 'essence', 'fracture', 'abyss', 'alloy', 'forge', 'emotion') },
  abyss: { g: 'poe2', core: true, name: "Con orb e ossa dell'Abyss", allowed: no('essence', 'alloy', 'catalyst', 'homogen', 'fracture', 'forge', 'emotion') },
  alloy: { g: 'poe2', core: true, name: 'Con orb e Alloy', allowed: no('essence', 'abyss', 'catalyst', 'homogen', 'fracture', 'forge') },
  catalyst: { g: 'poe2', core: true, name: 'Con orb e catalizzatori', allowed: no('essence', 'abyss', 'alloy', 'homogen', 'fracture', 'forge') },
  homogen: { g: 'poe2', core: true, name: 'Con orb e omen Homogenising', allowed: no('essence', 'abyss', 'alloy', 'catalyst', 'fracture', 'forge', 'emotion') },
  forge: { g: 'poe2', core: true, name: 'Con orb e Forgemark', allowed: no('essence', 'abyss', 'alloy', 'catalyst', 'homogen', 'fracture', 'emotion') },
  emotion: { g: 'poe2', core: true, name: 'Con orb e Liquid Emotion', allowed: no('abyss', 'homogen', 'fracture', 'forge') },
  corrupt: { g: 'poe2', core: true, name: 'Con Omen of Putrefaction: alla fine è corrotto', allowed: w => w.kinds.includes('corrupt') || [FRESH, 'Orb of Alchemy'].includes(w.id) },
}

// ---------------------------------------------------------------- what the page asks

const recent = new Map<string, Planner & { key?: string }>()
export async function planner(b: any, table: PriceTable, known: Known[] = []): Promise<Planner & { key?: string }> {
  const t = await target(b), wants = checkWants(t, b.wants ?? []), basePrice = Math.min(1e6, Math.max(0, Number(b.basePrice) || 0)), price = priceList(t.g, table, b.prices)
  const key = JSON.stringify([t.g, t.base.name, t.ilvl, t.influences, t.later, wants, basePrice, t.weights, b.prices ?? {}, table])
  let p = recent.get(key)
  if (!p) { p = new Planner(new Workshop(t, wants, price, basePrice)); p.key = key }
  const map = p.explored ? undefined : known.find(k => k.key === key)
  if (map) p.recall(map)
  // the last few goals stay ready, for the simulator
  recent.delete(key); recent.set(key, p)
  if (recent.size > 4) recent.delete(recent.keys().next().value!)
  return p
}

/** The cheapest strategy and the names of the others or, with `route`, one of the others. `known`: maps made by other workers; `tell` gets the one made here. */
export async function craftPlan(b: any, table: PriceTable, known: Known[] = [], tell?: (k: Known) => void): Promise<CraftPlan> {
  if (!Array.isArray(b.wants) || !b.wants.length) throw new BadRequest('Scegli almeno un mod.')
  const p = await planner(b, table, known), item = checkItem(p.shop.t, b.item), code = readItem(p.shop, item), done = p.done(item), one = b.route === undefined ? 'best' : String(b.route)
  if (!Object.hasOwn(ROUTES, one)) throw new BadRequest('Strategia sconosciuta.')
  const r = done ? null : one === 'best' ? p.best(code) : p.route(one, code), base = p.shop.t.g === 'poe1' ? 'Chaos Orb' : 'Exalted Orb'
  if (r && one === 'best' && tell) { const map = p.share(p.key!); if (map) tell(map) }
  return { routes: r ? [r] : [], more: r && one === 'best' ? p.others(r.steps.map(s => s.id), item.mods.length > 0) : [], divPrice: table['Divine Orb'] ?? null, manual: p.manual(n => n === base || table[n] !== undefined), done }
}

/** The short ways to change an item in hand without losing what is good on it. */
export async function methodsFor(b: any, table: PriceTable): Promise<CraftMethods> {
  if (!Array.isArray(b.wants) || !b.wants.length) throw new BadRequest('Scegli almeno un mod.')
  const p = await planner(b, table), base = p.shop.t.g === 'poe1' ? 'Chaos Orb' : 'Exalted Orb', divPrice = table['Divine Orb'] ?? null
  return { ...craftMethods(p, checkItem(p.shop.t, b.item), divPrice), divPrice, manual: p.manual(n => n === base || table[n] !== undefined) }
}

const MAX_STEPS = 50_000
export async function craftPlay(b: any, table: PriceTable, rnd: () => number = Math.random, known: Known[] = []): Promise<CraftPlay> {
  const p = await planner(b, table, known), { shop } = p, planned = shop.wants.length > 0, route = String(b.route ?? 'best')
  // the strategies shown by the page may have been worked out by another worker
  if (planned && Array.isArray(b.steps)) p.follow(route, b.steps.map(String))
  let item = checkItem(shop.t, b.item)
  const log: CraftPlay['log'] = [], spent = new Map<string, number>()
  let used = 0
  const act = (w: Way) => {
    const seen: Witness = { offered: [], spent: [] }, next = tryOut(shop, w, item, rnd, seen)
    if (!next) return false
    const name = (m: CraftMod) => m.text.join(' / ')
    log.push({ name: w.label, added: next.mods.filter(m => !item.mods.includes(m) && !item.mods.some(o => o.key === m.key && o.tier === m.tier)).map(name), removed: item.mods.filter(m => !next.mods.includes(m) && !next.mods.some(o => o.key === m.key && o.tier === m.tier)).map(name), ...(seen.offered.length ? { offered: seen.offered } : {}) })
    if (log.length > 30) log.shift()
    for (const [n, q] of [...w.parts, ...seen.spent]) spent.set(n, (spent.get(n) ?? 0) + q)
    item = next; used++
    return true
  }
  if (b.action === 'auto') {
    const until = Date.now() + 5000
    while (used < MAX_STEPS && planned && !p.done(item)) { const a = p.advise(route, item); if (!a || !act(a.rule) || (used % 64 === 0 && Date.now() > until)) break }
  } else if (b.action) {
    const w = shop.ways.find(x => x.id === b.action)
    if (!w || !act(w)) throw new BadRequest('Questa orb non si può usare sull\'item com\'è adesso.')
  }
  const ways = p.options(item)
  // without a strategy to follow it would have to look for one, as long as the page does when asked
  const done = p.done(item), a = planned && !done && (Array.isArray(b.steps) || p.explored || b.action === 'auto') ? p.advise(route, item) : null
  return {
    item, done, advice: a && { way: a.way, chance: a.chance, left: a.left }, log, used, spent: shop.parts([...spent]),
    ways,
  }
}
