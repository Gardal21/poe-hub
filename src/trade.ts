import type { Game, ModWorth, TradeMod } from '../shared/types.ts'
import { tradeCategory } from './gametext.ts'

// Links to GGG's own trade page with the search already filled in. The search runs there, in the browser: the hub sends nothing.

export function searchUrl(game: Game, league: string, query: object, sort: Record<string, 'asc' | 'desc'> = { price: 'asc' }) {
  const root = game === 'poe1' ? 'https://www.pathofexile.com/trade/search/' : 'https://www.pathofexile.com/trade2/search/poe2/'
  return `${root}${encodeURIComponent(league)}?q=${encodeURIComponent(JSON.stringify({ query, sort }))}`
}

/** Instant buyout first, then sellers who are online. */
const status = { option: 'available' }
/** The site refuses searches that are too long. */
const MOST = 28

interface Filter { id: string; value?: { min?: number; max?: number; weight?: number }; disabled?: boolean }
interface Group { type: 'and' | 'count' | 'weight'; value?: { min: number }; filters: Filter[]; disabled?: boolean }
/** Modifiers where more is worse, or where it cannot be told: never asked for by how high they are. */
export const WORSE = /\b(?:reduced|less|slower|fewer|taken(?! from| as)|lose|requirements?|cannot|bathed|commanded|denoted|carved|commissioned|remembrancing|glorifying)\b/i
/** An item proposed is looked for with its own values, a tenth lower at most: enough room to see what is there. */
export const CLOSE = .9
const near = (v: number, ...like: number[]) => (Math.abs(v) >= 50 || like.every(Number.isInteger) ? Math.round(v) : Math.round(v * 100) / 100)

/**
 * What a search for a unique asks of each of its modifiers: `on` for those that tell one copy from another, `min` for how
 * high they have to be: `close` to the values of the copy proposed or, given a `share`, that much of the possible roll.
 * Where a copy has several modifiers at random, hardly any has them all: `least` of them will do.
 */
export function askedOf(mods: TradeMod[], share: number | null = null, close = CLOSE) {
  const random = mods.filter(m => m.pick).length, least = random > 2 ? Math.ceil(random / 2) : random
  const list = mods.filter(m => !m.base || m.pick || m.lo !== undefined).map(m => {
    const up = m.lo !== undefined && m.hi !== undefined && m.hi > Math.max(m.lo, 0) && !WORSE.test(m.text) && !m.ids[0].startsWith('skill')
    const low = share !== null ? m.lo! + (m.hi! - m.lo!) * share : Math.min(m.hi!, Math.max(m.lo!, m.value! - Math.abs(m.value!) * (1 - close)))
    const min = up && share !== 0 && Number.isFinite(low) ? near(low, m.lo!, m.hi!) : undefined
    return { mod: m, min, on: !!m.pick || min !== undefined, any: !!m.pick && least < random }
  }).sort((a, b) => Number(b.on) - Number(a.on))
  return { list, least }
}

const priced = (most?: number) => (most ? { trade_filters: { filters: { price: { option: 'divine', max: most } } } } : {})

/**
 * A unique with its modifiers already written in the search. Those that change from copy to copy ask for a roll as `askedOf`
 * says; those that every copy has are there but switched off, since they would leave nobody out.
 */
export function uniqueTradeUrl(game: Game, league: string, u: { name: string; base: string }, mods: TradeMod[] = [], share: number | null = null, most?: number, close = CLOSE) {
  const { list, least } = askedOf(mods, share, close), one: Group = { type: 'and', filters: [] }, some: Group = { type: 'count', value: { min: least }, filters: [] }, groups: Group[] = [one]
  for (const { mod, min, on, any } of list.slice(0, MOST)) {
    const filters = mod.ids.map(id => ({ id, ...(min !== undefined ? { value: { min } } : {}), ...(on ? {} : { disabled: true }) }))
    if (any) some.filters.push(...filters)
    // the site may know the same words by two numbers: either will do
    else if (filters.length === 1) one.filters.push(filters[0])
    else groups.push({ type: 'count', value: { min: 1 }, filters, ...(on ? {} : { disabled: true }) })
  }
  if (some.filters.length) groups.push(some)
  return searchUrl(game, league, { status, name: u.name, type: u.base.replace(/ \(.+\)$/, ''), stats: groups, ...(most ? { filters: priced(most) } : {}) })
}

