import type { Want } from '../shared/types.ts'
import { CATALYSED, INFLUENCES, VIALS, benchOf, buildTarget, drawFor, emotionsOf, essenceMod, essencesOf, keyOf, levelsFor, priced, sideOf, sum, tierWeights, type Price, type Series, type Spec, type Target } from './craft.ts'
import { alloyMod, benchCost, isEssence, type Cost, type Fossil, type RawMod } from './craftdata.ts'
import { GOAL, Model, Space, type Draw, type Needs, type Op, type Rule, type Side, type Solution } from './craftmath.ts'

// ---------------------------------------------------------------- the ways to change an item

/** `kinds` name what a strategy can do without; `extra` ways exist only in the simulator. */
export interface Way {
  id: string; family: string; label: string; parts: Cost; needs: Needs; ops: Op[]; kinds: string[]; extra?: boolean; note?: string; last?: boolean
  /** takes everything back to the start */
  reset?: boolean
  /** items to make apart, one of each for every use */
  apart?: Spare[]
}
export const FRESH = 'base'
/** Dust and gold, not something to buy: it is free unless the user says otherwise. */
export const RECOMBINE = 'Recombinator'

/** Rares rolled by an orb have 4, 5 or 6 modifiers in proportion 8 : 3 : 1; half of the magic items have two. */
const RARE: [number, number][] = [[4, 8 / 12], [5, 3 / 12], [6, 1 / 12]], MAGIC: [number, number][] = [[1, 0.5], [2, 0.5]]
const HARVEST: [string, string[], string, number][] = [
  ['Fire', ['fire'], 'Wild', 50], ['Cold', ['cold'], 'Vivid', 50], ['Lightning', ['lightning'], 'Primal', 50], ['Physical', ['physical'], 'Vivid', 50],
  ['Life', ['life'], 'Wild', 75], ['Defence', ['defences', 'defence'], 'Primal', 75], ['Attack', ['attack'], 'Wild', 75], ['Caster', ['caster'], 'Primal', 75],
  ['Chaos', ['chaos'], 'Vivid', 100], ['Speed', ['speed'], 'Vivid', 150], ['Critical', ['critical'], 'Primal', 150],
]
/** Catalysts by the type of modifier they help, and how many bring a rare to 20% of quality: the game gives little per use on a high item level, how much is not published. */
export const CATALYSTS: [string, string[], string][] = [
  ['vita', ['life'], 'Flesh Catalyst'], ['mana', ['mana'], 'Neural Catalyst'], ['difese', ['defences', 'defence'], 'Carapace Catalyst'], ['fisico', ['physical'], "Uul-Netol's Catalyst"], ['fuoco', ['fire'], "Xoph's Catalyst"],
  ['freddo', ['cold'], "Tul's Catalyst"], ['fulmine', ['lightning'], "Esh's Catalyst"], ['caos', ['chaos'], "Chayula's Catalyst"], ['attacco', ['attack'], 'Reaver Catalyst'], ['incantesimi', ['caster'], 'Sibilant Catalyst'],
  ['velocità', ['speed'], 'Skittering Catalyst'], ['attributi', ['attribute'], 'Adaptive Catalyst'], ['minion', ['minion'], 'Necrotic Catalyst'],
]
export const CATALYST_USES = 20
const LORD_OMENS: Record<string, string> = { ulaman: 'Omen of the Sovereign', amanamu: 'Omen of the Liege', kurgal: 'Omen of the Blackblooded' }
const RESONATORS = ['Primitive Chaotic Resonator', 'Potent Chaotic Resonator', 'Powerful Chaotic Resonator']
/** The element each one gives. Lightning, Cold and Fire come from one another, Chaos from all three. */
const FLUXES: Record<string, string> = { 'Blazing Flux': 'Fire', 'Chilling Flux': 'Cold', 'Crackling Flux': 'Lightning', 'Void Flux': 'Chaos' }
/** The element of a modifier that gives one resistance, plain or maximum, when it is among these. */
export const resists = (text: string[], among: string[]) => { const e = text.length === 1 ? text[0].match(/ to (?:Maximum )?(Fire|Cold|Lightning|Chaos) Resistance$/)?.[1] : undefined; return e && among.includes(e) ? e : undefined }
/** What marks a modifier to be reforged: for weapons and quivers, for armour and belts, for amulets and rings. Plain, Greater and Perfect. */
const MARKS = [['Crimson Iron', 'Sanguine Iron', 'Sovereign Iron'], ['Scarlet Hide', 'Incurable Hide', 'Undying Hide'], ['Vermilion Gold', 'Auric Gold', 'Eternal Gold']]
const ARMOUR = new Set(['Helmet', 'Body Armour', 'Gloves', 'Boots', 'Tower Shield', 'Crest Shield', 'Targe', 'Buckler', 'Focus'])
const SIDE_NAMES = ['prefissi', 'suffissi']

/** Middle of the first range in a line: enough to compare an essence or the bench with a tier. */
const size = (text: string[]) => { const n = (text[0].match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number); return n.length > 1 ? (Math.abs(n[0]) + Math.abs(n[1])) / 2 : Math.abs(n[0] ?? 0) }

