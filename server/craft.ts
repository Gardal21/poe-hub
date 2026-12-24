import type { CraftBase, CraftItem, CraftMod, CraftPart, CraftPool, CraftTier, Game, Want } from '../shared/types.ts'
import { pricesByName } from './builds.ts'
import { benchCost, benchCosts, craftData, fossils, poe2Weights, weightKey, type BenchCosts, type Cost, type CraftData, type Fossil, type RawBase, type RawMod, type Weights } from './craftdata.ts'
import { GOAL, Model, junkLeft, type Draw, type Levels, type Needs, type Op, type Side } from './craftmath.ts'
import { BadRequest, asGame } from './farming.ts'

const GEAR = new Set(['Amulet', 'Ring', 'Belt', 'Quiver', 'Helmet', 'Body Armour', 'Gloves', 'Boots', 'Shield', 'Focus', 'Bow', 'Crossbow', 'Claw', 'Dagger', 'Wand', 'Sceptre', 'Staff', 'Spear', 'Flail', 'Talisman', 'Trap',
  'One Handed Axe', 'Two Handed Axe', 'One Handed Mace', 'Two Handed Mace', 'One Handed Sword', 'Two Handed Sword', 'One Hand Axe', 'Two Hand Axe', 'One Hand Mace', 'Two Hand Mace', 'One Hand Sword', 'Two Hand Sword'])

export async function craftBases(g: Game): Promise<CraftBase[]> {
  return (await craftData(g)).bases.filter(b => GEAR.has(b.type)).map(b => ({ name: b.name, type: b.type, subType: b.subType, level: b.level, implicit: Array.isArray(b.implicit) ? b.implicit : [], quality: !!b.quality }))
    .sort((a, b) => a.type.localeCompare(b.type) || b.level - a.level || a.name.localeCompare(b.name))
}

// ---------------------------------------------------------------- the modifiers of a base

/** The first matching tag decides the weight, as in the game data. */
export function spawnWeight(m: Pick<RawMod, 'keys' | 'weights' | 'mulKeys' | 'muls'>, tags: Set<string>) {
  const i = m.keys.findIndex(k => tags.has(k))
  let w = i < 0 ? 0 : m.weights[i]
  const j = m.mulKeys?.findIndex(k => tags.has(k)) ?? -1
  if (j >= 0) w = w * m.muls![j] / 100
  return w
}

export interface Tier extends CraftTier { id: string }
export interface Series { key: string; side: 'Prefix' | 'Suffix'; group: string; tags: string[]; source: 'normal' | 'essence' | 'fossil' | 'desecrated' | 'genesis'; tiers: Tier[]; above: Tier[]; /** fossils that make it possible */ fossils?: string[] }
const keyOf = (m: RawMod) => `${m.type}|${m.group}|${m.stats}`
const sideOf = (s: { side: 'Prefix' | 'Suffix' }): Side => (s.side === 'Prefix' ? 0 : 1)

/** Modifiers as series of tiers, best first. Those above the item level are kept apart. */
export function series(mods: RawMod[], tags: Set<string>, ilvl: number, source: Series['source'] = 'normal'): Series[] {
  const out = new Map<string, Series>()
  for (const m of mods) {
    const weight = spawnWeight(m, tags)
    if (weight <= 0) continue
    const key = keyOf(m) + (source === 'normal' || source === 'essence' ? '' : `|${source}`)
    if (!out.has(key)) out.set(key, { key, side: m.type, group: m.group, tags: m.tags ?? [], source, tiers: [], above: [] })
    const s = out.get(key)!, tier = { id: m.id, level: m.level, affix: m.affix, text: m.text, weight }
    ;(m.level <= ilvl ? s.tiers : s.above).push(tier)
  }
  for (const s of out.values()) { s.tiers.sort((a, b) => b.level - a.level); s.above.sort((a, b) => b.level - a.level) }
  return [...out.values()].filter(s => s.tiers.length)
}

/** Puts published estimates in place of the plain yes or no of PoE 2 data. */
export function weigh(list: Series[], weights: Weights) {
  const known = Object.values(weights).sort((a, b) => a - b), typical = known[known.length >> 1]
  for (const s of list) for (const x of [...s.tiers, ...s.above]) {
    const w = weights[weightKey(s.side, x.affix, x.level)]
    x.weight = w ?? typical
    if (w === undefined) x.guess = true
  }
}

const INFLUENCES = ['shaper', 'elder', 'crusader', 'basilisk', 'eyrie', 'adjudicator']
export interface Target { g: Game; base: RawBase; tags: Set<string>; ilvl: number; influenced: boolean; list: Series[]; data: CraftData; fossils: Fossil[]; costs: BenchCosts; weights: CraftPool['weights'] }
const essenceMod = (data: CraftData, e: CraftData['essences'][number], type: string) => data.mods.find(m => m.source === 'Item' && m.id === e.mods[type])

