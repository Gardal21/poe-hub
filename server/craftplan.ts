import type { CraftAdvice, CraftItem, CraftMod, CraftPlan, CraftPlay, CraftRoute, CraftState, CraftStep, CraftWay, Game, Want } from '../shared/types.ts'
import { FRESH, Workshop, play, priceList, readItem, target, type Target, type Way } from './craft.ts'
import { GOAL, LOST, Space, type Rule, type Solution } from './craftmath.ts'
import { BadRequest } from './farming.ts'

export function checkWants(t: Target, input: unknown): Want[] {
  const wants = (Array.isArray(input) ? input : []).map(w => ({ key: String(w?.key), tier: Number(w?.tier) }))
  const found = wants.map(w => t.list.find(s => s.key === w.key && s.source !== 'desecrated' && s.source !== 'genesis'))
  if (found.some((s, i) => !s || !(wants[i].tier >= 1 && wants[i].tier <= s.tiers.length))) throw new BadRequest('Uno dei mod scelti non esce su questa base a questo livello.')
  for (const side of ['Prefix', 'Suffix']) if (found.filter(s => s!.side === side).length > 3) throw new BadRequest(`Al massimo 3 ${side === 'Prefix' ? 'prefissi' : 'suffissi'}.`)
  if (new Set(found.map(s => `${s!.side}|${s!.group}`)).size < found.length) throw new BadRequest('Due dei mod scelti si escludono a vicenda: non possono stare sullo stesso item.')
  return wants
}
/** Whatever the page sends becomes an item the rules can read: modifiers of the base are looked up again. */
export function checkItem(t: Target, input: any): CraftItem {
  const rarity = [0, 1, 2].includes(input?.rarity) ? input.rarity as 0 | 1 | 2 : 0, cap = rarity === 2 ? 3 : rarity
  const mods = (Array.isArray(input?.mods) ? input.mods.slice(0, 6) : []).map((m: any): CraftMod => {
    const s = t.list.find(x => x.key === m?.key), tier = Number(m?.tier), at = s?.tiers[tier - 1], side = s?.side ?? (m?.side === 'Suffix' ? 'Suffix' : 'Prefix'), flags = { ...(m?.fractured ? { fractured: true } : {}), ...(m?.crafted ? { crafted: true } : {}) }
    const text = (Array.isArray(m?.text) ? m.text : []).slice(0, 4).map((x: unknown) => String(x).slice(0, 200))
    return s && at && !m.crafted ? { key: s.key, side, group: s.group, tier, level: at.level, affix: at.affix, text: at.text, ...flags }
      : { key: String(m?.key ?? '').slice(0, 200), side, group: s?.group ?? String(m?.group ?? m?.key ?? '').slice(0, 200), tier: s && at ? tier : 0, level: 1, affix: String(m?.affix ?? '').slice(0, 80), text, ...flags }
  })
  for (const side of ['Prefix', 'Suffix']) if (mods.filter((m: CraftMod) => m.side === side).length > cap) throw new BadRequest(rarity === 2 ? `Un raro ha al massimo 3 ${side === 'Prefix' ? 'prefissi' : 'suffissi'}.` : rarity ? 'Un item magico ha al massimo un prefisso e un suffisso.' : 'Un item normale non ha mod.')
  return { rarity, mods }
}

