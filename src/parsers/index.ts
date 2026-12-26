import type { Game } from '../../shared/types.ts'
import { searchUrl } from '../trade.ts'

/** value, min and max are averages when a line rolls two numbers ("Adds 12 to 21"). */
export interface ItemLine { averaged: boolean; text: string; value: number | null; min: number | null; max: number | null; quality: number | null }
export interface ItemMod { type: string; side: 'prefix' | 'suffix' | null; name: string | null; tier: number | null; lines: ItemLine[] }
export interface TradeStat { id: string; text: string; value: number | null; lowerIsBetter: boolean }
export interface Item {
  name: string; base: string; rarity: string; itemLevel: number | null; quality: number | null
  corrupted: boolean; mirrored: boolean; unidentified: boolean
  /** copied without mod details: the parsers skip the mods of such text */
  needsAdvanced: boolean
  mods: ItemMod[]; unknown: string[]; tradeStats: TradeStat[]; rawText: string
}

const loading: Partial<Record<Game, Promise<VendorParser>>> = {}
function parser(game: Game) {
  return loading[game] ??= (async () => {
    const [p, d] = game === 'poe1'
      ? await Promise.all([import('vendor:apt/parser'), import('vendor:apt/assets/data')])
      : await Promise.all([import('vendor:ee2/parser'), import('vendor:ee2/assets/data')])
    await d.init('en')
    return p
  })()
}

const NUMBER = String.raw`[+-]?\d+(?:\.\d+)?`
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Rolls appear in the text as "92(90-99)"; drop the ranges to get the line as the item shows it. */
const plainLines = (raw: string) => raw.split(/\r?\n/).map(l => l.replace(/\((?:[+-]?[\d.]+)(?:-[+-]?[\d.]+)?\)/g, '').replace(/ \((?:implicit|crafted|fractured|enchant|rune|desecrated|added rune)\)$/, '').replace(/ — Unscalable Value$/, '').trim())

function lineText(lines: string[], template: string, value: number | null) {
  const re = new RegExp('^' + template.split('#').map(escape).join(`(${NUMBER})`) + '$')
  const hits = lines.flatMap(l => { const m = l.match(re); return m ? [{ l, nums: m.slice(1).map(Number) }] : [] })
  const avg = (n: number[]) => n.reduce((a, b) => a + b, 0) / n.length
  const best = hits.find(h => value !== null && h.nums.length && Math.abs(Math.abs(avg(h.nums)) - Math.abs(value)) < 0.51) ?? hits[0]
  return best?.l ?? (value === null ? template : template.replace('#', String(value)))
}

export function rollQuality(r: { value: number; min: number; max: number } | undefined, better: number) {
  if (!r || r.min === r.max || better === 0) return null
  const q = (r.value - r.min) / (r.max - r.min)
  return Math.min(1, Math.max(0, better < 0 ? 1 - q : q))
}

/** By class, a base the parser of PoE 2 has always known. */
const KNOWN: Record<string, string> = {
  Amulets: 'Crimson Amulet', Belts: 'Rawhide Belt', Rings: 'Lazuli Ring', Quivers: 'Broadhead Quiver', Foci: 'Twig Focus', Helmets: 'Rusted Greathelm', 'Body Armours': 'Rusted Cuirass', Gloves: 'Stocky Mitts', Boots: 'Rough Greaves',
  Shields: 'Splintered Tower Shield', 'Tower Shields': 'Splintered Tower Shield', 'Crest Shields': 'Blazon Crest Shield', Targes: 'Hardwood Targe', Bucklers: 'Leather Buckler', Wands: 'Withered Wand', Staves: 'Ashen Staff', Sceptres: 'Rattling Sceptre', Quarterstaves: 'Wrapped Quarterstaff', Bows: 'Crude Bow', Crossbows: 'Makeshift Crossbow', Spears: 'Hardwood Spear',
  'One Hand Maces': 'Wooden Club', 'Two Hand Maces': 'Felled Greatclub', 'One Hand Swords': 'Shortsword', 'Two Hand Swords': 'Corroded Longsword', 'One Hand Axes': 'Dull Hatchet', 'Two Hand Axes': 'Splitting Greataxe', Daggers: 'Glass Shank', Flails: 'Splintered Flail', Talismans: 'Changeling Talisman', Traps: 'Basket Trap', Jewels: 'Ruby',
}
/**
 * A patch brings bases and uniques that the parser does not know yet, and it refuses the whole item. Its modifiers are read
 * in the place of a base of the same class, then the item gets its own names back.
 */
function disguise(text: string) {
  const lines = text.split(/\r?\n/), at = lines.findIndex(l => l.startsWith('Rarity: ')), end = lines.findIndex(l => /^-{8}$/.test(l)), rarity = lines[at]?.slice(8), known = KNOWN[text.match(/^Item Class: (.+)$/m)?.[1].trim() ?? '']
  if (at < 0 || !known || !['Normal', 'Magic', 'Rare', 'Unique'].includes(rarity) || end - at < 2 || end - at > 3) return null
  const named = end - at === 3, affix = (side: string) => text.match(new RegExp(`^\\{ ${side} Modifier "([^"]+)"`, 'm'))?.[1] ?? ''
  let base = lines[end - 1].replace(/^Superior /, '')
  if (rarity === 'Magic') { const [p, s] = [affix('Prefix'), affix('Suffix')]; if (p && base.startsWith(`${p} `)) base = base.slice(p.length + 1); if (s && base.endsWith(` ${s}`)) base = base.slice(0, -s.length - 1) }
  const out = [...lines]
  out[end - 1] = lines[end - 1].replace(base, known)
  if (rarity === 'Unique') out[at] = 'Rarity: Rare'
  return { text: out.join('\n'), base, name: rarity === 'Unique' && named ? lines[at + 1] : base, rarity }
}

