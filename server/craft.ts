import fs from 'node:fs'
import path from 'node:path'
import type { CraftBase, CraftMethod, CraftPlan, CraftSeries, Game, OrbOdds, Want } from '../shared/types.ts'
import { pricesByName } from './builds.ts'
import { DATA, USER_AGENT } from './config.ts'
import { ask, engineInfo } from './engine.ts'
import { BadRequest, asGame } from './farming.ts'

interface RawMod { id: string; source: string; type: 'Prefix' | 'Suffix'; affix: string; text: string[]; level: number; group: string; stats: string; keys: string[]; weights: number[]; mulKeys?: string[]; muls?: number[]; tags?: string[] }
interface RawBase { name: string; type: string; subType?: string; level: number; tags: string[]; influence?: Record<string, string>; implicit?: string[] | Record<string, never>; quality?: boolean }
export interface CraftData { version: string; bases: RawBase[]; mods: RawMod[]; essences: { name: string; mods: Record<string, string> }[]; bench: { type: string; text: string[]; group: string; types: string[] }[] }
export interface Fossil { name: string; added_mods: string[]; allowed_tags: string[]; forbidden_tags: string[]; negative_mod_weights: { tag: string; weight: number }[]; positive_mod_weights: { tag: string; weight: number }[] }

/** Raise when engine.lua changes what craftdata returns. */
const FORMAT = 5
const cache: Partial<Record<Game, CraftData>> = {}
async function craftData(g: Game): Promise<CraftData> {
  const info = engineInfo(g), version = `${info?.commit}/${FORMAT}`
  if (!info) throw new BadRequest('Il motore di Path of Building non è installato. Installalo dalla pagina Lega.')
  if (cache[g]?.version === version) return cache[g]
  const file = path.join(DATA, `craft-${g}.json`)
  if (fs.existsSync(file)) {
    const d = JSON.parse(fs.readFileSync(file, 'utf8')) as CraftData
    if (d.version === version) return cache[g] = d
  }
  const d: CraftData = { ...await ask(g, { cmd: 'craftdata' }), version }
  fs.writeFileSync(file, JSON.stringify(d))
  return cache[g] = d
}

let fossilList: Fossil[] | null = null
async function fossils(version: string): Promise<Fossil[]> {
  if (fossilList) return fossilList
  const file = path.join(DATA, 'fossils.json')
  const saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) as { version: string; list: Fossil[] } : null
  if (saved?.version === version) return fossilList = saved.list
  try {
    const res = await fetch('https://repoe-fork.github.io/fossils.min.json', { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(20_000) })
    const list = (Object.values(await res.json()) as Fossil[]).filter(f => f.name)
    fs.writeFileSync(file, JSON.stringify({ version, list }))
    return fossilList = list
  } catch { return saved?.list ?? [] }
}

const GEAR = new Set(['Amulet', 'Ring', 'Belt', 'Quiver', 'Helmet', 'Body Armour', 'Gloves', 'Boots', 'Shield', 'Focus', 'Bow', 'Crossbow', 'Claw', 'Dagger', 'Wand', 'Sceptre', 'Staff', 'Spear', 'Flail', 'Talisman', 'Trap',
  'One Handed Axe', 'Two Handed Axe', 'One Handed Mace', 'Two Handed Mace', 'One Handed Sword', 'Two Handed Sword', 'One Hand Axe', 'Two Hand Axe', 'One Hand Mace', 'Two Hand Mace', 'One Hand Sword', 'Two Hand Sword'])

export async function craftBases(g: Game): Promise<CraftBase[]> {
  return (await craftData(g)).bases.filter(b => GEAR.has(b.type)).map(b => ({ name: b.name, type: b.type, subType: b.subType, level: b.level, implicit: Array.isArray(b.implicit) ? b.implicit : [], quality: !!b.quality }))
    .sort((a, b) => a.type.localeCompare(b.type) || b.level - a.level || a.name.localeCompare(b.name))
}

