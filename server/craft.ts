import type { CraftBase, CraftPart, CraftPool, CraftSeries, CraftTier, Game, Want } from '../shared/types.ts'
import { alloyMod, alloys, benchCost, benchCosts, craftData, fossils, isEssence, poe2Weights, weightKey, type Alloy, type BenchCosts, type Cost, type CraftData, type Fossil, type RawBase, type RawMod, type Weights } from './craftdata.ts'
import { junkLeft, type Draw, type Levels, type Side } from './craftmath.ts'
import { BadRequest, asGame } from './errors.ts'
import { gameData } from './gamedata.ts'

const GEAR = new Set(['Amulet', 'Ring', 'Belt', 'Quiver', 'Helmet', 'Body Armour', 'Gloves', 'Boots', 'Shield', 'Tower Shield', 'Crest Shield', 'Targe', 'Buckler', 'Focus', 'Bow', 'Crossbow', 'Claw', 'Dagger', 'Wand', 'Sceptre', 'Staff', 'Quarterstaff', 'Spear', 'Flail', 'Talisman', 'Trap',
  'One Handed Axe', 'Two Handed Axe', 'One Handed Mace', 'Two Handed Mace', 'One Handed Sword', 'Two Handed Sword', 'One Hand Axe', 'Two Hand Axe', 'One Hand Mace', 'Two Hand Mace', 'One Hand Sword', 'Two Hand Sword', 'Jewel'])
/** The files of PoE 2 have claws, the game does not: no skill uses them and nobody finds one. */
const craftable = (g: Game, type: string) => GEAR.has(type) && type !== (g === 'poe2' ? 'Claw' : 'Jewel')

