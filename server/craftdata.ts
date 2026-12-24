import fs from 'node:fs'
import path from 'node:path'
import type { Game } from '../shared/types.ts'
import { DATA, USER_AGENT } from './config.ts'
import { ask, engineInfo } from './engine.ts'
import { BadRequest } from './errors.ts'

export interface RawMod { id: string; source: string; type: 'Prefix' | 'Suffix'; affix: string; text: string[]; level: number; group: string; stats: string; keys: string[]; weights: number[]; mulKeys?: string[]; muls?: number[]; tags?: string[] }
export interface RawBase { name: string; type: string; subType?: string; level: number; tags: string[]; influence?: Record<string, string>; implicit?: string[] | Record<string, never>; quality?: boolean }
export interface RawBench { type: string; text: string[]; group: string; types: string[] }
export interface CraftData { version: string; bases: RawBase[]; mods: RawMod[]; essences: { name: string; mods: Record<string, string> }[]; bench: RawBench[] }
export interface Fossil { name: string; added_mods: string[]; allowed_tags: string[]; forbidden_tags: string[]; negative_mod_weights: { tag: string; weight: number }[]; positive_mod_weights: { tag: string; weight: number }[] }

/** Raise when engine.lua changes what craftdata returns. */
const FORMAT = 6
const cache: Partial<Record<Game, CraftData>> = {}
export async function craftData(g: Game): Promise<CraftData> {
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

// ---------------------------------------------------------------- what the engine does not know, read once per patch

const RETRY = 10 * 60_000
const held = new Map<string, { version: string; value: unknown }>(), failed = new Map<string, number>()
/** A table from the web, kept in data/. An old copy is better than none when the site does not answer. */
async function kept<T>(name: string, version: string, load: () => Promise<T>): Promise<T | null> {
  const h = held.get(name)
  if (h?.version === version) return h.value as T
  const file = path.join(DATA, `${name}.json`)
  const saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) as { version: string; value: T } : null
  if (saved?.version === version && saved.value) { held.set(name, saved); return saved.value }
  if (Date.now() - (failed.get(name) ?? 0) > RETRY) try {
    const value = await load()
    fs.writeFileSync(file, JSON.stringify({ version, value }))
    held.set(name, { version, value })
    return value
  } catch (e) { failed.set(name, Date.now()); console.warn(`${name}: ${(e as Error).message}`) }
  return saved?.value ?? null
}
async function get(url: string, wait = 20_000) {
  const res = await fetch(url, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(wait) })
  if (!res.ok) throw new Error(`${url} risponde ${res.status}`)
  return res
}
const REPOE = 'https://repoe-fork.github.io'

export const fossils = async (version: string): Promise<Fossil[]> => await kept('fossils', version, async () => (Object.values(await (await get(`${REPOE}/fossils.min.json`)).json()) as Fossil[]).filter(f => f.name)) ?? []

/** What the bench asks for, by its internal name. */
const BENCH_CURRENCY: Record<string, string> = {
  ConvertToNormal: 'Orb of Scouring', RerollMagic: 'Orb of Alteration', UpgradeToMagic: 'Orb of Transmutation', AddModToMagic: 'Orb of Augmentation', UpgradeToRare: 'Orb of Alchemy',
  RerollRare: 'Chaos Orb', UpgradeMagicToRare: 'Regal Orb', AddModToRare: 'Exalted Orb', Corrupt: 'Vaal Orb', UpgradeRandomly: 'Orb of Chance', ModValues: 'Divine Orb', RerollDefences: 'Sacred Orb',
  RerollImplicit: 'Blessed Orb', RerollSocketNumbers: "Jeweller's Orb", RerollSocketLinks: 'Orb of Fusing', RerollSocketColours: 'Chromatic Orb', GemQuality: "Gemcutter's Prism", ArmourQuality: "Armourer's Scrap",
  InstillingOrb: 'Instilling Orb', FlaskQuality: "Glassblower's Bauble",
}
export type Cost = [name: string, qty: number][]
export type BenchCosts = Record<string, { types: string[]; cost: Cost }[]>
const plain = (text: string) => text.replace(/[–—]/g, '-').replace(/\s*\n\s*/g, ' / ').replace(/\s+/g, ' ').trim()
/** Path of Building writes the classes its own way. */
const classOf = (t: string) => t.replace(/ Hand /, ' Handed ').replace('Rune Dagger', 'Dagger').replace('Warstaff', 'Staff')