/** The first matching tag decides the weight, as in the game data. */
export function spawnWeight(m: Pick<RawMod, 'keys' | 'weights' | 'mulKeys' | 'muls'>, tags: Set<string>) {
  const i = m.keys.findIndex(k => tags.has(k))
  let w = i < 0 ? 0 : m.weights[i]
  const j = m.mulKeys?.findIndex(k => tags.has(k)) ?? -1
  if (j >= 0) w = w * m.muls![j] / 100
  return w
}

export interface Tier { id: string; level: number; affix: string; text: string[]; weight: number }
export interface Series { key: string; side: 'Prefix' | 'Suffix'; group: string; tags: string[]; tiers: Tier[] }

/** Every modifier that can appear on the base, as series of tiers, best first. */
export function series(mods: RawMod[], tags: Set<string>, ilvl: number, only?: Set<string>): Series[] {
  const out = new Map<string, Series>()
  for (const m of mods) {
    if (only ? !only.has(m.id) : m.source !== 'Item' || m.affix === 'Subterranean' || m.affix === 'of the Underground') continue
    const weight = m.level <= ilvl ? spawnWeight(m, tags) : 0
    if (weight <= 0) continue
    const key = `${m.type}|${m.group}|${m.stats}`
    if (!out.has(key)) out.set(key, { key, side: m.type, group: m.group, tags: m.tags ?? [], tiers: [] })
    out.get(key)!.tiers.push({ id: m.id, level: m.level, affix: m.affix, text: m.text, weight })
  }
  for (const s of out.values()) s.tiers.sort((a, b) => b.level - a.level)
  return [...out.values()]
}

const INFLUENCES = ['shaper', 'elder', 'crusader', 'basilisk', 'eyrie', 'adjudicator']
interface Target { g: Game; base: RawBase; tags: Set<string>; ilvl: number; list: Series[]; data: CraftData }
async function target(b: any): Promise<Target> {
  const g = asGame(b.game), data = await craftData(g)
  const base = data.bases.find(x => x.name === b.base && GEAR.has(x.type))
  if (!base) throw new BadRequest('Scegli una base.')
  const ilvl = Number(b.ilvl)
  if (!(ilvl >= 1 && ilvl <= 100)) throw new BadRequest('Il livello item va da 1 a 100.')
  const tags = new Set(base.tags)
  if (INFLUENCES.includes(b.influence) && base.influence?.[b.influence]) tags.add(base.influence[b.influence])
  return { g, base, tags, ilvl, data, list: series(data.mods, tags, ilvl) }
}

export async function craftPool(b: any): Promise<CraftSeries[]> {
  const t = await target(b)
  const total = { Prefix: 0, Suffix: 0 }
  const sum = (s: Series) => s.tiers.reduce((n, x) => n + x.weight, 0)
  for (const s of t.list) total[s.side] += sum(s)
  return t.list.map(s => ({
    key: s.key, side: s.side, group: s.group, share: sum(s) / total[s.side],
    tiers: s.tiers.map(x => ({ level: x.level, affix: x.affix, text: x.text })),
    bench: benchLine(t, s),
  })).sort((a, b2) => a.side.localeCompare(b2.side) || b2.share - a.share)
}

function benchLine(t: Target, s: Series) {
  const best = t.data.bench.filter(m => m.type === s.side && m.group === s.group && m.types.includes(t.base.type.replace('Thrusting ', '')))
  return best.length ? best[best.length - 1].text.join(' / ') : null
}

// ---------------------------------------------------------------- odds of rolling a rare

export interface Entry { side: 0 | 1; group: string; tags: string[]; weight: number; good: number; want: number }