export function buildTarget(g: Game, data: CraftData, base: RawBase, ilvl: number, o: { influence?: string; fossils?: Fossil[]; costs?: BenchCosts; estimate?: { url: string; weights: Weights } | null } = {}): Target {
  // some PoE 2 bases carry the tags of the Genesis Tree, whose modifiers no orb can roll
  const own = base.tags.filter(t => !t.startsWith('genesis_tree')), tags = new Set(own)
  const influence = INFLUENCES.includes(o.influence ?? '') ? base.influence?.[o.influence!] : undefined
  if (influence) tags.add(influence)
  const rolled = (m: RawMod) => m.source === 'Item' && m.affix !== 'Subterranean' && m.affix !== 'of the Underground'
  const list = series(data.mods.filter(rolled), tags, ilvl)
  if (o.estimate) weigh(list, o.estimate.weights)
  const have = new Set(list.map(s => s.key)), usable = (o.fossils ?? []).filter(f => !f.forbidden_tags.some(x => tags.has(x)) && (!f.allowed_tags.length || f.allowed_tags.some(x => tags.has(x))))
  // modifiers that only an essence or a fossil can give
  const added = new Map<string, string[]>()
  for (const f of usable) for (const id of f.added_mods) added.set(id, [...added.get(id) ?? [], f.name])
  for (const s of series(data.mods.filter(m => added.has(m.id)), tags, ilvl, 'fossil')) list.push({ ...s, fossils: [...new Set(s.tiers.flatMap(x => added.get(x.id)!))] })
  const special = data.essences.map(e => essenceMod(data, e, base.type)).filter(m => m !== undefined && !have.has(keyOf(m))) as RawMod[]
  list.push(...series([...new Set(special)].map(m => ({ ...m, level: 1, keys: ['*'], weights: [1], mulKeys: [], muls: [] })), new Set(['*']), ilvl, 'essence').map(s => ({ ...s, tiers: s.tiers.map(x => ({ ...x, weight: 0 })) })))
  if (g === 'poe2') {
    list.push(...series(data.mods.filter(m => m.source === 'Desecrated'), tags, ilvl, 'desecrated'))
    if (own.length < base.tags.length) {
      const only = new Set(base.tags.filter(t => t.startsWith('genesis_tree')))
      list.push(...series(data.mods.filter(m => rolled(m) && !spawnWeight(m, tags)), only, ilvl, 'genesis'))
    }
  }
  return { g, base, tags, ilvl, influenced: !!influence, list, data, fossils: usable, costs: o.costs ?? {}, weights: g === 'poe1' ? { kind: 'game' } : o.estimate ? { kind: 'estimate', url: o.estimate.url } : { kind: 'equal' } }
}

export async function target(b: any): Promise<Target> {
  const g = asGame(b.game), data = await craftData(g)
  const base = data.bases.find(x => x.name === b.base && GEAR.has(x.type))
  if (!base) throw new BadRequest('Scegli una base.')
  const ilvl = Number(b.ilvl)
  if (!(ilvl >= 1 && ilvl <= 100)) throw new BadRequest('Il livello item va da 1 a 100.')
  const [f, costs, estimate] = g === 'poe1' ? await Promise.all([fossils(data.version), benchCosts(data.version), null]) : [[], {}, await poe2Weights(base, data.version)]
  return buildTarget(g, data, base, ilvl, { influence: b.influence, fossils: f, costs, estimate })
}

export type Price = (name: string) => number | null
export function priceList(g: Game): Price {
  const prices = pricesByName(g), base = g === 'poe1' ? 'Chaos Orb' : 'Exalted Orb'
  return name => (name === base ? 1 : prices.get(name)?.price ?? null)
}
const priced = (cost: Cost, price: Price): CraftPart[] => cost.map(([name, qty]) => ({ name, qty, price: price(name) }))
const benchOf = (t: Target) => t.data.bench.filter(m => m.types.includes(t.base.type))

export async function craftPool(b: any): Promise<CraftPool> {
  const t = await target(b), price = priceList(t.g)
  const bench = benchOf(t).map(m => { const cost = benchCost(t.costs, m, t.base.type); return { side: m.type as 'Prefix' | 'Suffix', group: m.group, text: m.text.join(' / '), cost: cost && priced(cost, price) } })
  return {
    list: t.list.map(({ fossils: _, ...s }) => {
      const line = bench.filter(m => m.side === s.side && m.group === s.group).at(-1)
      return { ...s, tiers: s.tiers.map(({ id: _, ...x }) => x), above: s.above.map(({ id: _, ...x }) => x), bench: line ? { text: line.text, cost: line.cost } : null }
    }),
    bench: bench.map(({ group: _, ...m }) => m),
    essences: t.data.essences.flatMap(e => { const m = essenceMod(t.data, e, t.base.type); return m ? [{ name: e.name, side: m.type, text: m.text.join(' / '), price: price(e.name) }] : [] }).sort((a, b2) => a.side.localeCompare(b2.side) || a.name.localeCompare(b2.name)),
    weights: t.weights,
  }
}

// ---------------------------------------------------------------- weights of one draw