/** Price of every option of the bench. The two tables are large (3 MB compressed), so only the join is kept. */
export const benchCosts = async (version: string): Promise<BenchCosts> => await kept('bench-poe1', version, async () => {
  const [options, mods] = await Promise.all([get(`${REPOE}/crafting_bench_options.min.json`), get(`${REPOE}/mods.min.json`, 90_000)].map(async r => (await r).json()))
  const out: BenchCosts = {}
  for (const o of Object.values(options) as { actions?: { add_explicit_mod?: string }; cost: Record<string, number>; item_classes: string[] }[]) {
    const m = mods[o.actions?.add_explicit_mod ?? '']
    const cost = Object.entries(o.cost).map(([id, n]): Cost[number] => [BENCH_CURRENCY[id.split('/').pop()!.replace('Currency', '')] ?? '', n])
    if (!m?.text || cost.some(c => !c[0])) continue
    const key = `${m.generation_type === 'prefix' ? 'Prefix' : 'Suffix'}|${plain(m.text)}`
    ;(out[key] ??= []).push({ types: [...new Set(o.item_classes.map(classOf))], cost })
  }
  return out
}) ?? {}
export const benchCost = (costs: BenchCosts, m: RawBench, type: string) => costs[`${m.type}|${plain(m.text.join('\n'))}`]?.find(o => o.types.includes(type))?.cost ?? null

// ---------------------------------------------------------------- PoE 2: weights are not in the game data, poe2db publishes estimates

const PAGES: Record<string, string> = {
  Ring: 'Rings', Amulet: 'Amulets', Belt: 'Belts', Quiver: 'Quivers', Focus: 'Foci', Bow: 'Bows', Crossbow: 'Crossbows', Claw: 'Claws', Dagger: 'Daggers', Wand: 'Wands', Sceptre: 'Sceptres', Spear: 'Spears', Flail: 'Flails', Talisman: 'Talismans', Trap: 'Traps',
  'One Hand Axe': 'One_Hand_Axes', 'Two Hand Axe': 'Two_Hand_Axes', 'One Hand Mace': 'One_Hand_Maces', 'Two Hand Mace': 'Two_Hand_Maces', 'One Hand Sword': 'One_Hand_Swords', 'Two Hand Sword': 'Two_Hand_Swords',
}
const BY_ATTRIBUTE: Record<string, string> = { Helmet: 'Helmets', 'Body Armour': 'Body_Armours', Gloves: 'Gloves', Boots: 'Boots' }
/** The poe2db page that lists the modifiers of a base. */
export function weightPage(b: Pick<RawBase, 'type' | 'tags'>) {
  if (b.type === 'Staff') return b.tags.includes('warstaff') ? 'Quarterstaves' : 'Staves'
  if (b.type === 'Shield' && b.tags.includes('buckler')) return 'Bucklers'
  const plural = b.type === 'Shield' ? 'Shields' : BY_ATTRIBUTE[b.type]
  if (!plural) return PAGES[b.type] ?? null
  const attributes = b.tags.map(t => t.match(/^((?:str|dex|int)(?:_(?:str|dex|int))*)_armour$/)?.[1]).find(Boolean)
  return attributes ? `${plural}_${attributes}` : null
}
export type Weights = Record<string, number>
export const weightKey = (side: 'Prefix' | 'Suffix', affix: string, level: number) => `${side}|${affix}|${level}`