export function entries(list: Series[], wants: { key: string; tier: number }[], scale: (s: Series) => number = () => 1): Entry[] {
  return list.map(s => {
    const want = wants.findIndex(w => w.key === s.key), k = scale(s)
    return { side: (s.side === 'Prefix' ? 0 : 1) as 0 | 1, group: s.group, tags: s.tags, want,
      weight: k * s.tiers.reduce((n, x) => n + x.weight, 0), good: want < 0 ? 0 : k * s.tiers.slice(0, wants[want].tier).reduce((n, x) => n + x.weight, 0) }
  }).filter(e => e.weight > 0)
}

/** Small seeded generator: the same question always gets the same answer. */
function random(seed = 0x9e3779b9) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}

export interface Roll { affixes: number; limit?: number; first?: (e: Entry) => boolean; blocked?: string[]; taken?: [number, number]; trials?: number }
/**
 * Chance that every wanted modifier is among `affixes` random ones, drawn one by one by weight without repeating a group
 * and with at most `limit` prefixes and suffixes. Wanted modifiers are drawn more often than in the game and each draw
 * is reweighted by its true odds, so rare outcomes stay accurate with few trials.
 */
export function chance(pool: Entry[], wants: number, r: Roll) {
  const rnd = random(), limit = r.limit ?? 3, trials = r.trials ?? 20_000, n = pool.length
  const groups = [...new Set(pool.map(e => e.group))], groupOf = pool.map(e => groups.indexOf(e.group))
  const weight = pool.map(e => e.weight), good = pool.map(e => e.good), side = pool.map(e => e.side)
  const first = r.first ? pool.map(r.first) : null
  const used = new Uint8Array(groups.length), blocked = (r.blocked ?? []).map(g => groups.indexOf(g)).filter(i => i >= 0)
  let sum = 0
  for (let t = 0; t < trials; t++) {
    used.fill(0)
    for (const b of blocked) used[b] = 1
    const count = [r.taken?.[0] ?? 0, r.taken?.[1] ?? 0]
    let need = wants, odds = 1
    for (let d = 0; d < r.affixes && need > 0; d++) {
      const left = r.affixes - d
      if (need > left) { odds = 0; break }
      const open = (i: number) => !used[groupOf[i]] && count[side[i]] < limit && (d > 0 || !first || first[i])
      let all = 0, hit = 0
      for (let i = 0; i < n; i++) if (open(i)) { all += weight[i]; hit += good[i] }
      if (all <= 0) { odds = 0; break }
      const aim = hit <= 0 ? 0 : hit >= all || need === left ? 1 : Math.min(0.9, Math.max(need / left, hit / all))
      const take = aim === 1 || (aim > 0 && rnd() < aim)
      let x = rnd() * (take ? hit : all - hit), pick = -1
      for (let i = 0; i < n; i++) {
        if (!open(i)) continue
        const w = take ? good[i] : weight[i] - good[i]
        if (w <= 0) continue
        pick = i
        if ((x -= w) <= 0) break
      }
      odds *= take ? hit / all / aim : (all - hit) / all / (1 - aim)
      if (take) need--
      else if (pool[pick].want >= 0) { odds = 0; break } // a lower tier now blocks the wanted one
      used[groupOf[pick]] = 1
      count[side[pick]]++
    }
    if (need === 0) sum += odds
  }
  return sum / trials
}

/** Rares rolled by an orb have 4, 5 or 6 modifiers in proportion 8 : 3 : 1. */
const SPLIT: [number, number][] = [[4, 8 / 12], [5, 3 / 12], [6, 1 / 12]]
const rare = (pool: Entry[], wants: number, given: number, r: Omit<Roll, 'affixes'> = {}) =>
  SPLIT.reduce((p, [n, share]) => p + share * (wants > n - given ? 0 : wants === 0 ? 1 : chance(pool, wants, { ...r, affixes: n - given })), 0)

// ---------------------------------------------------------------- methods