export async function craftBases(g: Game): Promise<CraftBase[]> {
  return (await craftData(g)).bases.filter(b => craftable(g, b.type)).map(b => ({ name: b.name, type: b.type, subType: b.subType, level: b.level, implicit: Array.isArray(b.implicit) ? b.implicit : [], quality: !!b.quality }))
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

/** `before`: its weight on the same base without the influence that is going to be added. */
export interface Tier extends CraftTier { id: string; before?: number }
export interface Series {
  key: string; side: 'Prefix' | 'Suffix'; group: string; tags: string[]; source: CraftSeries['source']; tiers: Tier[]; above: Tier[]
  by?: string[]
  /** only the Altered Collarbone offers it */
  otherworldly?: boolean
  /** of an elevated modifier: the one that a Orb of Dominance turns into it */
  from?: string
}
export const keyOf = (m: RawMod) => `${m.type}|${m.group}|${m.stats}`
export const sideOf = (s: { side: 'Prefix' | 'Suffix' }): Side => (s.side === 'Prefix' ? 0 : 1)

/** Modifiers as series of tiers, best first. Those above the item level are kept apart. */
export function series(mods: RawMod[], tags: Set<string>, ilvl: number, source: Series['source'] = 'normal', before?: Set<string>): Series[] {
  const out = new Map<string, Series>()
  for (const m of mods) {
    const weight = spawnWeight(m, tags)
    if (weight <= 0) continue
    const key = keyOf(m) + (source === 'normal' || source === 'essence' ? '' : `|${source}`)
    if (!out.has(key)) out.set(key, { key, side: m.type, group: m.group, tags: m.tags ?? [], source, tiers: [], above: [] })
    const s = out.get(key)!, tier: Tier = { id: m.id, level: m.level, affix: m.affix, text: m.text, weight }
    if (before) tier.before = spawnWeight(m, before)
    ;(m.level <= ilvl ? s.tiers : s.above).push(tier)
  }
  for (const s of out.values()) { s.tiers.sort((a, b) => b.level - a.level); s.above.sort((a, b) => b.level - a.level) }
  return [...out.values()].filter(s => s.tiers.length)
}

/**
 * What the notes of a patch say about how often a modifier appears, until the estimates take it in: each line counts only while
 * the estimate is still the one from before. Cast speed on rings and amulets, 25% more often, has no estimate to correct.
 */
const TUNED: { patch: string; types: string[]; text: RegExp; was: number; now: number }[] = [
  { patch: '1.0.1', types: ['Ring', 'Amulet'], text: /Life Regeneration per second$/, was: 1000, now: 800 },
  { patch: '1.0.1', types: ['Ring'], text: /increased (Fire|Cold|Lightning|Chaos) Damage$/, was: 500, now: 750 },
]
/** Puts published estimates in place of the plain yes or no of PoE 2 data. Returns the patch whose changes had to be added. */
export function weigh(list: Series[], weights: Weights, type = ''): string | undefined {
  const tuned = TUNED.filter(t => t.types.includes(type))
  let patch: string | undefined
  const known = Object.values(weights).sort((a, b) => a - b), typical = known[known.length >> 1]
  for (const s of list) for (const x of [...s.tiers, ...s.above]) {
    const w = weights[weightKey(s.side, x.affix, x.level)]
    x.weight = w ?? typical
    if (w === undefined) x.guess = true
    const t = tuned.find(t => t.was === w && x.text.length === 1 && t.text.test(x.text[0]))
    if (t) { x.weight = t.now; patch = t.patch }
  }
  return patch
}

/** The six influences, with the orb that adds each one. */
export const INFLUENCES: Record<string, string> = { shaper: "Shaper's Exalted Orb", elder: "Elder's Exalted Orb", crusader: "Crusader's Exalted Orb", basilisk: "Hunter's Exalted Orb", eyrie: "Redeemer's Exalted Orb", adjudicator: "Warlord's Exalted Orb" }
const LORDS = ['amanamu', 'kurgal', 'ulaman']
export interface Target {
  g: Game; base: RawBase; tags: Set<string>; ilvl: number; list: Series[]; data: CraftData; fossils: Fossil[]; alloys: Alloy[]; costs: BenchCosts; weights: CraftPool['weights']
  /** at most two; `later`: the base does not have them yet */
  influences: string[]; later: boolean
}
/** Essences call some classes by the internal name of the game. */
const ESSENCE_CLASS: Record<string, string> = { Quarterstaff: 'Warstaff', 'Tower Shield': 'TowerShield', 'Crest Shield': 'CrestShield', Trap: 'TrapTool' }
/** The Bloodvials, by the name the game data give to their modifiers. */
export const VIALS: Record<string, string> = { conquerors_karui_mod: 'Bloodvial of Komaki', conquerors_ezomyte_mod: 'Bloodvial of Eldra', conquerors_maraketh_mod: 'Bloodvial of Rithva', conquerors_vampire_mod: 'Bloodvial of Sevira' }
export const emotionsOf = (data: CraftData, base: RawBase) => (data.emotions ?? []).flatMap(e => {
  const x = e.mods[base.name] ?? {}, mods = [x.Prefix, x.Suffix].flatMap(id => data.mods.filter(m => m.source === 'Jewel' && m.id === id))
  // one more prefix or suffix than the others would need arithmetic of its own
  return mods.length && !/Contempt$/.test(e.name) ? [{ name: e.name, mods }] : []
})
export const essenceMod = (data: CraftData, e: CraftData['essences'][number], type: string) => { const id = e.mods[ESSENCE_CLASS[type] ?? type] ?? e.mods[type]; return data.mods.find(m => m.source === 'Item' && m.id === id) }

/** What the game shows of the essences that give one of several modifiers, and which ones those are. */
const SHOWN: Record<string, RegExp> = {
  EssenceDisplayAttributes1: /^\+\(9-12\) to (Strength|Dexterity|Intelligence)$/, EssenceDisplayAttributes2: /^\+\(17-20\) to (Strength|Dexterity|Intelligence)$/, EssenceDisplayAttributes3: /^\+\(25-27\) to (Strength|Dexterity|Intelligence)$/,
  EssenceDisplayAttributes5: /^\(7-10\)% increased (Strength|Dexterity|Intelligence)$/,
  EssenceDisplayDefences1: /^\(27-42\)% increased (Armour|Evasion|Energy Shield)/, EssenceDisplayDefences2: /^\(56-67\)% increased (Armour|Evasion|Energy Shield)/, EssenceDisplayDefences3: /^\(68-79\)% increased (Armour|Evasion|Energy Shield)/,
}
/** Every essence with what it adds to the base, one of these at random when they are more. Those that Path of Building does not have yet are read from the web. */
export const essencesOf = (t: Pick<Target, 'data' | 'base' | 'alloys' | 'tags'>): { name: string; mods: RawMod[] }[] => {
  const several = (e: CraftData['essences'][number]) => {
    const id = e.mods[ESSENCE_CLASS[t.base.type] ?? t.base.type] ?? '', shape = SHOWN[id], own = id.endsWith('5')
    return shape ? t.data.mods.filter(m => m.source === 'Item' && m.text.length === 1 && shape.test(m.text[0]) && (own ? m.id.startsWith('Essence') : spawnWeight(m, t.tags) > 0)) : []
  }
  const known = t.data.essences.map(e => { const one = essenceMod(t.data, e, t.base.type); return { name: e.name, mods: one ? [one] : several(e) } }), names = new Set(known.map(e => e.name))
  return [...known, ...t.alloys.filter(a => isEssence(a.name) && !names.has(a.name)).map(a => ({ name: a.name, mods: [alloyMod(t.data.mods, a, t.base)].filter(m => !!m) }))].filter(e => e.mods.length)
}

export interface TargetOptions { influences?: string[]; later?: boolean; fossils?: Fossil[]; alloys?: Alloy[]; costs?: BenchCosts; estimate?: { url: string; weights: Weights } | null }
export function buildTarget(g: Game, data: CraftData, base: RawBase, ilvl: number, o: TargetOptions = {}): Target {
  // some PoE 2 bases carry the tags of the Genesis Tree, whose modifiers no orb can roll
  const own = base.tags.filter(t => !t.startsWith('genesis_tree')), tags = new Set(own)
  const influences = [...new Set(o.influences)].filter(x => INFLUENCES[x] && base.influence?.[x]).slice(0, 2), later = !!o.later && influences.length > 0
  for (const x of influences) tags.add(base.influence![x])
  const jewel = base.type === 'Jewel', rolled = (m: RawMod) => m.source === (jewel ? 'Jewel' : 'Item') && m.affix !== 'Subterranean' && m.affix !== 'of the Underground'
  const list = series(data.mods.filter(rolled), tags, ilvl, 'normal', later ? new Set(own) : undefined)
  const have = new Set(list.map(s => s.key)), usable = (o.fossils ?? []).filter(f => !f.forbidden_tags.some(x => tags.has(x)) && (!f.allowed_tags.length || f.allowed_tags.some(x => tags.has(x))))
  // modifiers that only an essence, a fossil, an alloy or the unveiling can give
  const added = new Map<string, string[]>()
  for (const f of usable) for (const id of f.added_mods) added.set(id, [...added.get(id) ?? [], f.name])
  for (const s of series(data.mods.filter(m => added.has(m.id)), tags, ilvl, 'fossil')) list.push({ ...s, by: [...new Set(s.tiers.flatMap(x => added.get(x.id)!))] })
  const given = (source: 'essence' | 'alloy' | 'emotion', all: { name: string; mod?: RawMod }[]) => {
    const mods = [...new Set(all.map(x => x.mod))].filter((m): m is RawMod => !!m && !have.has(keyOf(m)))
    const any = series(mods.map(m => ({ ...m, level: 1, keys: ['*'], weights: [1], mulKeys: [], muls: [] })), new Set(['*']), ilvl, source)
    list.push(...any.map(s => ({ ...s, tiers: s.tiers.map(x => ({ ...x, weight: 0 })), by: [...new Set(all.filter(x => s.tiers.some(t => t.id === x.mod?.id)).map(x => x.name))] })))
  }
  given('essence', essencesOf({ data, base, tags, alloys: o.alloys ?? [] }).flatMap(e => e.mods.map(mod => ({ name: e.name, mod }))))
  if (g === 'poe1') {
    list.push(...series(data.mods.filter(m => m.source === 'Veiled'), tags, ilvl, 'veiled'))
    list.push(...elevated(data.mods, influences.map(x => base.influence![x]), ilvl))
  } else {
    given('emotion', emotionsOf(data, base).flatMap(e => e.mods.map(mod => ({ name: e.name, mod }))))
    const vials = (id: string) => (data.mods.find(m => m.id === id)?.tags ?? []).flatMap(t => VIALS[t] ?? [])
    list.push(...series(data.mods.filter(m => m.source === 'Bloodmarked'), tags, ilvl, 'bloodforged').map(s => ({ ...s, by: vials(s.tiers[0].id) })))
    given('alloy', (o.alloys ?? []).filter(a => !isEssence(a.name)).map(a => ({ name: a.name, mod: alloyMod(data.mods, a, base) })))
    const abyss = data.mods.filter(m => m.source === 'Desecrated'), wider = new Set([...tags, 'breach_desecration']), lord = (list: Series[]) => list.map(s => {
      const m = abyss.find(x => x.id === (s.tiers[0] ?? s.above[0]).id)!, by = LORDS.filter(l => m.keys.includes(`${l}_mod`))
      return by.length ? { ...s, by } : s
    })
    list.push(...lord(series(abyss, tags, ilvl, 'desecrated')))
    if (['Amulet', 'Ring', 'Belt'].includes(base.type)) list.push(...series(abyss.filter(m => !spawnWeight(m, tags)), wider, ilvl, 'desecrated').map(s => ({ ...s, otherworldly: true })))
  }
  const known = o.estimate && Object.keys(o.estimate.weights).length > 0, tuned = known ? weigh(list.filter(s => s.source === 'normal' || s.source === 'desecrated'), o.estimate!.weights, base.type) : undefined
  if (g === 'poe2' && own.length < base.tags.length) {
    const only = new Set(base.tags.filter(t => t.startsWith('genesis_tree')))
    list.push(...series(data.mods.filter(m => rolled(m) && !spawnWeight(m, tags)), only, ilvl, 'genesis'))
  }
  return { g, base, tags, ilvl, influences, later, list, data, fossils: usable, alloys: o.alloys ?? [], costs: o.costs ?? {}, weights: g === 'poe1' ? { kind: 'game' } : { kind: known ? 'estimate' : 'equal', ...(o.estimate ? { url: o.estimate.url } : {}), ...(tuned ? { tuned } : {}) } }
}

/** Elevated modifiers whose ordinary version can roll on the base: the two share their internal name. */
function elevated(mods: RawMod[], tags: string[], ilvl: number): Series[] {
  const stem = (id: string) => id.replace(/_+$/, '').replace(/Maven$/, '').replace(/\d+$/, '').replace(/_+$/, ''), out: Series[] = []
  for (const tag of tags) {
    const mine = mods.filter(m => m.source === 'Item' && m.keys.includes(tag))
    for (const e of mine) {
      if (!/Elevated/.test(e.affix)) continue
      const from = mine.filter(m => m.type === e.type && m.weights[m.keys.indexOf(tag)] > 0 && stem(m.id) === stem(e.id)).sort((a, b) => b.level - a.level)[0]
      if (!from || out.some(s => s.from === from.id)) continue
      const tier: Tier = { id: e.id, level: from.level, affix: e.affix, text: e.text, weight: 0 }, on = from.level <= ilvl
      if (on) out.push({ key: `${keyOf(e)}|elevated`, side: e.type, group: e.group, tags: e.tags ?? [], source: 'elevated', tiers: [tier], above: [], from: from.id })
    }
  }
  return out
}

export async function target(b: any): Promise<Target> {
  const g = asGame(b.game), data = await craftData(g)
  const base = data.bases.find(x => x.name === b.base && craftable(g, x.type))
  if (!base) throw new BadRequest('Scegli una base.')
  const ilvl = Number(b.ilvl)
  if (!(ilvl >= 1 && ilvl <= 100)) throw new BadRequest('Il livello item va da 1 a 100.')
  // what comes from the web can change with a patch before Path of Building does
  const o: TargetOptions = {}, version = `${data.version}/${gameData(g)?.version ?? ''}`
  if (g === 'poe1') {
    [o.fossils, o.costs] = await Promise.all([fossils(version), benchCosts(version)])
    o.influences = (Array.isArray(b.influences) ? b.influences : []).map(String); o.later = !!b.later
  } else [o.estimate, o.alloys] = await Promise.all([poe2Weights(base, version), alloys(version)])
  return buildTarget(g, data, base, ilvl, o)
}

export type Price = (name: string) => number | null
/** What the exchange trades, by name. */
export type PriceTable = Record<string, number>
/** Prices of the exchange; `own` are the ones typed by the user for what is not traded there. */
export function priceList(g: Game, table: PriceTable, own: unknown = {}): Price {
  const mine = own && typeof own === 'object' ? own as Record<string, unknown> : {}, typed = (n: string) => { const x = Object.hasOwn(mine, n) ? mine[n] : null; return typeof x === 'number' && x >= 0 && x < 1e9 ? x : null }
  const base = g === 'poe1' ? 'Chaos Orb' : 'Exalted Orb'
  return name => (name === base ? 1 : table[name] ?? typed(name))
}
export const priced = (cost: Cost, price: Price): CraftPart[] => cost.map(([name, qty]) => ({ name, qty, price: price(name) }))
export const benchOf = (t: Target) => t.data.bench.filter(m => m.types.includes(t.base.type))

export async function craftPool(b: any, table: PriceTable): Promise<CraftPool> {
  const t = await target(b), price = priceList(t.g, table)
  const bench = benchOf(t).map(m => { const cost = benchCost(t.costs, m, t.base.type); return { side: m.type as 'Prefix' | 'Suffix', group: m.group, text: m.text.join(' / '), cost: cost && priced(cost, price) } })
  return {
    list: t.list.map(({ otherworldly, from: _, ...s }) => {
      const line = bench.filter(m => m.side === s.side && m.group === s.group).at(-1)
      return { ...s, ...(otherworldly ? { by: ['Altered Collarbone'] } : {}), tiers: s.tiers.map(({ id: _, before: __, ...x }) => x), above: s.above.map(({ id: _, before: __, ...x }) => x), bench: line ? { text: line.text, cost: line.cost } : null }
    }),
    bench: bench.map(({ group: _, ...m }) => m),
    essences: essencesOf(t).map(({ name, mods }) => ({ name, side: mods[0].type, text: mods.map(m => m.text.join(' / ')).join(' oppure '), price: price(name) })).sort((a, b2) => a.side.localeCompare(b2.side) || a.name.localeCompare(b2.name)),
    weights: t.weights, most: t.base.type === 'Jewel' ? 2 : 3,
  }
}

// ---------------------------------------------------------------- weights of one draw

/** How an orb bends the weights. */
export interface Spec {
  /** only modifiers of this level or more */
  min?: number
  /** only modifiers of these types */
  types?: string[]
  /** modifiers of these types are more likely, thanks to the quality of catalysts */
  boost?: string[]
  fossils?: Fossil[]
  /** the options of the unveiling */
  veiled?: boolean
  /** what the Well of Souls offers: modifiers of the Abyss, alone or together with the ordinary ones */
  abyss?: 'only' | 'also'
  lord?: string; altered?: boolean
  /** only what the influence adds */
  influence?: boolean
  /** what a Bloodmark can become: the name of the vial */
  blood?: string
}
/** Catalysing Exaltation with 20% of quality: 1 + 0.2 for each point, the estimate of Craft of Exile. */
export const CATALYSED = 5

/** Tiers an orb with a minimum level can add. A type whose tiers are all below still shows up, with its best one. */
export const fromLevel = <T extends { level: number }>(tiers: T[], min: number) => { const ok = tiers.filter(x => x.level >= min); return ok.length ? ok : tiers.slice(0, 1) }

export function tierWeights(s: Series, spec: Spec, before = false): number[] {
  const none = () => s.tiers.map(() => 0), has = (types: string[]) => types.some(x => s.tags.includes(x))
  if (spec.veiled) return s.source === 'veiled' ? s.tiers.map(x => x.weight) : none()
  if (spec.blood || s.source === 'bloodforged') return s.source === 'bloodforged' && s.by!.includes(spec.blood ?? '') ? s.tiers.map(x => x.weight) : none()
  if (s.source === 'desecrated') return !spec.abyss || (spec.lord && !s.by?.includes(spec.lord)) || (s.otherworldly && !spec.altered) ? none() : s.tiers.map(x => x.weight)
  if (spec.abyss === 'only' || !(s.source === 'normal' || (s.source === 'fossil' && spec.fossils?.some(f => s.by!.includes(f.name)))) || (spec.types && !has(spec.types))) return none()
  const scale = (spec.fossils ?? []).reduce((k, f) => [...f.positive_mod_weights, ...f.negative_mod_weights].reduce((n, w) => (s.tags.includes(w.tag) ? n * w.weight / 100 : n), k), 1) * (spec.boost && has(spec.boost) ? CATALYSED : 1)
  const open = spec.min ? new Set(fromLevel(s.tiers, spec.min)) : null
  return s.tiers.map(x => (open && !open.has(x) ? 0 : (before ? x.before ?? x.weight : spec.influence && x.before ? 0 : x.weight) * scale))
}
export const sum = (list: number[]) => list.reduce((n, x) => n + x, 0)

export function drawFor(list: Series[], wants: Want[], spec: Spec, before = false): Draw {
  const found = wants.map(w => list.find(s => s.key === w.key)!)
  const good = wants.map(() => 0), bad = wants.map(() => 0), others = [new Map<string, number>(), new Map<string, number>()]
  for (const s of list) {
    const w = tierWeights(s, spec, before), all = sum(w)
    if (!all) continue
    const i = found.findIndex(f => f === s || (f.group === s.group && f.side === s.side))
    if (i < 0) others[sideOf(s)].set(s.group, (others[sideOf(s)].get(s.group) ?? 0) + all)
    else if (found[i] === s) { const g = sum(w.slice(0, wants[i].tier)); good[i] += g; bad[i] += all - g } else bad[i] += all
  }
  return { good, bad, junk: [junkLeft([...others[0].values()]), junkLeft([...others[1].values()])], ...(spec.influence || spec.veiled || spec.blood || spec.abyss === 'only' ? { apart: true } : {}) }
}

export function levelsFor(list: Series[], wants: Want[], spec: Spec): Levels {
  // what no orb rolls keeps the level it has: it still counts when the lowest one goes
  const pmf = (parts: [number, number][]) => { const a = new Float64Array(101); let all = 0; for (const [l, w] of parts) { a[Math.min(100, l)] += w; all += w } if (!all) a[1] = all = 1; return a.map(x => x / all) }
  const of = (s: Series, from: number, to?: number): [number, number][] => { const now = tierWeights(s, spec), w = sum(now) ? now : s.tiers.map(() => 1); return s.tiers.map((x, i): [number, number] => [x.level, w[i]]).slice(from, to) }
  const found = wants.map(w => list.find(s => s.key === w.key)!), free = list.filter(s => !found.some(f => f.group === s.group))
  return { good: found.map((s, i) => pmf(of(s, 0, wants[i].tier))), bad: found.map((s, i) => pmf(of(s, wants[i].tier))), junk: [pmf(free.filter(s => !sideOf(s) && s.source === 'normal').flatMap(s => of(s, 0))), pmf(free.filter(s => sideOf(s) && s.source === 'normal').flatMap(s => of(s, 0)))] }
}
