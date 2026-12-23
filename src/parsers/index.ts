import type { Game } from '../../shared/types.ts'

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

export async function parseItem(game: Game, text: string): Promise<Item> {
  const res = (await parser(game)).parseClipboard(text.trim() + '\n')
  if (!res.isOk()) throw new Error('Testo non riconosciuto. Copia l\'item dal gioco in inglese con Ctrl+Alt+C e incollalo qui.')
  const it = res.value, lines = plainLines(it.rawText)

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
  const query: Record<string, unknown> = { status: { option: 'online' }, stats: [{ type: 'and', filters }] }
  if (item.rarity === 'Unique' && !item.unidentified) query.name = item.name
  if (category) query.filters = { type_filters: { filters: { category: { option: category }, rarity: { option: 'nonunique' } } } }
  else query.type = item.base
  return searchUrl(game, league, query)
}

function searchUrl(game: Game, league: string, query: object) {
  const root = game === 'poe1' ? 'https://www.pathofexile.com/trade/search/' : 'https://www.pathofexile.com/trade2/search/poe2/'
  return `${root}${encodeURIComponent(league)}?q=${encodeURIComponent(JSON.stringify({ query, sort: { price: 'asc' } }))}`
}

export const uniqueTradeUrl = (game: Game, league: string, name: string, base: string) =>
  searchUrl(game, league, { status: { option: 'online' }, name, type: base, stats: [{ type: 'and', filters: [] }] })

export function externalLinks(game: Game, item: Item) {
  const text = encodeURIComponent(item.rawText), poe1 = game === 'poe1'
  const page = encodeURIComponent((item.rarity === 'Unique' ? item.name : item.base).replaceAll(' ', '_'))
  return [
    { label: 'Craft of Exile', url: `https://craftofexile.com/?game=${game}&eimport=${text}` },
    { label: 'FilterBlade', url: `https://filterblade.xyz/?game=${poe1 ? 'Poe1' : 'Poe2'}&importItem=${text}` },
    { label: poe1 ? 'PoEDB' : 'PoE2DB', url: `https://${poe1 ? 'poedb' : 'poe2db'}.tw/us/${page}` },
  ]
}