const HARVEST: [string, string[], string, number][] = [
  ['Fire', ['fire'], 'Wild', 50], ['Cold', ['cold'], 'Vivid', 50], ['Lightning', ['lightning'], 'Primal', 50], ['Physical', ['physical'], 'Vivid', 50],
  ['Life', ['life'], 'Wild', 75], ['Defence', ['defences', 'defence'], 'Primal', 75], ['Attack', ['attack'], 'Wild', 75], ['Caster', ['caster'], 'Primal', 75],
  ['Chaos', ['chaos'], 'Vivid', 100], ['Speed', ['speed'], 'Vivid', 150], ['Critical', ['critical'], 'Primal', 150],
]

/** Middle of the first range in a line: enough to compare an essence with a tier. */
const size = (text: string[]) => { const n = (text[0].match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number); return n.length > 1 ? (Math.abs(n[0]) + Math.abs(n[1])) / 2 : Math.abs(n[0] ?? 0) }

function checkWants(t: Target, input: unknown): Want[] {
  const wants = (Array.isArray(input) ? input : []) as Want[]
  if (!wants.length) throw new BadRequest('Scegli almeno un mod.')
  const found = wants.map(w => t.list.find(s => s.key === w.key))
  if (found.some((s, i) => !s || !(wants[i].tier >= 1 && wants[i].tier <= s.tiers.length))) throw new BadRequest('Uno dei mod scelti non esce su questa base a questo livello.')
  for (const side of ['Prefix', 'Suffix']) if (found.filter(s => s!.side === side).length > 3) throw new BadRequest(`Al massimo 3 ${side === 'Prefix' ? 'prefissi' : 'suffissi'}.`)
  if (new Set(found.map(s => s!.group)).size < found.length) throw new BadRequest('Due dei mod scelti si escludono a vicenda: non possono stare sullo stesso item.')
  return wants
}

export async function craftPlan(b: any): Promise<CraftPlan> {
  const t = await target(b), wants = checkWants(t, b.wants)
  const prices = pricesByName(t.g), base = t.g === 'poe1' ? 'Chaos Orb' : 'Exalted Orb'
  const price = (name: string) => (name === base ? 1 : prices.get(name)?.price ?? null)
  const div = price('Divine Orb')
  return t.g === 'poe1'
    ? { methods: await planPoe1(t, wants, price), orbs: [], divPrice: div }
    : { methods: [], orbs: planPoe2(t, wants, b.present ?? [], [Number(b.prefixes) || 0, Number(b.suffixes) || 0], price), divPrice: div }
}

type Price = (name: string) => number | null
type Part = [name: string, qty: number]
function method(name: string, detail: string, p: number, parts: Part[], price: Price, once: Part[] = []): CraftMethod {
  const cost = (list: Part[]) => list.reduce<number | null>((n, [item, qty]) => { const each = price(item); return n === null || each === null ? null : n + each * qty }, 0)
  const each = cost(parts), fixed = cost(once)
  return {
    name, detail, chance: p, tries: 1 / p, unlucky: p >= 1 ? 1 : Math.log(0.1) / Math.log(1 - p),
    each, cost: each === null || fixed === null ? null : each / p + fixed,
    parts: [...parts, ...once].map(([item, qty]) => ({ name: item, qty, price: price(item) })),
  }
}