/** An item with some of the wanted modifiers, made apart with the simplest means: a magic one rolled until they come out. */
export class Spare {
  readonly name: string
  readonly shop: Workshop
  readonly space: Space
  readonly sol: Solution
  /** null when it cannot be made, or something it takes has no price */
  readonly cost: number | null = null
  readonly uses: [Way, number][] = []
  /** what else is on it when it is ready: prefixes, suffixes and the chance */
  readonly shapes: { junk: [number, number]; p: number }[] = []
  constructor(name: string, shop: Workshop) {
    this.name = name; this.shop = shop
    this.space = new Space(shop.model, shop.ways.map((w): Rule => ({ ops: w.ops, needs: w.needs, cost: Math.max(1e-6, shop.cost(w) ?? 1e9) })), 0)
    this.sol = this.space.solve({ start: 2 })
    const cost = this.sol.cost[2] + shop.cost(shop.ways[0])!
    if (cost > 1e8) return
    this.cost = cost
    const uses = new Map<Way, number>([[shop.ways[0], 1]])
    for (const [s, n] of this.space.visits(this.sol, 2)) {
      const a = this.space.action(this.sol, s)
      if (!a) continue
      const w = shop.ways[a.rule]
      if (w.id === 'take') this.shapes.push({ junk: shop.model.state(this.space.codes[s]).junk, p: n }); else uses.set(w, (uses.get(w) ?? 0) + n)
    }
    this.uses = [...uses]
  }
}