/** How an orb bends the weights: a minimum level, only some types, or fossils. */
export interface Spec { min?: number; types?: string[]; fossils?: Fossil[] }

/** Tiers an orb with a minimum level can add. A type whose tiers are all below still shows up, with its best one. */
export const fromLevel = <T extends { level: number }>(tiers: T[], min: number) => { const ok = tiers.filter(x => x.level >= min); return ok.length ? ok : tiers.slice(0, 1) }

export function tierWeights(s: Series, spec: Spec): number[] {
  if (s.source === 'desecrated' || s.source === 'genesis' || s.source === 'essence') return s.tiers.map(() => 0)
  if (s.source === 'fossil' && !spec.fossils?.some(f => s.fossils!.includes(f.name))) return s.tiers.map(() => 0)
  if (spec.types && !spec.types.some(x => s.tags.includes(x))) return s.tiers.map(() => 0)
  const scale = (spec.fossils ?? []).reduce((k, f) => [...f.positive_mod_weights, ...f.negative_mod_weights].reduce((n, w) => (s.tags.includes(w.tag) ? n * w.weight / 100 : n), k), 1)
  const open = spec.min ? new Set(fromLevel(s.tiers, spec.min)) : null
  return s.tiers.map(x => (!open || open.has(x) ? x.weight * scale : 0))
}
const sum = (list: number[]) => list.reduce((n, x) => n + x, 0)

export function drawFor(list: Series[], wants: Want[], spec: Spec): Draw {
  const found = wants.map(w => list.find(s => s.key === w.key)!)
  const good = wants.map(() => 0), bad = wants.map(() => 0), others = [new Map<string, number>(), new Map<string, number>()]
  for (const s of list) {
    const w = tierWeights(s, spec), all = sum(w)
    if (!all) continue
    const i = found.findIndex(f => f === s || (f.group === s.group && f.side === s.side))
    if (i < 0) others[sideOf(s)].set(s.group, (others[sideOf(s)].get(s.group) ?? 0) + all)
    else if (found[i] === s) { const g = sum(w.slice(0, wants[i].tier)); good[i] += g; bad[i] += all - g } else bad[i] += all
  }
  return { good, bad, junk: [junkLeft([...others[0].values()]), junkLeft([...others[1].values()])] }
}

function levelsFor(list: Series[], wants: Want[], spec: Spec): Levels {
  const pmf = (parts: [number, number][]) => { const a = new Float64Array(101); let all = 0; for (const [l, w] of parts) { a[Math.min(100, l)] += w; all += w } if (!all) a[1] = all = 1; return a.map(x => x / all) }
  const of = (s: Series, from: number, to?: number): [number, number][] => { const w = tierWeights(s, spec); return s.tiers.map((x, i): [number, number] => [x.level, w[i]]).slice(from, to) }
  const found = wants.map(w => list.find(s => s.key === w.key)!), free = list.filter(s => !found.some(f => f.group === s.group))
  return { good: found.map((s, i) => pmf(of(s, 0, wants[i].tier))), bad: found.map((s, i) => pmf(of(s, wants[i].tier))), junk: [pmf(free.filter(s => !sideOf(s)).flatMap(s => of(s, 0))), pmf(free.filter(s => sideOf(s)).flatMap(s => of(s, 0)))] }
}

// ---------------------------------------------------------------- the ways to change an item

/** `kinds` name what a strategy can do without; `extra` ways exist only in the simulator. */
export interface Way { id: string; family: string; label: string; parts: Cost; needs: Needs; ops: Op[]; kinds: string[]; extra?: boolean; note?: string; last?: boolean; /** takes everything back to the start */ reset?: boolean }
export const FRESH = 'base'

/** Rares rolled by an orb have 4, 5 or 6 modifiers in proportion 8 : 3 : 1; half of the magic items have two. */
const RARE: [number, number][] = [[4, 8 / 12], [5, 3 / 12], [6, 1 / 12]], MAGIC: [number, number][] = [[1, 0.5], [2, 0.5]]
const HARVEST: [string, string[], string, number][] = [
  ['Fire', ['fire'], 'Wild', 50], ['Cold', ['cold'], 'Vivid', 50], ['Lightning', ['lightning'], 'Primal', 50], ['Physical', ['physical'], 'Vivid', 50],
  ['Life', ['life'], 'Wild', 75], ['Defence', ['defences', 'defence'], 'Primal', 75], ['Attack', ['attack'], 'Wild', 75], ['Caster', ['caster'], 'Primal', 75],
  ['Chaos', ['chaos'], 'Vivid', 100], ['Speed', ['speed'], 'Vivid', 150], ['Critical', ['critical'], 'Primal', 150],
]
const RESONATORS = ['Primitive Chaotic Resonator', 'Potent Chaotic Resonator', 'Powerful Chaotic Resonator']
const SIDE_NAMES = ['prefissi', 'suffissi']