export async function planPoe1(t: Target, wants: Want[], price: Price, fossilsFrom = fossils): Promise<CraftMethod[]> {
  const out: CraftMethod[] = [], pool = entries(t.list, wants), k = wants.length
  const of = (w: Want) => t.list.find(s => s.key === w.key)!
  const p = rare(pool, k, 0)
  if (p > 0) {
    out.push(method('Chaos Orb', 'Riroll completo di un raro', p, [['Chaos Orb', 1]], price))
    out.push(method('Alchemy + Scouring', 'Come le chaos, ma ogni tentativo costa una Scouring e una Alchemy', p, [['Orb of Scouring', 1], ['Orb of Alchemy', 1]], price))
  }

  // essences: one modifier guaranteed, the others random
  for (const e of t.data.essences) {
    const mod = t.data.mods.find(m => m.id === e.mods[t.base.type.replace('Thrusting ', '')] && m.source === 'Item')
    if (!mod) continue
    const i = wants.findIndex(w => {
      const s = of(w), at = s.tiers.findIndex(x => x.id === mod.id)
      return w.key === `${mod.type}|${mod.group}|${mod.stats}` && (at >= 0 ? at < w.tier : size(mod.text) >= size(s.tiers[w.tier - 1].text))
    })
    if (i < 0) continue
    const rest = wants.filter((_, j) => j !== i)
    const q = rare(entries(t.list, rest), rest.length, 1, { blocked: [mod.group], taken: mod.type === 'Prefix' ? [1, 0] : [0, 1] })
    if (q > 0) out.push(method(e.name, `Garantisce ${mod.text.join(' / ')}`, q, [[e.name, 1]], price))
  }

  for (const [name, tags, colour, amount] of HARVEST) {
    const first = (e: Entry) => tags.some(x => e.tags.includes(x))
    if (!pool.some(e => e.want >= 0 && first(e))) continue
    const q = rare(pool, k, 0, { first })
    if (q > 0) out.push(method(`Harvest: Reforge ${name}`, `Garantisce un mod ${name}`, q, [[`${colour} Crystallised Lifeforce`, amount]], price))
  }

  out.push(...await planFossils(t, wants, price, fossilsFrom))

  // alterations, for up to one prefix and one suffix, plus a third modifier on the regal
  const totals = [0, 1].map(side => pool.filter(e => e.side === side).reduce((n, e) => n + e.weight, 0))
  const hit = (w: Want) => { const e = pool.find(x => x.want === wants.indexOf(w))!; return { side: e.side, p: e.good / totals[e.side], e } }
  if (k <= 3) {
    let best: CraftMethod | null = null
    for (const last of k === 3 ? wants : [null]) {
      const pair = wants.filter(w => w !== last).map(hit)
      if (pair.length === 2 && pair[0].side === pair[1].side) continue
      // half of the rerolls give one modifier, half give two; a missing side is filled with an augmentation
      const q = pair.reduce((n, x) => n * x.p, 1), aug = pair.length === 1 ? 0.25 : 0.25 * (pair[0].p + pair[1].p)
      if (!last) best = method('Alteration, poi Regal', `Magico con ${k === 1 ? 'il mod' : 'entrambi i mod'}, poi la Regal ne aggiunge uno a caso`, q, [['Orb of Alteration', 1], ['Orb of Augmentation', aug]], price, [['Regal Orb', 1]])
      else {
        const open = pool.filter(e => !pair.some(x => x.e.group === e.group)), r = pool.find(x => x.want === wants.indexOf(last))!
        const q3 = r.good / open.reduce((n, e) => n + e.weight, 0)
        const m = method('Alteration, poi Regal sul terzo mod', `La Regal deve dare ${of(last).tiers[last.tier - 1].text.join(' / ')}. Se sbaglia riparti da zero`, q * q3,
          [['Orb of Alteration', 1], ['Orb of Augmentation', aug], ['Regal Orb', q], ['Orb of Scouring', q * (1 - q3)], ['Orb of Transmutation', q * (1 - q3)]], price)
        if (!best || (m.cost ?? Infinity) < (best.cost ?? Infinity)) best = m
      }
    }
    if (best) out.push(best)
  }
  // several essence tiers can satisfy the same goal: keep the cheapest few
  return out.sort((a, b) => (a.cost ?? Infinity) - (b.cost ?? Infinity)).slice(0, 12)
}