export class Workshop {
  readonly t: Target
  readonly wants: Want[]
  readonly specs: Spec[] = []
  readonly draws: Draw[] = []
  readonly ways: Way[]
  readonly model: Model
  readonly mods = new Map<string, RawMod | { id: string; type: 'Prefix' | 'Suffix'; text: string[]; group: string }>()
  readonly price: Price
  private basePrice: number
  /** `spare`: only what it takes to make an item for another one */
  constructor(t: Target, wants: Want[], price: Price, basePrice: number, spare = false) {
    this.t = t; this.wants = wants; this.basePrice = basePrice
    this.price = name => (name === FRESH ? basePrice : price(name) ?? (name === RECOMBINE ? 0 : null))
    const levels = t.g === 'poe2' ? levelsFor(t.list, wants, { min: t.ilvl >= 50 ? 50 : t.ilvl >= 35 ? 35 : 0 }) : null
    const jewel = t.base.type === 'Jewel'
    this.model = new Model(wants.map(w => sideOf(this.series(w))), this.draws, levels, jewel ? 2 : 3, jewel)
    if (t.later) this.model.plain = []
    this.ways = [{ id: FRESH, family: 'Base', label: 'Base nuova', parts: [[FRESH, 1]], needs: { rarity: [0, 1, 2] }, ops: [], kinds: [], reset: true }]
    if (spare) this.ways.push(...this.small()); else this.ways.push(...(t.g === 'poe1' ? this.poe1() : this.poe2()))
  }
  series = (w: Want) => this.t.list.find(s => s.key === w.key)!
  cost(w: Pick<Way, 'parts' | 'apart'>): number | null {
    const mine = w.parts.reduce<number | null>((n, [name, qty]) => { const p = this.price(name); return n === null || p === null ? null : n + p * qty }, 0)
    return (w.apart ?? []).reduce((n, x) => (n === null || x.cost === null ? null : n + x.cost), mine)
  }
  parts = (cost: Cost) => priced(cost, this.price)
  private names = new Map<string, number>()
  private spec(s: Spec) {
    const name = JSON.stringify([s.min, s.types, s.boost, s.fossils?.map(f => f.name), s.veiled, s.abyss, s.lord, s.altered, s.influence, s.blood]), same = this.names.get(name)
    if (same !== undefined) return same
    this.draws.push(drawFor(this.t.list, this.wants, s))
    this.model.plain?.push(drawFor(this.t.list, this.wants, s, true))
    this.names.set(name, this.specs.length)
    return this.specs.push(s) - 1
  }
  private pools: Record<string, { s: Series; side: Side; i: number; w: number }[]> = {}
  /** Every tier a draw can give, one by one, for the simulator. `types`: only modifiers of these types. */
  pool(draw: number, before = false, types?: string[]) {
    return this.pools[`${draw}${before}${types?.join() ?? ''}`] ??= this.t.list.flatMap(s => tierWeights(s, types ? { ...this.specs[draw], types } : this.specs[draw], before).map((w, i) => ({ s, side: sideOf(s), i, w }))).filter(x => x.w > 0)
  }
  /** The draw of an Omen of Homogenising: only the types that the modifiers on the item have. */
  private like = (draw: number, status: number[]): Draw => {
    const types = [...new Set(this.wants.flatMap((w, i) => (status[i] ? this.series(w).tags : [])))]
    return drawFor(this.t.list, this.wants, { ...this.specs[draw], types })
  }
  /** The operation that adds a known modifier. */
  private give(m: RawMod): Extract<Op, { do: 'give' }> {
    this.mods.set(m.id, m)
    const i = this.wants.findIndex(w => { const s = this.series(w); return s.group === m.group && s.side === m.type })
    return { do: 'give', want: i, good: i >= 0 && this.reaches(m, i), side: sideOf({ side: m.type }), mod: m.id }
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
      const all = w.ops.flatMap(o => (o.do === 'give' ? [o] : o.do === 'either' ? o.of : [])), useful = all.filter(g => g.want >= 0 && g.good).map(g => g.want), key = useful.length ? [all.length, ...useful].join() : ''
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
    const pure: Needs | object = this.t.later ? { zone: 0 } : {}, free = this.t.later || !this.t.influences.length, wanted = this.wants.map(this.series)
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
    // what an influenced item refuses can still be done before the influence is added
    if (free) out.push({ id: 'Fracturing Orb', family: 'Orb', label: 'Fracturing Orb', parts: [['Fracturing Orb', 1]], needs: { rarity: [2], min: 4, unfractured: true, ...pure }, ops: [{ do: 'fracture' }], kinds: ['fracture'], note: 'Blocca per sempre un mod a caso' })
    if (free && ['Helmet', 'Body Armour', 'Gloves', 'Boots'].includes(this.t.base.type)) for (const side of [0, 1] as const) {
      const set = side ? 'Lesser Eldritch Ichor' : 'Lesser Eldritch Ember', who = `${side ? 'Eater of Worlds' : 'Searing Exarch'} dominante: tocca solo i ${SIDE_NAMES[side]}`
      out.push({ id: `eldritch-ex-${side}`, family: 'Eldritch', label: `Eldritch Exalted Orb (${SIDE_NAMES[side]})`, parts: [['Eldritch Exalted Orb', 1], [set, 1]], needs: { rarity: [2], room: side, ...pure }, ops: [{ ...add, side }], kinds: ['eldritch'], note: who })
      out.push({ id: `eldritch-an-${side}`, family: 'Eldritch', label: `Eldritch Orb of Annulment (${SIDE_NAMES[side]})`, parts: [['Eldritch Orb of Annulment', 1], [set, 1]], needs: { rarity: [1, 2], ...pure }, ops: [{ do: 'remove', side }], kinds: ['eldritch'], note: who })
      out.push({ id: `eldritch-ch-${side}`, family: 'Eldritch', label: `Eldritch Chaos Orb (${SIDE_NAMES[side]})`, parts: [['Eldritch Chaos Orb', 1], [set, 1]], needs: { rarity: [2], ...pure }, ops: [{ do: 'clear', keep: (1 - side) as Side }, rare], kinds: ['eldritch'], note: `${who} e li rifà, l'altro lato resta` })
    }
    out.push(...this.influenceWays(add), ...this.veiledWays(rare), ...this.beasts(add), ...this.recombinations())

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
        // the lock is one of the modifiers that may go: when it is, nothing else is lost
        out.push({ ...base, id: `lock-${keep}-${n}-annul`, label: `${name}, poi Orb of Annulment`, parts: merge([...lock.cost!, ['Orb of Annulment', 1], ['Orb of Scouring', 1]]), ops: [{ do: 'remove', side: other, blank: 1 }], note: `Toglie solo un ${other ? 'suffisso' : 'prefisso'}. Può toccare anche al blocco stesso: allora ripeti. Alla fine il blocco si toglie al banco con un Orb of Scouring` })
        out.push({ ...base, id: `lock-${keep}-${n}-scour`, label: `${name}, poi Orb of Scouring`, parts: [...lock.cost!, ['Orb of Scouring', 1]], ops: [{ do: 'clear', keep }] })
        out.push({ ...base, id: `lock-${keep}-${n}-chaos`, label: `${name}, poi Chaos Orb`, parts: merge([...lock.cost!, ['Chaos Orb', 1]]), ops: [{ do: 'clear', keep }, rare] })
        for (const h of harvest) if (h.useful && wanted.some(s => sideOf(s) === other && s.tags.some(x => h.types.includes(x)))) out.push({ ...base, id: `lock-${keep}-${n}-${h.name}`, label: `${name}, poi Harvest ${h.name}`, parts: [...lock.cost!, h.cost], ops: [{ do: 'clear', keep }, ...h.ops] })
      }
    }
    // a cheap crafted modifier takes the last place of a side: whatever comes next can only go to the other
    for (const side of [0, 1] as const) {
      const other = (1 - side) as Side, filler = bench.filter(m => m.cost && (m.type === 'Suffix' ? 1 : 0) === other && !/changed|Can have|Cannot roll/i.test(m.text[0]) && !wanted.some(s => s.group === m.group)).map(m => ({ m, each: this.cost({ parts: m.cost! } as Way) })).filter(x => x.each !== null).sort((a, b) => a.each! - b.each!)[0]?.m
      if (filler) out.push({ id: `block-${side}`, family: 'Blocchi', label: `Riempi i ${SIDE_NAMES[other]} al banco, poi Exalted Orb`, parts: merge([...filler.cost!, ['Exalted Orb', 1], ['Orb of Scouring', 1]]), needs: { rarity: [2], count: [other, this.model.most - 1], room: side }, ops: [{ ...add, side }], kinds: ['block'], note: `Metti al banco un ${other ? 'suffisso' : 'prefisso'} qualunque (il più economico è ${filler.text.join(' / ')}): con quel lato pieno l'Exalted può dare solo un ${side ? 'suffisso' : 'prefisso'}. Poi togli il mod craftato al banco, con un Orb of Scouring` })
    }
    // with two influences to add there is nothing to work on before the two items become one
    if (this.t.later && this.t.influences.length > 1) for (const w of out) if (w.needs.zone === undefined) w.needs = { ...w.needs, zone: 1 }
    return out
  }

  /** An orb that adds an influence to a base without, or two items made apart that become one with both. */
  private influenceWays(add: Op): Way[] {
    const { t } = this, out: Way[] = [], [a, b] = t.influences, blank: Needs = { rarity: [0], ...(t.later ? { zone: 0 as const } : {}) }, zone = t.later ? 1 as const : 0 as const
    const of = (influence: string) => (this.influenced[influence] ??= buildTarget('poe1', t.data, t.base, t.ilvl, { influences: [influence] }))
    const from = (s: Series, influence: string) => s.source === 'normal' && s.tiers.some(x => { const m = t.data.mods.find(y => y.id === x.id)!; return m.weights[m.keys.indexOf(t.base.influence![influence])] > 0 })
    const done = (good: number[]) => this.model.spares.push([[this.model.code({ rarity: 2, zone, status: this.wants.map((_, i) => (good.includes(i) ? 1 : 0)), junk: [0, 0] }), 1]]) - 1
    const wanted = this.wants.map(this.series)
    if (a && !b && t.later) out.push({ id: 'influence', family: 'Influenza', label: INFLUENCES[a], parts: [[INFLUENCES[a], 1]], needs: { rarity: [2], unfractured: true, zone: 0 }, ops: [{ do: 'influence' }, { do: 'add', draw: this.spec({ influence: true }) }], kinds: ['influence'], note: 'Aggiunge un mod dell\'influenza; da lì in poi l\'item li può tirare tutti' })
    if (a && b) wanted.forEach((x, i) => wanted.forEach((y, j) => {
      if (!from(x, a) || !from(y, b)) return
      const spares = [[i, a], [j, b]].map(([w, influence]) => this.spare(`Item con ${wanted[w as number].tiers[0].text.join(' / ')}`, of(influence as string), [this.wants[w as number]]))
      out.push({ id: `awakener-${i}-${j}`, family: 'Influenza', label: "Awakener's Orb", parts: [["Awakener's Orb", 1]], apart: spares, needs: blank, ops: [{ do: 'become', item: done([i, j]), odds: 1 }, { do: 'fill', draw: this.spec({}), totals: RARE }], kinds: ['awakener'], note: 'Unisce due item, ognuno con un solo mod della sua influenza: quei due restano, il resto si rifà' })
    }))
    if (!(b && t.later)) wanted.forEach((e, i) => {
      if (e.source !== 'elevated') return
      const influence = t.influences.find(x => t.data.mods.find(m => m.id === e.from)!.keys.includes(t.base.influence![x])), own = influence ? of(influence) : null, low = own?.list.find(s => s.tiers.some(x => x.id === e.from))
      if (!influence || !own || !low) return
      // any other modifier of the influence on the other side will do: they count as one
      const others = own.list.filter(s => s.side !== e.side && from(s, influence))
      if (!others.length) return
      const any: Series = { key: 'any', side: others[0].side, group: 'any', tags: [], source: 'normal', tiers: others.flatMap(s => s.tiers), above: [] }
      const spare = this.spare(`Item magico con ${low.tiers[0].text.join(' / ')} e un altro mod dell'influenza`, { ...own, list: [...own.list.filter(s => !others.includes(s)), any] }, [{ key: low.key, tier: 1 }, { key: 'any', tier: any.tiers.length }])
      out.push({ id: `dominance-${i}`, family: 'Influenza', label: 'Regal Orb, poi Orb of Dominance', parts: [['Regal Orb', 1], ['Orb of Dominance', 1]], apart: [spare], needs: blank, ops: [{ do: 'become', item: done([i]), odds: 0.5 }, add], kinds: ['dominance'], note: 'Toglie un mod dell\'influenza a caso ed eleva l\'altro: una volta su due va male e si ricomincia' })
    })
    return out
  }
  private influenced: Record<string, Target> = {}
  private spares = new Map<string, Spare>()
  private spare(name: string, t: Target, wants: Want[]) {
    let s = this.spares.get(name)
    if (!s) this.spares.set(name, s = new Spare(name, new Workshop(t, wants, this.price, this.basePrice, true)))
    return s
  }

  /** Veiled orbs, for a goal that has an unveiled modifier. */
  private veiledWays(rare: Op): Way[] {
    if (!this.t.list.some(s => s.source === 'veiled')) return []
    const draw = this.spec({ veiled: true }), unveil: Op = { do: 'reveal', first: draw, rest: draw }, extra = !this.wants.some(w => this.series(w).source === 'veiled')
    const base = { family: 'Veiled', kinds: ['veiled'], extra }
    return [
      { ...base, id: 'Veiled Exalted Orb', label: 'Veiled Exalted Orb, poi svela', parts: [['Veiled Exalted Orb', 1]], needs: { rarity: [2], marked: false }, ops: [{ do: 'remove' }, unveil], note: 'Toglie un mod a caso e ne aggiunge uno velato: scegli fra tre' },
      { ...base, id: 'Veiled Chaos Orb', label: 'Veiled Chaos Orb, poi svela', parts: [['Veiled Chaos Orb', 1]], needs: { rarity: [2] }, ops: [{ do: 'clear' }, unveil, rare], note: 'Rifà tutto, con un mod velato: scegli fra tre' },
    ]
  }

  private beasts(add: Op): Way[] {
    const pure = this.t.later ? { zone: 0 as const } : {}, up: Op = { do: 'rarity', to: 2 }, base = { family: 'Bestie', kinds: ['beast'] }
    const swap = (beast: string, side: Side): Way => ({ ...base, id: beast, label: `${beast}: aggiunge un ${side ? 'suffisso' : 'prefisso'}, toglie un ${side ? 'prefisso' : 'suffisso'}`, parts: [[beast, 1]], needs: { rarity: [2], room: side }, ops: [{ do: 'remove', side: (1 - side) as Side }, { ...add, side } as Op] })
    const out: Way[] = [swap('Farric Wolf Alpha', 0), swap('Farric Lynx Alpha', 1)]
    for (const orbs of [['Regal Orb'], ['Regal Orb', 'Exalted Orb']]) out.push({ ...base, id: `imprint-${orbs.length}`, label: `Imprint con Craicic Croaker, poi ${orbs.join(' e ')}`, parts: [['Craicic Croaker', 1], ...orbs.map((o): [string, number] => [o, 1])], needs: { rarity: [1], min: 1 }, ops: [up, ...orbs.map(() => add), { do: 'undo' }], note: 'Se non esce niente di buono, l\'imprint riporta l\'item com\'era' })
    if (this.t.later || !this.t.influences.length) out.push({ ...base, id: 'Fenumal Plagued Arachnid', label: 'Fenumal Plagued Arachnid: divide l\'item in due', parts: [['Fenumal Plagued Arachnid', 1]], needs: { rarity: [1, 2], min: 2, unfractured: true, ...pure }, ops: [{ do: 'half' }], note: 'Metà dei mod da una parte e metà dall\'altra: tieni quella migliore' })
    return out
  }

  /** The item in hand together with a magic one that brings what is missing: one modifier, or a prefix and a suffix. */
  private recombinations(): Way[] {
    const { t } = this, bare: Target = t.later ? { ...t, later: false, influences: [], list: t.list.map(s => ({ ...s, tiers: s.tiers.map(x => ({ ...x, weight: x.before ?? x.weight })) })) } : t
    const can = this.wants.flatMap((w, i) => { const s = bare.list.find(x => x.key === w.key)!; return s.source === 'normal' && sum(s.tiers.slice(0, w.tier).map(x => x.weight)) > 0 ? [i] : [] })
    const sets = [...can.map(i => [i]), ...can.flatMap(i => can.filter(j => j > i && this.model.sides[i] !== this.model.sides[j]).map(j => [i, j]))]
    return sets.flatMap((set): Way[] => {
      if (set.length === this.wants.length) return []
      const text = set.map(i => this.series(this.wants[i]).tiers[0].text.join(' / ')).join(' e '), spare = this.spare(`Item magico con ${text}`, bare, set.map(i => this.wants[i]))
      const shapes = spare.shapes.map(({ junk, p }): [number, number] => [this.model.code({ rarity: 1, status: this.wants.map((_, i) => (set.includes(i) ? 1 : 0)), junk }), p])
      if (!shapes.length) return []
      return [{ id: `recombine-${set.join('-')}`, family: 'Recombinator', label: `Recombinator, con un item che ha ${text}`, parts: [[RECOMBINE, 1]], apart: [spare], needs: { rarity: [1, 2], min: 1, unfractured: true, marked: false, lacks: set, ...(t.later ? { zone: 0 } : {}) }, ops: [{ do: 'merge', with: this.model.spares.push(shapes) - 1 }], kinds: ['recomb'], note: 'Modalità Unpredictable: per ogni lato il gioco decide quanti mod restano, poi quali' }]
    })
  }

  /** What makes a magic item with some modifiers, and nothing more. */
  private small(): Way[] {
    const plain = this.spec({}), magic: Op = { do: 'fill', draw: plain, totals: MAGIC }, way = (name: string, rarity: Needs['rarity'], ops: Op[]): Way => ({ id: name, family: 'Orb', label: name, parts: [[name, 1]], needs: { rarity }, ops, kinds: [] })
    this.model.open = true
    return [way('Orb of Transmutation', [0], [{ do: 'rarity', to: 1 }, magic]), way('Orb of Alteration', [1], [{ do: 'clear' }, magic]), way('Orb of Augmentation', [1], [{ do: 'add', draw: plain }]),
      { id: 'take', family: '', label: 'Pronto', parts: [], needs: { rarity: [1] }, ops: [{ do: 'take' }], kinds: [] }]
  }

  private fossilWays(): Way[] {
    const usable = this.t.fossils, make = (set: Fossil[], extra: boolean): Way => ({
      id: `fossil-${set.map(f => f.name).join('+')}`, family: 'Fossili', label: set.map(f => f.name).join(' + '), parts: [...set.map((f): [string, number] => [f.name, 1]), [RESONATORS[set.length - 1], 1]],
      needs: { rarity: [2] }, ops: [{ do: 'clear' }, { do: 'fill', draw: this.spec({ fossils: set }), totals: RARE }], kinds: ['fossil'], extra, note: 'Rifà tutto, con i pesi dei fossili' })
    if (!usable.length) return []
    // how often each wanted modifier, and all of them together, come out of one use
    const blank = this.model.code({ rarity: 2, status: this.wants.map(() => 0), junk: [0, 0] })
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
    // every modifier of a jewel has level 1: there the better orbs do nothing more
    const jewel = this.t.base.type === 'Jewel', levels = (list: [string, number][]) => list.filter(([, min]) => min <= ilvl && !(jewel && min)).map(([size2, min]) => ({ size: size2, draw: this.spec(min ? { min } : {}), min, kinds: size2 ? ['better'] : [] }))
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
    for (const [omens, side] of jewel ? sided('Alchemy').slice(0, 1) : sided('Alchemy')) orb('Orb of Alchemy', '', omens, { rarity: [0, 1] }, [{ do: 'clear' }, up, ...four(side)], [], side === undefined ? undefined : `3 ${SIDE_NAMES[side]} e 1 dell'altro lato`)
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
    orb('Orb of Annulment', '', ['Omen of Greater Annulment'], { rarity: [1, 2], min: 2 }, [{ do: 'remove' }, { do: 'remove' }], ['annul'], 'Toglie due mod')
    orb('Fracturing Orb', '', [], { rarity: [2], loose: 4, unfractured: true }, [{ do: 'fracture' }], ['fracture'], 'Blocca per sempre un mod a caso')

    // the essence of the Breach leaves its modifier fractured
    const known = (family: string, kind: string, list: { name: string; mods: RawMod[] }[], omens: string[], side: Side | undefined, perfect: boolean) => this.cheapest(list.map(({ name: what, mods }): Way => {
      const breach = / the Breach$/.test(what), gives = mods.map(m => ({ ...this.give(m), ...(breach ? { fractured: true } : {}) })), give: Op = gives.length > 1 ? { do: 'either', of: gives } : gives[0], name = [what, ...omens].join(' + ')
      return { id: name, family, label: name, parts: [[what, 1], ...omens.map((o): [string, number] => [o, 1])], needs: { rarity: [perfect ? 2 : 1], ...(breach ? { unfractured: true } : {}) }, ops: perfect ? [{ do: 'remove', side, room: gives[0].side }, give] : [up, give], kinds: [kind, ...(omens.length ? ['omen'] : [])], note: `${perfect ? 'Toglie un mod, poi aggiunge' : 'Da magico a raro, con'} ${mods.map(m => m.text.join(' / ')).join(' oppure ')}${breach ? ', fratturato' : ''}` }
    }))
    const all = essencesOf(this.t), essence = (names: (n: string) => boolean, omens: string[], side: Side | undefined, perfect: boolean) => known('Essenze', 'essence', all.filter(e => names(e.name)), omens, side, perfect)
    // the one of the Abyss gives a mark for the bones, not a modifier
    const mark = (n: string) => / the Abyss$/.test(n), removes = (n: string) => /^Perfect|^Bloodbound|Hysteria|Delirium|Horror|Insanity| the (Breach|Sanguar)$/.test(n)
    out.push(...essence(n => !mark(n) && !removes(n), [], undefined, false))
    for (const [omens, side] of sided('Crystallisation')) out.push(...essence(removes, omens, side, true), ...known('Alloy', 'alloy', this.t.alloys.filter(a => !isEssence(a.name)).map(a => ({ name: a.name, mods: [alloyMod(this.t.data.mods, a, this.t.base)].filter(m => !!m) })).filter(a => a.mods.length), omens, side, true))
    if (jewel) out.push(...this.emotions())
    for (const [name, to] of Object.entries(FLUXES)) if (this.t.list.some(s => s.source === 'normal' && resists(s.tiers[0].text, [to]))) out.push({ id: name, family: 'Flux', label: name, parts: [[name, 1]], needs: { rarity: [1, 2], min: 1 }, ops: [{ do: 'flux', to }], kinds: ['flux'], extra: true, note: `Una resistenza ${to === 'Chaos' ? 'elementale' : 'a un altro elemento'} a caso diventa ${to} Resistance, dello stesso tier` })
    out.push(...this.forge(), ...this.bones(sided('Necromancy')), ...this.typed(big, sided('Exaltation'), up))
    return out
  }

  /** Forgemarks and Bloodmarks: the modifiers marked become others of the same side, all fractured. Nothing fractured can be marked, so it is done once. The two together leave the item stuck. */
  private forge(): Way[] {
    const { type } = this.t.base, { ilvl, list } = this.t, { most } = this.model, out: Way[] = [], need = ([0, 1] as const).map(side => this.wants.filter(w => sideOf(this.series(w)) === side).length)
    // where a side is all wanted every mark must hit: one at a time is as good as more, and much less to work out
    const worth = (n: number, side: Side) => !n || (need[side] > 0 && n <= 1 + most - need[side])
    const names = type === 'Jewel' ? ['Raw Bloodstone'] : MARKS[['Amulet', 'Ring'].includes(type) ? 2 : type === 'Belt' || ARMOUR.has(type) ? 1 : 0], few = (n: number, one: string, more: string) => (n ? [`${n} ${n > 1 ? more : one}`] : [])
    names.forEach((name, i) => {
      const min = [0, 35, 50][i]
      if (min > ilvl) return
      const draw = this.spec(min ? { min } : {})
      for (let a = 0; a <= most; a++) for (let b = 0; b <= most; b++) if (a + b) out.push({
        id: `${name} ${a}+${b}`, family: 'Forgemark', label: `${name} su ${[...few(a, 'prefisso', 'prefissi'), ...few(b, 'suffisso', 'suffissi')].join(' e ')}`, parts: [[name, a + b]], needs: { rarity: [2], unfractured: true, spare: [a, b] },
        ops: [{ do: 'reforge', draw, marks: [a, b] }], kinds: ['forge', ...(min ? ['better'] : [])], extra: !worth(a, 0) || !worth(b, 1) || a + b > 1 + 2 * most - this.wants.length, note: `Segna i mod che non vuoi, poi riforgia al Reforging Bench: diventano altri mod a caso dello stesso lato${min ? `, di livello ${min} o più` : ''}, fratturati per sempre. Si fa una volta sola`,
      })
    })
    for (const vial of Object.values(VIALS)) {
      const mine = list.filter(s => s.source === 'bloodforged' && s.by!.includes(vial))
      if (mine.length) out.push({ id: vial, family: 'Forgemark', label: `${vial} su 1 suffisso`, parts: [[vial, 1]], needs: { rarity: [2], unfractured: true, spare: [0, 1] }, ops: [{ do: 'reforge', draw: this.spec({ blood: vial }), marks: [0, 1] }], kinds: ['blood'], extra: !this.wants.some(w => mine.includes(this.series(w))), note: `Segna un suffisso che non vuoi, poi riforgia al Reforging Bench: diventa uno dei ${mine.length} mod Bloodforged, fratturato per sempre. Non insieme ai Forgemark` })
    }
    return out
  }

  /** Emotions on a jewel: a known modifier in place of one at random. It counts as crafted, and there can be only one. */
  private emotions(): Way[] {
    const all = emotionsOf(this.t.data, this.t.base).map((e): Way => {
      const gives = e.mods.map(m => ({ ...this.give(m), crafted: true }))
      return { id: e.name, family: 'Liquid Emotion', label: e.name, parts: [[e.name, 1]], needs: { rarity: [2], uncrafted: true }, ops: [{ do: 'remove', ...(gives.length > 1 ? {} : { room: gives[0].side }) }, ...(gives.length > 1 ? [{ do: 'either', of: gives } as Op] : gives)], kinds: ['emotion'], note: `Toglie un mod, poi aggiunge ${e.mods.map(m => m.text.join(' / ')).join(' oppure ')}. Il mod è Crafted: ce ne può essere uno solo` }
    })
    return this.cheapest(all)
  }

  /** Bones of the Abyss: they add a modifier to choose among three. */
  private bones(sides: [string[], Side | undefined][]): Way[] {
    const { type } = this.t.base, jewel = ['Amulet', 'Ring', 'Belt'].includes(type), armour = ARMOUR.has(type), { ilvl } = this.t
    const stone = type === 'Jewel', what = stone ? 'Cranium' : jewel ? 'Collarbone' : armour ? 'Rib' : 'Jawbone', out: Way[] = [], cost = (names: string[]): Cost => names.map(n => [n, 1])
    const wanted = this.wants.map(this.series).filter(s => s.source === 'desecrated'), lords = new Set(wanted.flatMap(s => s.by ?? [])), altered = wanted.some(s => s.otherworldly)
    const kinds = stone ? [['Preserved', 0] as [string, number]] : [['Gnawed', 0], ['Preserved', 0], ['Ancient', 40], ...(jewel ? [['Altered', 0]] : [])] as [string, number][]
    for (const [size2, min] of kinds) {
      if (size2 === 'Gnawed' && ilvl > 64) continue
      const pools = (lord?: string) => { const x = { ...(size2 === 'Altered' ? { altered: true } : {}) }; return { first: this.spec({ abyss: 'only', lord, ...x }), rest: this.spec({ abyss: 'also', ...(min ? { min } : {}), ...x }) } }
      const way = (omens: string[], side: Side | undefined, lord: string | undefined, extra: boolean) => {
        for (const again of [false, true]) {
          const names = [`${size2} ${what}`, ...omens, ...(lord ? [LORD_OMENS[lord]] : []), ...(again ? ['Omen of Abyssal Echoes'] : [])]
          out.push({ id: names.join(' + '), family: 'Abyss', label: names.join(' + '), parts: cost(names), needs: { rarity: [2], marked: false }, ops: [{ do: 'remove', side, full: true }, { do: 'reveal', ...pools(lord), side, again }], kinds: ['abyss', ...(names.length > 1 ? ['omen'] : [])], extra: extra || (size2 === 'Altered' && !altered), note: `Aggiunge un mod da scegliere fra tre${min ? `, di livello ${min} o più` : ''}; se non c'è posto ne toglie uno a caso` })
        }
      }
      for (const [omens, side] of sides) {
        way(omens, side, undefined, false)
        if (!armour && !stone) for (const lord of Object.keys(LORD_OMENS)) if (lords.has(lord) || side === undefined) way(omens, side, lord, !lords.has(lord))
      }
      if (size2 !== (altered ? 'Altered' : 'Preserved')) continue
      if (!stone) out.push({ id: 'abyss-essence', family: 'Abyss', label: `Essence of the Abyss, poi ${size2} ${what}`, parts: cost(['Essence of the Abyss', `${size2} ${what}`]), needs: { rarity: [2], marked: false }, ops: [{ do: 'remove' }, { do: 'reveal', ...pools() }], kinds: ['abyss'], note: 'L\'essenza toglie un mod a caso e mette il marchio, l\'osso lo trasforma in un mod da scegliere fra tre' })
      if (!stone) out.push({ id: 'putrefaction', family: 'Abyss', label: `${size2} ${what} + Omen of Putrefaction`, parts: cost([`${size2} ${what}`, 'Omen of Putrefaction']), needs: { rarity: [2] }, ops: [{ do: 'clear' }, { do: 'putrefy', ...pools(), totals: RARE }], kinds: ['corrupt'], note: 'Rifà tutti i mod, ognuno da scegliere fra tre, e corrompe l\'item: dopo non si cambia più' })
    }
    out.push({ id: 'light', family: 'Abyss', label: 'Orb of Annulment + Omen of Light', parts: cost(['Orb of Annulment', 'Omen of Light']), needs: { rarity: [2], marked: true }, ops: [{ do: 'remove', marked: true }], kinds: ['abyss', 'omen'], note: 'Toglie solo il mod dissacrato' })
    return out
  }

  /** Exalted Orbs that look for a type: with catalysts on jewellery, or with a type already on the item. */
  private typed(sizes: { size: string; draw: number; min: number; kinds: string[] }[], sides: [string[], Side | undefined][], up: Op): Way[] {
    const out: Way[] = [], wanted = this.wants.map(this.series), cost = (names: string[], more: Cost = []): Cost => [...names.map((n): [string, number] => [n, 1]), ...more]
    const jewel = this.t.base.type === 'Jewel'
    if (jewel || ['Amulet', 'Ring'].includes(this.t.base.type)) for (const [name, types, plain] of CATALYSTS) {
      const catalyst = jewel ? `Refined ${plain}` : plain
      const helped = wanted.flatMap((s, i) => (s.source === 'normal' && s.tags.some(x => types.includes(x)) ? [i] : [])), on = (side?: Side) => helped.filter(i => side === undefined || sideOf(wanted[i]) === side)
      for (const l of sizes) for (const [omens, side] of sides) {
        const names = [`${l.size}Exalted Orb`, ...omens, 'Omen of Catalysing Exaltation']
        if (side === undefined || on(side).length) out.push({ id: [...names, name].join(' + '), family: 'Catalizzatori', label: `${names.join(' + ')} con 20% di qualità ${name}`, parts: cost(names, [[catalyst, CATALYST_USES]]), needs: { rarity: [2], ...(helped.length ? { misses: on(side) } : {}) }, ops: [{ do: 'add', draw: this.spec({ boost: types, ...(l.min ? { min: l.min } : {}) }), side }], kinds: ['catalyst', 'omen', ...l.kinds], extra: !helped.length, note: `${CATALYST_USES} ${catalyst} portano la qualità al 20%, l'orb la consuma: i mod di tipo ${name} pesano ${CATALYSED} volte tanto` })
      }
    }
    this.model.like = this.like
    const missing = (side?: Side) => wanted.flatMap((s, i) => (s.source === 'normal' && (side === undefined || sideOf(s) === side) ? [i] : []))
    for (const l of sizes) {
      for (const [omens, side] of sides) { const names = [`${l.size}Exalted Orb`, ...omens, 'Omen of Homogenising Exaltation']; out.push({ id: names.join(' + '), family: 'Orb', label: names.join(' + '), parts: cost(names), needs: { rarity: [2], clean: true, misses: missing(side) }, ops: [{ do: 'add', draw: l.draw, side, like: true }], kinds: ['homogen', 'omen', ...l.kinds], note: 'Aggiunge un mod dello stesso tipo di uno che c\'è già' }) }
      const names = [`${l.size}Regal Orb`, 'Omen of Homogenising Coronation']
      out.push({ id: names.join(' + '), family: 'Orb', label: names.join(' + '), parts: cost(names), needs: { rarity: [1], clean: true }, ops: [up, { do: 'add', draw: l.draw, like: true }], kinds: ['homogen', 'omen', ...l.kinds], note: 'Aggiunge un mod dello stesso tipo di uno che c\'è già' })
    }
    return out
  }
}
export const merge = (cost: Cost): Cost => [...cost.reduce((m, [n, q]) => m.set(n, (m.get(n) ?? 0) + q), new Map<string, number>())]
