import fs from 'node:fs'
import path from 'node:path'
import type { Game } from '../shared/types.ts'
import { DATA } from './config.ts'
import { ask, engineInfo } from './engine.ts'
import { BadRequest } from './errors.ts'
import { REPOE, get, kept } from './web.ts'

export interface RawMod { id: string; source: string; type: 'Prefix' | 'Suffix'; affix: string; text: string[]; level: number; group: string; stats: string; keys: string[]; weights: number[]; mulKeys?: string[]; muls?: number[]; tags?: string[] }
export interface RawBase { name: string; type: string; subType?: string; level: number; tags: string[]; influence?: Record<string, string>; implicit?: string[] | Record<string, never>; quality?: boolean }
export interface RawBench { type: string; text: string[]; group: string; types: string[] }
export interface CraftData { version: string; bases: RawBase[]; mods: RawMod[]; essences: { name: string; mods: Record<string, string> }[]; bench: RawBench[]; /** what each emotion adds to each jewel: one modifier, or one for either side */ emotions?: { name: string; mods: Record<string, { Prefix?: string; Suffix?: string }> }[] }
export interface Fossil { name: string; added_mods: string[]; allowed_tags: string[]; forbidden_tags: string[]; negative_mod_weights: { tag: string; weight: number }[]; positive_mod_weights: { tag: string; weight: number }[] }

/** Path of Building up to 0.27 has one class for all shields, and one for staves and quarterstaves. */
export function classNow(b: Pick<RawBase, 'type' | 'tags'>) {
  if (b.type === 'Staff' && b.tags.includes('warstaff')) return 'Quarterstaff'
  if (b.type !== 'Shield') return b.type
  return b.tags.includes('buckler') ? 'Buckler' : b.tags.includes('str_dex_armour') ? 'Targe' : b.tags.includes('str_int_armour') ? 'Crest Shield' : 'Tower Shield'
}

/** What a patch put in the pool and Path of Building does not have yet: patch 1.0.1, from the game data read by RePoE. */
const LATE: RawMod[] = ([['PuppetMasterChance1', 'of Manipulation', 55, '(20-35)'], ['PuppetMasterChance2', 'of the Master', 75, '(36-50)']] as const).map(([id, affix, level, roll]) => ({
  id, source: 'Item', type: 'Suffix', affix, level, text: [`${roll}% Surpassing Chance to gain a Puppet Master stack whenever you use a Command Skill`],
  group: 'MinionGainPuppetMasterOnCommand', stats: 'puppetmasterchance', keys: ['sceptre', 'default'], weights: [1, 0], tags: ['minion'],
}))
LATE.push({ id: 'EssenceGrantedPassive', source: 'Item', type: 'Prefix', affix: "Essence's", level: 1, text: ['Allocates a random Notable Passive Skill'], group: 'EssenceGrantedPassive', stats: 'essencegrantedpassive', keys: ['default'], weights: [0] })

/** Raise when engine.lua changes what craftdata returns, or this file what it adds. */
const FORMAT = 9
const cache: Partial<Record<Game, CraftData>> = {}
export async function craftData(g: Game): Promise<CraftData> {
  const info = engineInfo(g), version = `${info?.commit}/${FORMAT}`
  if (!info) throw new BadRequest('Path of Building per questo gioco non è ancora pronto: nella pagina Crafting vedi a che punto è.')
  if (cache[g]?.version === version) return cache[g]
  const file = path.join(DATA, `craft-${g}.json`)
  if (fs.existsSync(file)) {
    const d = JSON.parse(fs.readFileSync(file, 'utf8')) as CraftData
    if (d.version === version) return cache[g] = d
  }
  const d: CraftData = { ...await ask(g, { cmd: 'craftdata' }), version }
  if (g === 'poe2') {
    for (const b of d.bases) b.type = classNow(b)
    d.mods.push(...LATE.filter(m => !d.mods.some(x => x.source === m.source && x.id === m.id)))
  }
  fs.writeFileSync(file, JSON.stringify(d))
  return cache[g] = d
}