const RESONATORS = ['Primitive Chaotic Resonator', 'Potent Chaotic Resonator', 'Powerful Chaotic Resonator']
async function planFossils(t: Target, wants: Want[], price: Price, from: typeof fossils) {
  const usable = (await from(t.data.version)).filter(f => !f.forbidden_tags.some(x => t.tags.has(x)) && (!f.allowed_tags.length || f.allowed_tags.some(x => t.tags.has(x))))
  const odds = (set: Fossil[], trials: number) => {
    const added = new Set(set.flatMap(f => f.added_mods))
    const list = added.size ? [...t.list, ...series(t.data.mods, t.tags, t.ilvl, added)] : t.list
    const scale = (s: Series) => set.reduce((k, f) => [...f.positive_mod_weights, ...f.negative_mod_weights].reduce((n, w) => (s.tags.includes(w.tag) ? n * w.weight / 100 : n), k), 1)
    return rare(entries(list, wants, scale), wants.length, 0, { trials })
  }
  const cost = (set: Fossil[], p: number) => [...set.map(f => f.name), RESONATORS[set.length - 1]].reduce((n, x) => n + (price(x) ?? Infinity), 0) / p
  const plain = rare(entries(t.list, wants), wants.length, 0, { trials: 2000 })
  const single = usable.map(f => ({ set: [f], p: odds([f], 2000) }))
  // only fossils that help on their own, or that remove competing modifiers, are worth pairing
  const helpful = single.filter(x => x.p > plain * 1.05).sort((a, b) => b.p - a.p).slice(0, 7).map(x => x.set[0])
  const pairs = helpful.flatMap((a, i) => helpful.slice(i + 1).map(b => ({ set: [a, b], p: odds([a, b], 2000) })))
  const triples = helpful.slice(0, 5).flatMap((a, i, h) => h.slice(i + 1).flatMap((b, j) => h.slice(i + j + 2).map(c => ({ set: [a, b, c], p: odds([a, b, c], 2000) }))))
  const best = [...single.filter(x => x.p > plain * 1.05), ...pairs, ...triples].sort((a, b) => cost(a.set, a.p) - cost(b.set, b.p)).slice(0, 4)
  return best.map(({ set }) => method(set.map(f => f.name).join(' + '), `Resonator a ${set.length} slot`, odds(set, 20_000), [...set.map((f): Part => [f.name, 1]), [RESONATORS[set.length - 1], 1]], price))
}

// ---------------------------------------------------------------- PoE 2: one orb at a time

const POE2_ORBS: { orb: string; levels: [string, number][]; omens: [string, 0 | 1][] }[] = [
  { orb: 'Exalted Orb', levels: [['', 0], ['Greater ', 35], ['Perfect ', 50]], omens: [['Omen of Sinistral Exaltation', 0], ['Omen of Dextral Exaltation', 1]] },
  { orb: 'Regal Orb', levels: [['', 0], ['Greater ', 35], ['Perfect ', 50]], omens: [] },
  { orb: 'Orb of Augmentation', levels: [['', 0], ['Greater ', 44], ['Perfect ', 70]], omens: [] },
  { orb: 'Orb of Transmutation', levels: [['', 0], ['Greater ', 44], ['Perfect ', 70]], omens: [] },
]

/** Tiers an orb can add. A type whose tiers are all below the minimum still shows up, with its best tier. */
export const fromLevel = (s: Series, min: number) => { const ok = s.tiers.filter(x => x.level >= min); return ok.length ? ok : s.tiers.slice(0, 1) }