/** A set of actions, the states they lead to and the cheapest way through them. */
class Road {
  readonly shop: Workshop
  readonly ways: Way[]
  readonly space: Space
  private sol: Solution | null = null
  private size = 0
  private whole: { at: number; sol: Solution } | null = null
  constructor(shop: Workshop, ways: Way[]) {
    this.shop = shop; this.ways = ways
    // a free action would let a strategy go round in circles
    this.space = new Space(shop.model, ways.map((w): Rule => ({ ops: w.ops, needs: w.needs, cost: Math.max(1e-4, shop.cost(w)!), last: w.last })), ways.findIndex(w => w.id === FRESH))
  }
  /** The place of an item on this road; an item never met before widens it. */
  at(code: number) {
    const s = this.space.reach(code), size = this.space.codes.length
    if (!this.sol || this.size !== size) { this.sol = this.space.solve(); this.size = size }
    return { s, sol: this.sol, cost: this.sol.cost[s] }
  }
  private spend(start: number, sol: Solution) {
    const out = new Map<Way, number>()
    for (const [s, n] of this.space.visits(sol, start)) { const a = this.space.action(sol, s); if (a) out.set(this.ways[a.rule], (out.get(this.ways[a.rule]) ?? 0) + n * this.space.rules[a.rule].cost) }
    return out
  }
  /**
   * The cheapest way with only some actions, without those that barely help: a little dearer, but shorter to explain and to follow.
   * It stops at every step, so that whoever is not in a hurry can let the rest of the hub work in between.
   */
  *simpler(code: number, allowed: (w: Way) => boolean = () => true, tolerance = 0.03): Generator<void, Road | null> {
    const s = this.space.reach(code), old = this.whole?.at === s && this.whole.sol.cost.length === this.space.codes.length ? this.whole.sol : undefined
    const sol = this.space.solve(a => allowed(this.ways[a]), s, old)
    // the first question is about everything at once: its answer starts the others
    this.whole ??= { at: s, sol }
    if (!Space.possible(sol.cost[s])) return null
    yield
    const spend = this.spend(s, sol), limit = sol.cost[s] * (1 + tolerance), fresh = this.ways.find(w => w.id === FRESH)!
    const small = new Road(this.shop, [fresh, ...[...spend.keys()].filter(w => w !== fresh)]), at = small.space.reach(code), banned = new Set<Way>()
    let now = small.space.solve(undefined, at)
    // first whole families, then one action at a time
    const tries = [...new Set(small.ways.flatMap(w => w.kinds))].map(kind => small.ways.filter(w => w.kinds.includes(kind)))
    for (const [w, cost] of [...spend].sort((a, b) => a[1] - b[1])) if (w !== fresh && cost < sol.cost[s] * 0.15) tries.push([w])
    for (const list of tries) {
      const add = list.filter(w => !banned.has(w))
      if (!add.length) continue
      yield
      add.forEach(w => banned.add(w))
      const less = small.space.solve(a => !banned.has(small.ways[a]), at, now, limit)
      if (less.cost[at] > limit) add.forEach(w => banned.delete(w)); else now = less
    }
    return banned.size ? new Road(this.shop, small.ways.filter(w => !banned.has(w))) : small
  }
}

/** A goal on a base, with everything already worked out about it: planning and the simulator share it. */
export class Planner {
  readonly shop: Workshop
  readonly ways: Way[]
  readonly unpriced: string[]
  readonly roads = new Map<string, { name: string; road: Road }>()
  constructor(shop: Workshop) {
    this.shop = shop
    const planned = shop.ways.filter(w => !w.extra)
    this.ways = planned.filter(w => shop.cost(w) !== null)
    this.unpriced = [...new Set(planned.flatMap(w => (shop.cost(w) === null ? shop.parts(w.parts).filter(p => p.price === null).map(p => p.name) : [])))]
  }
  private everything: Road | null = null
  /** Every action at once: large, but shared by all the strategies. */
  private get full() { return this.everything ??= new Road(this.shop, this.ways) }
  private keep(id: string, name: string, code: number, road: Road | null) {
    if (!road) return null
    this.roads.set(id, { name, road })
    return this.describe(id, code)
  }
  best(code: number) {
    const work = this.full.simpler(code)
    for (;;) { const r = work.next(); if (r.done) return this.keep('best', 'La strategia più economica', code, r.value) }
  }
  /** What it costs to do without the main tools of the cheapest strategy, or with one kind of reroll only. */
  async others(code: number, stop: () => boolean = () => false): Promise<CraftRoute[]> {
    if (!this.roads.has('best') && !this.best(code)) return []
    const same = (r: CraftRoute) => r.steps.map(s => s.id).sort().join(), kinds = (id: string) => new Set(this.roads.get(id)!.road.ways.flatMap(w => w.kinds))
    const used = kinds('best'), seen = new Set([same(this.describe('best', code)!)]), out: CraftRoute[] = []
    for (const [id, name, allowed] of this.shop.t.g === 'poe1' ? POE1_ROUTES : POE2_ROUTES) {
      if (id.startsWith('-') && !used.has(id.slice(1))) continue
      // the best one already does without: it would come out again
      if (this.roads.get('best')!.road.ways.every(allowed)) continue
      const work = this.full.simpler(code, allowed)
      let step = work.next()
      // hard goals take seconds: the rest of the hub gets its turn in between
      while (!step.done) { await new Promise(r => setImmediate(r)); if (stop()) return []; step = work.next() }
      const r = this.keep(id, name, code, step.value)
      if (r && !seen.has(same(r)) && (!main.includes(id) || kinds(id).has(id))) { seen.add(same(r)); out.push(r) }
    }
    // the best one gave up a little to be shorter: one that costs less is only a longer version of it
    const best = this.describe('best', code)!.cost
    return out.filter(r => r.cost > best).sort((a, b) => a.cost - b.cost)
  }