/** Middle of the first range in a line: enough to compare an essence or the bench with a tier. */
const size = (text: string[]) => { const n = (text[0].match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number); return n.length > 1 ? (Math.abs(n[0]) + Math.abs(n[1])) / 2 : Math.abs(n[0] ?? 0) }

export class Workshop {
  readonly t: Target
  readonly wants: Want[]
  readonly specs: Spec[] = []
  readonly draws: Draw[] = []
  readonly ways: Way[]
  readonly model: Model
  readonly mods = new Map<string, RawMod | { id: string; type: 'Prefix' | 'Suffix'; text: string[]; group: string }>()
  private price: Price
  constructor(t: Target, wants: Want[], price: Price, basePrice: number) {
    this.t = t; this.wants = wants; this.price = name => (name === FRESH ? basePrice : price(name))
    const levels = t.g === 'poe2' ? levelsFor(t.list, wants, { min: t.ilvl >= 50 ? 50 : t.ilvl >= 35 ? 35 : 0 }) : null
    this.model = new Model(wants.map(w => sideOf(this.series(w))), this.draws, levels)
    this.ways = [{ id: FRESH, family: 'Base', label: 'Base nuova', parts: [[FRESH, 1]], needs: { rarity: [0, 1, 2] }, ops: [], kinds: [], reset: true }, ...(t.g === 'poe1' ? this.poe1() : this.poe2())]
  }
  series = (w: Want) => this.t.list.find(s => s.key === w.key)!
  cost(w: Way): number | null { return w.parts.reduce<number | null>((n, [name, qty]) => { const p = this.price(name); return n === null || p === null ? null : n + p * qty }, 0) }
  parts = (cost: Cost) => priced(cost, this.price)
  private spec(s: Spec) {
    const same = this.specs.findIndex(x => x.min === s.min && x.types === s.types && x.fossils === s.fossils)
    if (same >= 0) return same
    this.draws.push(drawFor(this.t.list, this.wants, s))
    return this.specs.push(s) - 1
  }
  private pools: { s: Series; side: Side; i: number; w: number }[][] = []
  /** Every tier a draw can give, one by one, for the simulator. */
  pool(draw: number) { return this.pools[draw] ??= this.t.list.flatMap(s => tierWeights(s, this.specs[draw]).map((w, i) => ({ s, side: sideOf(s), i, w }))).filter(x => x.w > 0) }
  /** The operation that adds a known modifier. */
  private give(m: RawMod): Extract<Op, { do: 'give' }> {
    this.mods.set(m.id, m)
    const i = this.wants.findIndex(w => { const s = this.series(w); return s.group === m.group && s.side === m.type })
    return { do: 'give', want: i, good: i >= 0 && this.reaches(m, i), side: m.type === 'Prefix' ? 0 : 1, mod: m.id }
  }
  /** Whether a modifier from outside the pool is at least as good as the tier asked for. */
  private reaches(m: Pick<RawMod, 'id' | 'text' | 'group' | 'type'> & { stats?: string }, i: number) {
    const s = this.series(this.wants[i]), at = s.tiers.findIndex(x => x.id === m.id)
    if (at >= 0) return at < this.wants[i].tier
    const shape = (text: string[]) => text.join('/').replace(/[+-]?\(?[\d.]+(?:-[\d.]+)?\)?/g, '#')
    return (m.stats === undefined ? shape(m.text) === shape(s.tiers[0].text) : s.key.startsWith(keyOf(m as RawMod))) && size(m.text) >= size(s.tiers[this.wants[i].tier - 1].text)
  }
  /** Ways that do the same to the goal: only the cheapest is worth planning with. */
  private cheapest(list: Way[]): Way[] {
    const best = new Map<string, Way>(), unknown = new Set<Way>()
    for (const w of list) {
      const g = w.ops.find(o => o.do === 'give')!, key = g.want < 0 || !g.good ? '' : `${g.want}`
      if (!key) continue
      // kept so that the plan can say it had to do without
      if (this.cost(w) === null) unknown.add(w)
      else if (!best.has(key) || this.cost(w)! < this.cost(best.get(key)!)!) best.set(key, w)
    }
    return list.map(w => (unknown.has(w) || [...best.values()].includes(w) ? w : { ...w, extra: true }))
  }