/** Resistances and attributes come from several modifiers at once: the site's own totals count them all. */
const TOTAL: Record<number, string> = {
  3372524247: 'fire_resistance', 4220027924: 'cold_resistance', 1671376347: 'lightning_resistance', 2923486259: 'chaos_resistance',
  4080418644: 'strength', 3261801346: 'dexterity', 328541901: 'intelligence',
}
/** Already part of the totals: all elemental resistances, all attributes. */
const COUNTED = new Set([2901986750, 1379411836, 2897413282])

export interface Wish { type: string; chosen: number; mods: ModWorth[] }

/** How many of the modifiers proposed an item may do without: hardly any on sale has them all. */
export const MISSING = 2
/** What a search for a rare asks of the modifiers proposed: how high each, and how many of them have to be there, never less than half. */
export function wantedOf(mods: TradeMod[], close = CLOSE, missing = MISSING) {
  const list = mods.filter(m => !m.base).map(mod => ({ mod, min: mod.value !== undefined && mod.value > 0 && !WORSE.test(mod.text) ? near(mod.value * close, mod.value) || undefined : undefined }))
  return { list, least: Math.max(1, Math.ceil(list.length / 2), list.length - missing) }
}

const totalOf = (own: string) => { const total = TOTAL[Number(own.match(/\.stat_(\d+)$/)?.[1])]; return total ? `pseudo.pseudo_total_${total}` : own }
/** The points a result needs: those of the item proposed, for as many of its modifiers as have to be there. */
function worthOf(list: { mod: TradeMod }[], weights: Map<string, number>, least: number, close: number) {
  const all = list.reduce((sum, { mod }) => sum + Math.max(0, ...mod.ids.map(id => (weights.get(totalOf(id)) ?? 0) * (mod.value ?? 0))), 0)
  return Math.max(1, Math.floor((all || 100) * close * (list.length ? least / list.length : .5)))
}

/**
 * A search for rares ranked by what they do for this build: every modifier counts for what it is worth here. The modifiers
 * of the item proposed are written in it too, `close` to its values, and all but a few `missing` have to be there; altogether
 * a result has to be worth as much of the item proposed. Null when nothing can be searched for.
 */
export function wishUrl(game: Game, league: string, w: Wish, close = CLOSE, missing = MISSING, most?: number, mods: TradeMod[] = []) {
  const category = tradeCategory(w.type, game), weights = new Map<string, number>(), wanted = new Map<string, Filter>(), { list, least } = wantedOf(mods, close, missing)
  for (const { mod, min } of list) {
    for (const own of mod.ids) {
      const id = totalOf(own)
      if (!wanted.has(id)) wanted.set(id, { id, ...(min ? { value: { min } } : {}) })
    }
  }
  for (const m of w.mods) {
    if (!m.hash || !m.roll || m.gain <= 0 || COUNTED.has(m.hash)) continue
    const id = TOTAL[m.hash] ? `pseudo.pseudo_total_${TOTAL[m.hash]}` : `${/Exarch|Eater/.test(m.type) ? 'implicit' : 'explicit'}.stat_${m.hash}`
    // in points out of 100 for the ideal item, whatever the build's own scale
    const each = (m.gain / m.roll) * (100 / Math.max(w.chosen, .1))
    if (!weights.has(id) && Math.abs(each) >= .001) weights.set(id, Number(each.toPrecision(3)))
  }
  if (!category || !weights.size && !wanted.size) return null
  const stats: Group[] = []
  const counted = new Map([...weights].slice(0, MOST - wanted.size))
  if (counted.size) stats.push({ type: 'weight', value: { min: worthOf(list, counted, least, close) }, filters: [...counted].map(([id, weight]) => ({ id, value: { weight } })) })
  if (wanted.size) stats.push({ type: 'count', value: { min: least }, filters: [...wanted.values()] })
  const query = { status, stats, filters: { type_filters: { filters: { category: { option: category }, rarity: { option: 'nonunique' } } }, ...priced(most) } }
  return searchUrl(game, league, query, counted.size ? { 'statgroup.0': 'desc' } : undefined)
}

/** Gems by name. In PoE 2 they are cut from uncut ones, so there is nothing to look for. */
export const gemTradeUrl = (game: Game, league: string, name: string, support: boolean) =>
  game === 'poe2' ? null : searchUrl(game, league, { status, type: support && !name.endsWith(' Support') ? `${name} Support` : name, stats: [{ type: 'and', filters: [] }] })