  private state(code: number): CraftState {
    const k = this.shop.wants.length
    if (code === GOAL || code === LOST) return { rarity: 2, good: code === GOAL ? this.shop.wants.map((_, i) => i) : [], bad: [], prefixes: 0, suffixes: 0, fractured: null, end: code === GOAL ? 'done' : 'lost' }
    const x = this.shop.model.state(code), of = (n: number) => x.status.flatMap((v, i) => (v === n ? [i] : []))
    return { rarity: x.rarity, good: of(1), bad: of(2), prefixes: x.junk[0], suffixes: x.junk[1], fractured: !x.fractured ? null : x.fractured <= k ? x.fractured - 1 : x.fractured === k + 1 ? 'prefix' : 'suffix' }
  }

  private describe(id: string, code: number): CraftRoute | null {
    const { name, road } = this.roads.get(id)!, { s: start, sol } = road.at(code), sp = road.space, ways = road.ways, state = (s: number) => this.state(sp.codes[s])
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
      return { ...this.show(w), name: w.label, cost: sp.rules[rule].cost, uses, repair: back(rule), chance, when: list.slice(0, 3).map(([s, n]) => ({ state: state(s), share: n / uses })), others: Math.max(0, list.length - 3), then: [...then.values()].map(({ top, ...x }) => ({ ...x, similar: top < x.chance * 0.9 })).sort((a, b) => b.chance - a.chance) }
    })
    const buy = new Map<string, number>()
    for (const r of all) for (const [n, q] of ways[r].parts) buy.set(n, (buy.get(n) ?? 0) + q * total(r))
    const actions = all.filter(r => ways[r].id !== FRESH).reduce((n, r) => n + total(r), 0)
    return { id, name, cost: sol.cost[start], unlucky: Math.max(sol.cost[start], sp.unlucky(sol, start, all.reduce((n, r) => n + total(r), 0))), actions, steps, buy: this.shop.parts([...buy].sort((a, b) => b[1] - a[1])) }
  }
  show(w: Way): CraftWay { return { id: w.id, family: w.family, label: w.label, parts: this.shop.parts(w.parts), note: w.note } }

  /** The next thing to do on a road, whatever the item has become. */
  advise(id: string, item: CraftItem): CraftAdvice & { rule: Way } | null {
    const code = readItem(this.shop, item)
    if (!this.roads.has(id)) { id = 'best'; if (!this.roads.has(id)) this.best(code) }
    let road = this.roads.get(id)?.road, here = road?.at(code)
    // the actions of the plan may not be enough for an item changed by hand
    if (!road || !here || !Space.possible(here.cost)) { road = this.full; here = road.at(code) }
    const { s, sol, cost } = here, a = s && Space.possible(cost) ? road.space.action(sol, s) : null
    if (!a) return null
    let chance = 0
    a.next.to.forEach((t, i) => { if (sol.cost[t] < cost - 1e-9 * Math.max(1, cost)) chance += a.next.p[i] })
    return { way: this.show(road.ways[a.rule]), chance, left: cost, rule: road.ways[a.rule] }
  }
  done = (item: CraftItem) => this.shop.wants.length > 0 && this.shop.model.finish(readItem(this.shop, item)) === GOAL
}