  // -------------------------------------------------------------- PoE 1
  private poe1(): Way[] {
    const plain = this.spec({}), rare: Op = { do: 'fill', draw: plain, totals: RARE }, magic: Op = { do: 'fill', draw: plain, totals: MAGIC }, add: Op = { do: 'add', draw: plain }
    const up: Op = { do: 'rarity', to: 2 }, out: Way[] = []
    const orb = (name: string, rarity: Needs['rarity'], ops: Op[], kinds: string[] = [], note?: string) => out.push({ id: name, family: 'Orb', label: name, parts: [[name, 1]], needs: { rarity }, ops, kinds, note })
    orb('Orb of Transmutation', [0], [{ do: 'rarity', to: 1 }, magic])
    orb('Orb of Alteration', [1], [{ do: 'clear' }, magic], ['alter'])
    orb('Orb of Augmentation', [1], [add])
    orb('Regal Orb', [1], [up, add])
    orb('Orb of Alchemy', [0], [up, rare], ['chaos'])
    orb('Chaos Orb', [2], [{ do: 'clear' }, rare], ['chaos'])
    orb('Orb of Scouring', [1, 2], [{ do: 'clear' }, { do: 'rarity', to: 0 }])
    out.at(-1)!.reset = true
    orb('Exalted Orb', [2], [add])
    orb('Orb of Annulment', [1, 2], [{ do: 'remove' }])
    if (!this.t.influenced) out.push({ id: 'Fracturing Orb', family: 'Orb', label: 'Fracturing Orb', parts: [['Fracturing Orb', 1]], needs: { rarity: [2], min: 4, unfractured: true }, ops: [{ do: 'fracture' }], kinds: ['fracture'], note: 'Blocca per sempre un mod a caso' })
    if (!this.t.influenced && ['Helmet', 'Body Armour', 'Gloves', 'Boots'].includes(this.t.base.type)) for (const side of [0, 1] as const) {
      const set = side ? 'Lesser Eldritch Ichor' : 'Lesser Eldritch Ember', who = `${side ? 'Eater of Worlds' : 'Searing Exarch'} dominante: tocca solo i ${SIDE_NAMES[side]}`
      out.push({ id: `eldritch-ex-${side}`, family: 'Eldritch', label: `Eldritch Exalted Orb (${SIDE_NAMES[side]})`, parts: [['Eldritch Exalted Orb', 1], [set, 1]], needs: { rarity: [2], room: side }, ops: [{ ...add, side }], kinds: ['eldritch'], note: who })
      out.push({ id: `eldritch-an-${side}`, family: 'Eldritch', label: `Eldritch Orb of Annulment (${SIDE_NAMES[side]})`, parts: [['Eldritch Orb of Annulment', 1], [set, 1]], needs: { rarity: [1, 2] }, ops: [{ do: 'remove', side }], kinds: ['eldritch'], note: who })
    }

    const wanted = this.wants.map(this.series)
    const harvest = HARVEST.map(([name, types, colour, amount]) => {
      const first = this.spec({ types }), useful = wanted.some(s => s.tags.some(x => types.includes(x)))
      return { name, cost: [`${colour} Crystallised Lifeforce`, amount] as [string, number], ops: [{ do: 'add', draw: first }, rare] as Op[], useful, types }
    })
    for (const h of harvest) out.push({ id: `harvest-${h.name}`, family: 'Harvest', label: `Reforge ${h.name}`, parts: [h.cost], needs: { rarity: [2] }, ops: [{ do: 'clear' }, ...h.ops], kinds: ['harvest'], extra: !h.useful, note: `Rifà tutto, con almeno un mod ${h.name}` })

    out.push(...this.cheapest(this.t.data.essences.flatMap((e): Way[] => {
      const mod = essenceMod(this.t.data, e, this.t.base.type)
      return mod ? [{ id: e.name, family: 'Essenze', label: e.name, parts: [[e.name, 1]], needs: { rarity: /^(Whispering|Muttering|Weeping|Wailing)/.test(e.name) ? [0] : [0, 2] }, ops: [up, { do: 'clear' }, this.give(mod), rare], kinds: ['essence'], note: `Rifà tutto, con ${mod.text.join(' / ')}` }] : []
    })))
    out.push(...this.fossilWays())

    // the bench: finishing touches, and locks that protect a side
    const bench = benchOf(this.t).map((m, i) => ({ ...m, i, cost: benchCost(this.t.costs, m, this.t.base.type) })), named = (text: string) => bench.find(m => m.text[0] === text && m.cost)
    const crafts = this.wants.map((_, i) => {
      const s = wanted[i], fits = bench.filter(m => m.cost && m.type === s.side && m.group === s.group && this.reaches({ ...m, id: '' } as never, i))
      return fits.map(m => ({ m, each: this.cost({ parts: m.cost! } as Way) })).filter(x => x.each !== null).sort((a, b) => a.each! - b.each!)[0]?.m
    })
    const multi = named('Can have up to 3 Crafted Modifiers')
    crafts.forEach((m, i) => {
      if (!m) return
      out.push({ id: `craft-${i}`, family: 'Banco', label: `Al banco: ${m.text.join(' / ')}`, parts: m.cost!, needs: { rarity: [2] }, ops: [{ do: 'craft', wants: [i], texts: [m.text.join(' / ')] }], kinds: ['bench'], last: true })
      if (multi) crafts.forEach((n, j) => { if (n && j > i) out.push({ id: `craft-${i}-${j}`, family: 'Banco', label: `Al banco: più mod craftati, ${m.text.join(' / ')} e ${n.text.join(' / ')}`, parts: merge([...multi.cost!, ...m.cost!, ...n.cost!]), needs: { rarity: [2] }, ops: [{ do: 'craft', wants: [i, j], texts: [m.text.join(' / '), n.text.join(' / ')], meta: multi.text[0] }], kinds: ['bench'], last: true }) })
    })
    for (const keep of [0, 1] as const) {
      const what = keep ? 'Suffix' : 'Prefix', other = (1 - keep) as Side, useful = wanted.some(s => sideOf(s) === keep)
      for (const n of [1, 2, 3]) {
        const lock = named(n === 3 ? `${what} Modifiers cannot be changed` : n === 1 ? `1 ${what} Modifier cannot be changed` : `2 ${what} Modifiers cannot be changed`)
        if (!lock) continue
        const needs: Needs = { rarity: [2], count: [keep, n], room: other }, name = `Blocca i ${SIDE_NAMES[keep]} al banco (${n})`, base = { family: 'Blocchi', needs, kinds: ['lock'], extra: !useful, note: `I ${n} ${SIDE_NAMES[keep]} restano, il resto cambia` }
        out.push({ ...base, id: `lock-${keep}-${n}-scour`, label: `${name}, poi Orb of Scouring`, parts: [...lock.cost!, ['Orb of Scouring', 1]], ops: [{ do: 'clear', keep }] })
        out.push({ ...base, id: `lock-${keep}-${n}-chaos`, label: `${name}, poi Chaos Orb`, parts: merge([...lock.cost!, ['Chaos Orb', 1]]), ops: [{ do: 'clear', keep }, rare] })
        for (const h of harvest) if (h.useful && wanted.some(s => sideOf(s) === other && s.tags.some(x => h.types.includes(x)))) out.push({ ...base, id: `lock-${keep}-${n}-${h.name}`, label: `${name}, poi Harvest ${h.name}`, parts: [...lock.cost!, h.cost], ops: [{ do: 'clear', keep }, ...h.ops] })
      }
    }
    return out
  }