export function planPoe2(t: Target, wants: Want[], present: string[], filler: [number, number], price: Price): OrbOdds[] {
  const has = t.list.filter(s => present.includes(s.key))
  const count = [0, 1].map(side => has.filter(s => (s.side === 'Prefix' ? 0 : 1) === side).length + filler[side])
  const missing = wants.filter(w => !present.includes(w.key)), out: OrbOdds[] = []
  if (!missing.length) return []
  const total = count[0] + count[1]
  for (const o of POE2_ORBS) {
    // transmutation needs a normal item, augmentation and regal a magic one, exalted a rare one
    const fits = o.orb === 'Orb of Transmutation' ? total === 0 : o.orb === 'Orb of Augmentation' ? total === 1 : o.orb === 'Regal Orb' ? total === 1 || (count[0] === 1 && count[1] === 1) : total >= 3
    if (!fits) continue
    const cap = o.orb === 'Exalted Orb' || o.orb === 'Regal Orb' ? 3 : 1
    for (const [size2, min] of o.levels) {
      if (min > t.ilvl) continue
      for (const omen of [null, ...o.omens]) {
        const open = t.list.filter(s => { const side = s.side === 'Prefix' ? 0 : 1; return count[side] < cap && !has.some(h => h.group === s.group) && (!omen || omen[1] === side) })
        let all = 0, hit = 0
        for (const s of open) {
          const tiers = fromLevel(s, min), w = missing.find(x => x.key === s.key)
          all += tiers.reduce((n, x) => n + x.weight, 0)
          if (w) hit += tiers.filter(x => s.tiers.indexOf(x) < w.tier).reduce((n, x) => n + x.weight, 0)
        }
        if (!hit) continue
        const parts = [size2 + o.orb, ...(omen ? [omen[0]] : [])], each = parts.reduce<number | null>((n, x) => { const c = price(x); return n === null || c === null ? null : n + c }, 0)
        out.push({ name: parts.join(' + '), chance: hit / all, each, perHit: each === null ? null : each * all / hit, sure: false, note: min ? `Mod di livello ${min} o più` : '' })
      }
    }
  }
  // chaos: takes one modifier away at random, then adds one
  const spare = filler[0] + filler[1]
  if (total >= 3 && spare > 0) for (const [size2, min] of [['', 0], ['Greater ', 35], ['Perfect ', 50]] as const) {
    if (min > t.ilvl) continue
    let p = 0
    for (const side of [0, 1]) {
      const after = count.map((n, i) => n - (i === side ? 1 : 0))
      let all = 0, hit = 0
      for (const s of t.list) {
        if (after[s.side === 'Prefix' ? 0 : 1] >= 3 || has.some(h => h.group === s.group)) continue
        const tiers = fromLevel(s, min), w = missing.find(x => x.key === s.key)
        all += tiers.reduce((n, x) => n + x.weight, 0)
        if (w) hit += tiers.filter(x => s.tiers.indexOf(x) < w.tier).reduce((n, x) => n + x.weight, 0)
      }
      if (all) p += filler[side] / total * hit / all
    }
    if (!p) continue
    const each = price(size2 + 'Chaos Orb'), risk = Math.round(has.length / total * 100)
    out.push({ name: size2 + 'Chaos Orb', chance: p, each, perHit: each === null ? null : each / p, sure: false, note: [min ? `Mod di livello ${min} o più` : '', risk ? `${risk}% di togliere un mod che vuoi tenere` : ''].filter(Boolean).join('. ') })
  }
  for (const e of t.data.essences) {
    const mod = t.data.mods.find(m => m.id === e.mods[t.base.type] && m.source === 'Item')
    if (!mod) continue
    const w = missing.find(x => {
      const s = t.list.find(y => y.key === x.key)!, at = s.tiers.findIndex(y => y.id === mod.id)
      return x.key === `${mod.type}|${mod.group}|${mod.stats}` && (at >= 0 ? at < x.tier : size(mod.text) >= size(s.tiers[x.tier - 1].text))
    })
    if (!w || count[mod.type === 'Prefix' ? 0 : 1] >= 3) continue
    const perfect = e.name.startsWith('Perfect')
    if (perfect ? total < 3 : total < 1 || total > 2) continue
    const each = price(e.name)
    out.push({ name: e.name, chance: 1, each, perHit: each, sure: true, note: `${mod.text.join(' / ')}. ${perfect ? 'Toglie prima un mod a caso' : 'Da magico a raro'}` })
  }
  return out.sort((a, b) => (a.perHit ?? Infinity) - (b.perHit ?? Infinity))
}