export async function parseItem(game: Game, text: string): Promise<Item> {
  const { parseClipboard } = await parser(game), res = parseClipboard(text.trim() + '\n')
  if (!res.isOk()) {
    const as = game === 'poe2' ? disguise(text.trim()) : null, again = as && parseClipboard(as.text + '\n')
    if (!as || !again?.isOk()) throw new Error('Testo non riconosciuto. Copia l\'item dal gioco in inglese con Ctrl+Alt+C e incollalo qui.')
    return { ...toItem(again.value), name: as.name, base: as.base, rarity: as.rarity, rawText: text.trim() }
  }
  return toItem(res.value)
}

/** An item the readers cannot make out, known only by its name and base: enough to try it on a build. */
export const bareItem = (raw: string, i: { name: string; base: string; rarity: string }): Item => ({
  name: i.name, base: i.base, rarity: i.rarity[0] + i.rarity.slice(1).toLowerCase(), itemLevel: Number(raw.match(/^Item Level: (\d+)/m)?.[1]) || null, quality: Number(raw.match(/^Quality[^:]*: \+?(\d+)/m)?.[1]) || null,
  corrupted: /^(?:Twice )?Corrupted$/m.test(raw), mirrored: /^Mirrored$/m.test(raw), unidentified: /^Unidentified$/m.test(raw), needsAdvanced: true, mods: [], unknown: [], tradeStats: [], rawText: raw,
})

function toItem(it: VendorItem): Item {
  const lines = plainLines(it.rawText)

  const mods = it.newMods.map((m): ItemMod => ({
    type: m.info.type,
    side: m.info.generation === 'prefix' || m.info.generation === 'suffix' ? m.info.generation : null,
    name: m.info.name ?? null, tier: m.info.tier ?? m.info.rank ?? null,
    lines: m.stats.map(s => ({
      averaged: s.translation.string.split('#').length > 2,
      text: lineText(lines, s.translation.string, s.roll?.value ?? null),
      value: s.roll?.value ?? null, min: s.roll?.min ?? null, max: s.roll?.max ?? null, quality: rollQuality(s.roll, s.stat.better),
    })),
  }))

  const tradeStats = it.statsByType.flatMap((s): TradeStat[] => {
    const id = (s.stat.trade.ids[s.type] ?? s.stat.trade.ids.explicit)?.[0]
    if (!id) return []
    const rolls = s.sources.flatMap(x => (x.contributes ? [x.contributes.value] : []))
    const sum = rolls.length ? rolls.reduce((a, b) => a + b, 0) : null
    const sign = s.stat.trade.inverted ? -1 : 1
    return [{ id, text: lineText(lines, s.stat.ref, sum), value: sum === null ? null : sum * sign, lowerIsBetter: s.stat.better * sign < 0 }]
  })

  return {
    name: it.info.name, base: it.info.unique?.base ?? it.info.name, rarity: it.rarity ?? (it.info.namespace === 'GEM' ? 'Gem' : 'Normal'),
    itemLevel: it.itemLevel ?? null, quality: it.quality ?? null, corrupted: !!it.isCorrupted, mirrored: !!it.isMirrored, unidentified: it.isUnidentified,
    needsAdvanced: !it.isUnidentified && ['Magic', 'Rare', 'Unique'].includes(it.rarity ?? '') && !/^\{ .+ \}$/m.test(it.rawText),
    mods, unknown: it.unknownModifiers.map(u => u.text), tradeStats, rawText: it.rawText,
  }
}

/** Opens GGG's own trade page with the filters filled in. The search runs there, in the browser: the hub sends nothing. */
export function tradeUrl(game: Game, league: string, item: Item, picked: Set<string>, minShare: number, category?: string) {
  const filters = item.tradeStats.filter(s => picked.has(s.id)).map(s => {
    if (s.value === null) return { id: s.id }
    const slack = Math.abs(s.value) * (1 - minShare)
    const bound = Math.round((s.lowerIsBetter ? s.value + slack : s.value - slack) * 10) / 10
    return { id: s.id, value: s.lowerIsBetter ? { max: bound } : { min: bound } }
  })
  const query: Record<string, unknown> = { status: { option: 'available' }, stats: [{ type: 'and', filters }] }
  if (item.rarity === 'Unique' && !item.unidentified) query.name = item.name
  if (category) query.filters = { type_filters: { filters: { category: { option: category }, rarity: { option: 'nonunique' } } } }
  else query.type = item.base
  return searchUrl(game, league, query)
}

export function externalLinks(game: Game, item: Item) {
  const text = encodeURIComponent(item.rawText), poe1 = game === 'poe1'
  const page = encodeURIComponent((item.rarity === 'Unique' ? item.name : item.base).replaceAll(' ', '_'))
  return [
    { label: 'Craft of Exile', url: `https://craftofexile.com/?game=${game}&eimport=${text}` },
    { label: 'FilterBlade', url: `https://filterblade.xyz/?game=${poe1 ? 'Poe1' : 'Poe2'}&importItem=${text}` },
    { label: poe1 ? 'PoEDB' : 'PoE2DB', url: `https://${poe1 ? 'poedb' : 'poe2db'}.tw/us/${page}` },
  ]
}

/** The name an item shows: the reader keeps the base as the name of a rare. */
export const titleOf = (i: Item) => (i.rarity === 'Rare' && i.name === i.base ? i.rawText.split(/\r?\n/).map(l => l.trim()).find((_, k, l) => /^Rarity:/.test(l[k - 1] ?? '')) ?? i.name : i.name)