  private fossilWays(): Way[] {
    const usable = this.t.fossils, make = (set: Fossil[], extra: boolean): Way => ({
      id: `fossil-${set.map(f => f.name).join('+')}`, family: 'Fossili', label: set.map(f => f.name).join(' + '), parts: [...set.map((f): [string, number] => [f.name, 1]), [RESONATORS[set.length - 1], 1]],
      needs: { rarity: [2] }, ops: [{ do: 'clear' }, { do: 'fill', draw: this.spec({ fossils: set }), totals: RARE }], kinds: ['fossil'], extra, note: 'Rifà tutto, con i pesi dei fossili' })
    if (!usable.length) return []
    // how often each wanted modifier, and all of them together, come out of one use
    const blank = this.model.code({ rarity: 2, fractured: 0, status: this.wants.map(() => 0), junk: [0, 0] })
    const score = (set: Fossil[]) => {
      const draw = drawFor(this.t.list, this.wants, { fossils: set }), m = new Model(this.model.sides, [draw]), hits = this.wants.map(() => 0)
      let all = 0
      for (const [c, p] of m.run([{ do: 'fill', draw: 0, totals: RARE }], blank)!) if (c === GOAL) { all += p; hits.forEach((_, i) => { hits[i] += p }) } else if (c >= 0) m.state(c).status.forEach((x, i) => { if (x === 1) hits[i] += p })
      const price = this.cost({ parts: [...set.map((f): [string, number] => [f.name, 1]), [RESONATORS[set.length - 1], 1]] } as unknown as Way)
      return { set, all, hits, price }
    }
    const plain = score([]), single = usable.map(f => score([f]))
    const helps = (x: ReturnType<typeof score>) => x.all > plain.all * 1.05 || x.hits.some((h, i) => h > plain.hits[i] * 1.3)
    const useful = single.filter(helps).sort((a, b) => b.all - a.all).slice(0, 7).map(x => x.set[0])
    const pairs = useful.flatMap((a, i) => useful.slice(i + 1).map(b => score([a, b]))), triples = useful.slice(0, 5).flatMap((a, i, h) => h.slice(i + 1).flatMap((b, j) => h.slice(i + j + 2).map(c => score([a, b, c]))))
    const list = [...single.filter(helps), ...pairs, ...triples].filter(x => x.price !== null)
    const picked = new Set(list.filter(x => x.all > 0).sort((a, b) => a.price! / a.all - b.price! / b.all).slice(0, 3))
    this.wants.forEach((_, i) => { const best = list.filter(x => x.hits[i] > 0).sort((a, b) => a.price! / a.hits[i] - b.price! / b.hits[i])[0]; if (best) picked.add(best) })
    const plan = [...picked].map(x => make(x.set, false)), ids = new Set(plan.map(w => w.id))
    const unknown = new Set(single.filter(x => x.price === null && helps(x)).map(x => x.set[0]))
    return [...plan, ...usable.map(f => make([f], !unknown.has(f))).filter(w => !ids.has(w.id))]
  }