/** The page hands its table to a script as one JSON object: reads that object and nothing else. */
export function readWeights(html: string): Weights {
  const start = html.indexOf('new ModsView(') + 13
  if (start < 13) throw new Error('la pagina non ha la tabella dei mod')
  let depth = 0, quoted = false, end = start
  for (; end < html.length; end++) {
    const c = html[end]
    if (quoted) { if (c === '\\') end++; else if (c === '"') quoted = false }
    else if (c === '"') quoted = true
    else if (c === '{') depth++
    else if (c === '}' && --depth === 0) break
  }
  const list = JSON.parse(html.slice(start, end + 1)).normal as { ModGenerationTypeID: string; Name: string; Level: string; DropChance: string | number }[]
  if (!Array.isArray(list) || !list.length) throw new Error('la tabella dei mod è vuota')
  // 1 stands for "no estimate" there: real estimates start from 25
  return Object.fromEntries(list.filter(m => Number(m.DropChance) > 1).map(m => [weightKey(m.ModGenerationTypeID === '1' ? 'Prefix' : 'Suffix', m.Name, Number(m.Level)), Number(m.DropChance)]))
}
export async function poe2Weights(b: RawBase, version: string): Promise<{ url: string; weights: Weights } | null> {
  const page = weightPage(b)
  if (!page) return null
  const url = `https://poe2db.tw/us/${page}`, weights = await kept(`weights-${page}`, version, async () => readWeights(await (await get(url)).text()))
  return weights && Object.keys(weights).length ? { url: `${url}#ModifiersCalc`, weights } : null
}

export interface Alloy { name: string; /** what it adds, by the class of the item as poe2db calls it */ mods: Record<string, { text: string; side: 'Prefix' | 'Suffix'; level: number }> }
const ALLOYS = ['Runic', 'Celestial', 'Sovereign', 'Transcendent', 'Swift', 'Mystic', 'Expansive', 'Prismatic', 'Cyclonic', 'Protective', 'Adaptive', "The Runefather's", "The Runebinder's"].map(n => `${n} Alloy`)
const text = (html: string) => html.replace(/<br\s*\/?>/g, ' / ').replace(/<[^>]+>/g, '').replace(/&#0?39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
/** The table "Class, Modifier, Pre/Suf" of the page of an alloy. */
export function readAlloy(html: string): Alloy['mods'] {
  const start = html.indexOf('Pre/Suf'), rows = start < 0 ? [] : html.slice(start, html.indexOf('</table>', start)).split(/<tr[^>]*>/).slice(1)
  const cells = rows.map(r => [...r.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map(m => plain(text(m[1])))).filter(c => c[2] === 'Prefix' || c[2] === 'Suffix')
  if (!cells.length) throw new Error('la pagina non ha la tabella della Alloy')
  return Object.fromEntries(cells.map(([type, mod, side, level]) => [type, { text: mod, side: side as 'Prefix' | 'Suffix', level: Number(level) || 1 }]))
}
export const alloys = async (version: string): Promise<Alloy[]> => await kept('alloys-poe2', `${version}/2`, async () => {
  const out: Alloy[] = []
  // one page at a time: it is somebody else's site
  for (const name of ALLOYS) out.push({ name, mods: readAlloy(await (await get(`https://poe2db.tw/us/${name.replace(/'/g, '').replace(/ /g, '_')}`)).text()) })
  return out
}) ?? []
/** The class of a base in those tables. */
export function alloyClass(b: Pick<RawBase, 'type' | 'tags'>) {
  if (b.type === 'Shield') return b.tags.includes('str_dex_armour') ? 'Targes' : b.tags.includes('str_int_armour') ? 'Crest Shields' : b.tags.includes('str_armour') ? 'Tower Shields' : 'Bucklers'
  if (b.type === 'Staff') return b.tags.includes('warstaff') ? 'Quarterstaves' : 'Staves'
  return (BY_ATTRIBUTE[b.type] ?? PAGES[b.type] ?? '').replace(/_/g, ' ')
}
/** Some ranges are written the other way round. */
const even = (t: string) => plain(t).replace(/\((-?[\d.]+)-(-?[\d.]+)\)/g, (_, x, y) => `(${[x, y].sort((m, n) => m - n).join('-')})`)
/** The modifier an alloy adds to a base: the one of the game data or, when that does not have it yet, what the page says. */
export function alloyMod(mods: RawMod[], a: Alloy, b: RawBase): RawMod | undefined {
  const x = a.mods[alloyClass(b)]
  if (!x) return undefined
  return mods.find(m => m.id.startsWith('Alloy') && m.type === x.side && even(m.text.join('\n')) === even(x.text))
    ?? { id: `Alloy ${a.name}`, source: 'Item', type: x.side, affix: a.name, text: x.text.split(' / '), level: x.level, group: `Alloy ${a.name}`, stats: '', keys: [], weights: [] }
}