const main = ['chaos', 'alter', 'essence', 'fossil', 'harvest']
/** Everything but the other ways to reroll. */
const with1 = (kind: string) => (w: Way) => !w.kinds.some(k => main.includes(k) && k !== kind)
const no = (...kinds: string[]) => (w: Way) => !w.kinds.some(k => kinds.includes(k))
const POE1_ROUTES: [string, string, (w: Way) => boolean][] = [
  ['essence', 'Con le essenze', with1('essence')], ['fossil', 'Con i fossili', with1('fossil')], ['harvest', 'Con Harvest', with1('harvest')], ['alter', 'Con le Alteration', with1('alter')], ['chaos', 'Solo Chaos e Alchemy', with1('chaos')],
  ['-lock', 'Senza bloccare un lato al banco', no('lock')], ['-fracture', 'Senza Fracturing Orb', no('fracture')], ['-eldritch', 'Senza orb Eldritch', no('eldritch')],
]
const POE2_ROUTES: [string, string, (w: Way) => boolean][] = [
  ['-omen', 'Senza omen', no('omen')], ['-essence', 'Senza essenze', no('essence')], ['-better', 'Senza orb Greater e Perfect', no('better')], ['-fracture', 'Senza Fracturing Orb', no('fracture')],
  ['simple', 'Solo orb, senza omen, essenze e Fracturing', no('omen', 'essence', 'fracture')],
]

// ---------------------------------------------------------------- what the page asks

const recent = new Map<string, Planner>()
const asked: Partial<Record<Game, Planner>> = {}
export async function planner(b: any): Promise<Planner> {
  const t = await target(b), wants = checkWants(t, b.wants), basePrice = Math.min(1e6, Math.max(0, Number(b.basePrice) || 0)), price = priceList(t.g)
  const key = JSON.stringify([t.g, t.base.name, t.ilvl, b.influence ?? '', wants, basePrice, t.weights, price('Divine Orb'), price('Orb of Annulment')])
  let p = recent.get(key)
  if (!p) p = new Planner(new Workshop(t, wants, price, basePrice))
  // the last few goals stay ready, for the simulator
  recent.delete(key); recent.set(key, p)
  if (recent.size > 4) recent.delete(recent.keys().next().value!)
  return p
}

export async function craftPlan(b: any): Promise<CraftPlan> {
  if (!Array.isArray(b.wants) || !b.wants.length) throw new BadRequest('Scegli almeno un mod.')
  const p = await planner(b), item = checkItem(p.shop.t, b.item), code = readItem(p.shop, item), done = p.done(item), best = done || b.more ? null : p.best(code)
  // a new goal makes the alternatives of the old one useless
  if (!b.more) asked[p.shop.t.g] = p
  return { routes: done ? [] : b.more ? await p.others(code, () => (asked[p.shop.t.g] ?? p) !== p) : best ? [best] : [], divPrice: priceList(p.shop.t.g)('Divine Orb'), unpriced: p.unpriced, done }
}

const MAX_STEPS = 50_000
export async function craftPlay(b: any, rnd: () => number = Math.random): Promise<CraftPlay> {
  const p = await planner({ ...b, wants: b.wants ?? [] }), { shop } = p, planned = shop.wants.length > 0, route = String(b.route ?? 'best')
  let item = checkItem(shop.t, b.item)
  const log: CraftPlay['log'] = [], spent = new Map<string, number>()
  let used = 0
  const act = (w: Way) => {
    const next = play(shop, w, item, rnd)
    if (!next) return false
    const name = (m: CraftMod) => m.text.join(' / ')
    log.push({ name: w.label, added: next.mods.filter(m => !item.mods.includes(m) && !item.mods.some(o => o.key === m.key && o.tier === m.tier)).map(name), removed: item.mods.filter(m => !next.mods.includes(m) && !next.mods.some(o => o.key === m.key && o.tier === m.tier)).map(name) })
    if (log.length > 30) log.shift()
    for (const [n, q] of w.parts) spent.set(n, (spent.get(n) ?? 0) + q)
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
  const code = readItem(shop, item), seen = new Set<string>()
  const done = p.done(item), a = planned && !done ? p.advise(route, item) : null
  return {
    item, done, advice: a && { way: a.way, chance: a.chance, left: a.left }, log, used, spent: shop.parts([...spent]),
    ways: shop.ways.filter(w => shop.model.fits(w.needs, code) && !seen.has(w.id) && seen.add(w.id)).map(w => p.show(w)),
  }
}