  // -------------------------------------------------------------- PoE 2
  private poe2(): Way[] {
    const out: Way[] = [], up: Op = { do: 'rarity', to: 2 }, ilvl = this.t.ilvl
    const levels = (list: [string, number][]) => list.filter(([, min]) => min <= ilvl).map(([size2, min]) => ({ size: size2, draw: this.spec(min ? { min } : {}), min, kinds: size2 ? ['better'] : [] }))
    const orb = (family: string, size2: string, omens: string[], needs: Needs, ops: Op[], kinds: string[], note?: string) => {
      const name = size2 + family
      out.push({ id: [name, ...omens].join(' + '), family, label: [name, ...omens].join(' + '), parts: [[name, 1], ...omens.map((o): [string, number] => [o, 1])], needs, ops, kinds: omens.length ? [...kinds, 'omen'] : kinds, note })
    }
    const sided = (what: string): [string[], Side | undefined][] => [[[], undefined], [[`Omen of Sinistral ${what}`], 0], [[`Omen of Dextral ${what}`], 1]]
    const small = levels([['', 0], ['Greater ', 44], ['Perfect ', 70]]), big = levels([['', 0], ['Greater ', 35], ['Perfect ', 50]]), at = (min: number) => (min ? `Mod di livello ${min} o più` : undefined)
    for (const l of small) orb('Orb of Transmutation', l.size, [], { rarity: [0] }, [{ do: 'rarity', to: 1 }, { do: 'add', draw: l.draw }], l.kinds, at(l.min))
    for (const l of small) orb('Orb of Augmentation', l.size, [], { rarity: [1] }, [{ do: 'add', draw: l.draw }], l.kinds, at(l.min))
    for (const l of big) for (const [omens, side] of sided('Coronation')) orb('Regal Orb', l.size, omens, { rarity: [1] }, [up, { do: 'add', draw: l.draw, side }], l.kinds, at(l.min))
    const plain = this.spec({}), four = (side?: Side): Op[] => (side === undefined ? [{ do: 'fill', draw: plain, totals: [[4, 1]] }] : [0, 1, 2, 3].map((i): Op => ({ do: 'add', draw: plain, side: i < 3 ? side : (1 - side) as Side })))
    for (const [omens, side] of sided('Alchemy')) orb('Orb of Alchemy', '', omens, { rarity: [0] }, [up, ...four(side)], [], side === undefined ? undefined : `3 ${SIDE_NAMES[side]} e 1 dell'altro lato`)
    for (const l of big) for (const [omens, side] of sided('Exaltation')) {
      const add: Op = { do: 'add', draw: l.draw, side }
      orb('Exalted Orb', l.size, omens, { rarity: [2] }, [add], l.kinds, at(l.min))
      orb('Exalted Orb', l.size, [...omens, 'Omen of Greater Exaltation'], { rarity: [2] }, [add, add], l.kinds, ['Due mod', at(l.min)].filter(Boolean).join(', '))
    }
    for (const l of big) {
      const add: Op = { do: 'add', draw: l.draw }
      for (const [omens, side] of sided('Erasure')) orb('Chaos Orb', l.size, omens, { rarity: [2] }, [{ do: 'remove', side }, add], [...l.kinds, 'chaos'], at(l.min))
      orb('Chaos Orb', l.size, ['Omen of Whittling'], { rarity: [2] }, [{ do: 'remove', lowest: true }, add], [...l.kinds, 'chaos'], ['Toglie il mod di livello più basso', at(l.min)].filter(Boolean).join('. '))
    }
    for (const [omens, side] of sided('Annulment')) orb('Orb of Annulment', '', omens, { rarity: [1, 2] }, [{ do: 'remove', side }], ['annul'])
    orb('Fracturing Orb', '', [], { rarity: [2], min: 4, unfractured: true }, [{ do: 'fracture' }], ['fracture'], 'Blocca per sempre un mod a caso')

    const essence = (names: (n: string) => boolean, omens: string[], side: Side | undefined, perfect: boolean) => this.cheapest(this.t.data.essences.filter(e => names(e.name)).flatMap((e): Way[] => {
      const mod = essenceMod(this.t.data, e, this.t.base.type)
      if (!mod) return []
      const give = this.give(mod), name = [e.name, ...omens].join(' + ')
      return [{ id: name, family: 'Essenze', label: name, parts: [[e.name, 1], ...omens.map((o): [string, number] => [o, 1])], needs: { rarity: [perfect ? 2 : 1] }, ops: perfect ? [{ do: 'remove', side, room: give.side }, give] : [up, give], kinds: ['essence', ...(omens.length ? ['omen'] : [])], note: `${perfect ? 'Toglie un mod, poi aggiunge' : 'Da magico a raro, con'} ${mod.text.join(' / ')}` }]
    }))
    // the essence of the Breach gives a fractured modifier and the one of the Abyss a mark: neither is an ordinary one
    const special = (n: string) => /the (Abyss|Breach)$/.test(n), removes = (n: string) => !special(n) && /^Perfect|Hysteria|Delirium|Horror|Insanity/.test(n)
    out.push(...essence(n => !special(n) && !removes(n), [], undefined, false))
    for (const [omens, side] of sided('Crystallisation')) out.push(...essence(removes, omens, side, true))
    return out
  }
}
export const merge = (cost: Cost): Cost => [...cost.reduce((m, [n, q]) => m.set(n, (m.get(n) ?? 0) + q), new Map<string, number>())]