// ---------------------------------------------------------------- what the engine does not know, read once per patch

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
  Ring: 'Rings', Amulet: 'Amulets', Belt: 'Belts', Quiver: 'Quivers', Focus: 'Foci', Bow: 'Bows', Crossbow: 'Crossbows', Claw: 'Claws', Dagger: 'Daggers', Wand: 'Wands', Sceptre: 'Sceptres', Spear: 'Spears', Flail: 'Flails', Talisman: 'Talismans', Trap: 'Traps', Staff: 'Staves', Quarterstaff: 'Quarterstaves',
  'Tower Shield': 'Tower_Shields', 'Crest Shield': 'Crest_Shields', Targe: 'Targes', Buckler: 'Bucklers',
  'One Hand Axe': 'One_Hand_Axes', 'Two Hand Axe': 'Two_Hand_Axes', 'One Hand Mace': 'One_Hand_Maces', 'Two Hand Mace': 'Two_Hand_Maces', 'One Hand Sword': 'One_Hand_Swords', 'Two Hand Sword': 'Two_Hand_Swords',
}
const BY_ATTRIBUTE: Record<string, string> = { Helmet: 'Helmets', 'Body Armour': 'Body_Armours', Gloves: 'Gloves', Boots: 'Boots' }
/** The poe2db page that lists the modifiers of a base. */
export function weightPage(b: Pick<RawBase, 'type' | 'tags' | 'name'>) {
  const plural = BY_ATTRIBUTE[b.type]
  if (b.type === 'Jewel') return b.name.replace(/ \(.+\)$/, '').replace(/ /g, '_')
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
  return weights ? { url: `${url}#ModifiersCalc`, weights } : null
}

export interface Alloy { name: string; /** what it adds, by the class of the item as poe2db calls it */ mods: Record<string, { text: string; side: 'Prefix' | 'Suffix'; level: number }> }
const ALLOYS = ['Runic', 'Celestial', 'Sovereign', 'Transcendent', 'Swift', 'Mystic', 'Expansive', 'Prismatic', 'Cyclonic', 'Protective', 'Adaptive', "The Runefather's", "The Runebinder's"].map(n => `${n} Alloy`)
/** New essences reach Path of Building late: their pages have the same table. */
const ESSENCES = ['Essence of the Sanguar', 'Bloodbound Essence']
export const isEssence = (name: string) => ESSENCES.includes(name)
const text = (html: string) => html.replace(/<br\s*\/?>/g, ' / ').replace(/<[^>]+>/g, '').replace(/&#0?39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
/** The table "Class, Modifier, Pre/Suf" of the page of an alloy. */
export function readAlloy(html: string): Alloy['mods'] {
  const start = html.indexOf('Pre/Suf'), rows = start < 0 ? [] : html.slice(start, html.indexOf('</table>', start)).split(/<tr[^>]*>/).slice(1)
  const cells = rows.map(r => [...r.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map(m => plain(text(m[1])))).filter(c => c[2] === 'Prefix' || c[2] === 'Suffix')
  if (!cells.length) throw new Error('la pagina non ha la tabella della Alloy')
  return Object.fromEntries(cells.map(([type, mod, side, level]) => [type, { text: mod, side: side as 'Prefix' | 'Suffix', level: Number(level) || 1 }]))
}
export const alloys = async (version: string): Promise<Alloy[]> => await kept('alloys-poe2', `${version}/3`, async () => {
  const out: Alloy[] = []
  // one page at a time: it is somebody else's site
  for (const name of [...ALLOYS, ...ESSENCES]) out.push({ name, mods: readAlloy(await (await get(`https://poe2db.tw/us/${name.replace(/'/g, '').replace(/ /g, '_')}`)).text()) })
  return out
}) ?? []
/** The class of a base in those tables. */
export function alloyClass(b: Pick<RawBase, 'type' | 'tags'>) {
  return (BY_ATTRIBUTE[b.type] ?? PAGES[b.type] ?? '').replace(/_/g, ' ')
}
/** Some ranges are written the other way round. */
const even = (t: string) => plain(t).replace(/\((-?[\d.]+)-(-?[\d.]+)\)/g, (_, x, y) => `(${[x, y].sort((m, n) => m - n).join('-')})`)
/** The modifier an alloy adds to a base: the one of the game data or, when that does not have it yet, what the page says. */
export function alloyMod(mods: RawMod[], a: Alloy, b: RawBase): RawMod | undefined {
  const x = a.mods[alloyClass(b)]
  if (!x) return undefined
  return mods.find(m => (m.id.startsWith('Alloy') || isEssence(a.name)) && m.type === x.side && even(m.text.join('\n')) === even(x.text))
    ?? { id: `Alloy ${a.name}`, source: 'Item', type: x.side, affix: a.name, text: x.text.split(' / '), level: x.level, group: `Alloy ${a.name}`, stats: '', keys: [], weights: [] }
}