// ---------------------------------------------------------------- a real item, in the simulator

/** The state of an item with respect to the goal. */
export function readItem(shop: Workshop, item: CraftItem): number {
  const found = shop.wants.map(shop.series), status = found.map(() => 0), junk: [number, number] = [0, 0]
  let fractured = 0
  for (const m of item.mods) {
    const i = found.findIndex(s => s.group === m.group && s.side === m.side)
    if (i >= 0) status[i] = m.key === found[i].key && m.tier > 0 && m.tier <= shop.wants[i].tier ? 1 : 2
    else junk[sideOf(m)] = Math.min(3, junk[sideOf(m)] + 1)
    if (m.fractured) fractured = i >= 0 ? i + 1 : shop.wants.length + 1 + sideOf(m)
  }
  return shop.model.code({ rarity: item.rarity, fractured, status, junk })
}

/** Does to a real item what the orb does in the game; null when the game would refuse. */
export function play(shop: Workshop, way: Way, item: CraftItem, rnd: () => number): CraftItem | null {
  let { rarity, mods } = item
  const { list } = shop.t, count = (side: Side) => mods.filter(m => sideOf(m) === side).length, cap = () => (rarity === 2 ? 3 : rarity)
  if (!shop.model.fits(way.needs, readItem(shop, item))) return null
  if (way.id === FRESH) return { rarity: 0, mods: [] }
  const pick = <T>(all: T[], weight: (x: T) => number) => { let x = rnd() * all.reduce((n, y) => n + weight(y), 0); return all.find(y => (x -= weight(y)) < 0) ?? all.at(-1) }
  const add = (draw: number, side?: Side) => {
    const room = [0, 1].map(x => count(x as Side) < cap() && (side === undefined || side === x)), taken = new Set(mods.map(m => m.group))
    const hit = pick(shop.pool(draw).filter(x => room[x.side] && !taken.has(x.s.group)), x => x.w)
    if (!hit) return false
    mods = [...mods, onItem(hit.s, hit.i)]
    return true
  }
  for (const op of way.ops) {
    if (op.do === 'rarity') rarity = op.to === 0 && mods.length ? 1 : op.to
    else if (op.do === 'clear') mods = mods.filter(m => m.fractured || sideOf(m) === op.keep)
    else if (op.do === 'add') { if (!add(op.draw, op.side)) return null }
    else if (op.do === 'fill') { let x = rnd(); const total = (op.totals.find(([, p]) => (x -= p) < 0) ?? op.totals.at(-1)!)[0]; while (mods.length < total && add(op.draw)); }
    else if (op.do === 'remove') {
      const forced = op.room !== undefined && count(op.room) >= 3 ? op.room : undefined, only = op.side ?? forced
      if (forced !== undefined && op.side !== undefined && op.side !== forced) return null
      let loose = mods.filter(m => !m.fractured && (only === undefined || only === sideOf(m)))
      if (op.lowest) { const min = Math.min(...loose.map(m => m.level)); loose = loose.filter(m => m.level === min) }
      const gone = pick(loose, () => 1)
      if (!gone) return null
      mods = mods.filter(m => m !== gone)
    } else if (op.do === 'fracture') { const m = pick(mods, () => 1)!; mods = mods.map(x => (x === m ? { ...x, fractured: true } : x)) }
    else if (op.do === 'give') {
      const raw = shop.mods.get(op.mod) as RawMod
      if (count(op.side) >= cap() || mods.some(m => m.group === raw.group)) return null
      const s = list.find(x => x.tiers.some(y => y.id === raw.id))
      mods = [...mods, s ? onItem(s, s.tiers.findIndex(y => y.id === raw.id)) : { key: op.good ? shop.wants[op.want].key : keyOf(raw), side: raw.type, group: raw.group, tier: op.good ? shop.wants[op.want].tier : 0, level: raw.level, affix: raw.affix, text: raw.text }]
    } else {
      if (mods.some(m => m.crafted)) return null
      const made = op.wants.map((w, i): CraftMod => { const s = shop.series(shop.wants[w]); return { key: s.key, side: s.side, group: s.group, tier: shop.wants[w].tier, level: 1, affix: 'al banco', text: [op.texts[i]], crafted: true } })
      if (op.meta) made.push({ key: 'multi', side: 'Suffix', group: 'multi', tier: 0, level: 1, affix: 'al banco', text: [op.meta], crafted: true })
      mods = [...mods, ...made]
      if (count(0) > 3 || count(1) > 3) return null
    }
  }
  return { rarity, mods }
}
const onItem = (s: Series, i: number): CraftMod => ({ key: s.key, side: s.side, group: s.group, tier: i + 1, level: s.tiers[i].level, affix: s.tiers[i].affix, text: s.tiers[i].text })
