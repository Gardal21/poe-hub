import type { Game, ModWorth } from '../shared/types.ts'
import { tradeCategory } from './gametext.ts'

// Links to GGG's own trade page with the search already filled in. The search runs there, in the browser: the hub sends nothing.

export function searchUrl(game: Game, league: string, query: object, sort: Record<string, 'asc' | 'desc'> = { price: 'asc' }) {
  const root = game === 'poe1' ? 'https://www.pathofexile.com/trade/search/' : 'https://www.pathofexile.com/trade2/search/poe2/'
  return `${root}${encodeURIComponent(league)}?q=${encodeURIComponent(JSON.stringify({ query, sort }))}`
}

/** Instant buyout first, then sellers who are online. */
const status = { option: 'available' }

export const uniqueTradeUrl = (game: Game, league: string, name: string, base: string) =>
  searchUrl(game, league, { status, name, type: base.replace(/ \(.+\)$/, ''), stats: [{ type: 'and', filters: [] }] })

/** Resistances and attributes come from several modifiers at once: the site's own totals count them all. */
const TOTAL: Record<number, string> = {
  3372524247: 'fire_resistance', 4220027924: 'cold_resistance', 1671376347: 'lightning_resistance', 2923486259: 'chaos_resistance',
  4080418644: 'strength', 3261801346: 'dexterity', 328541901: 'intelligence',
}
/** Already part of the totals: all elemental resistances, all attributes. */
const COUNTED = new Set([2901986750, 1379411836, 2897413282])
/** The site refuses searches that are too long. */
const MOST = 28

export interface Wish { type: string; chosen: number; mods: ModWorth[] }

/**
 * A search for rares ranked by what they do for this build: every modifier counts for what it is worth here, and `share`
 * says how close to the ideal item a result has to be. Null when nothing can be searched for.
 */
export function wishUrl(game: Game, league: string, w: Wish, share = .5, most?: number) {
  const category = tradeCategory(w.type, game), weights = new Map<string, number>()
  for (const m of w.mods) {
    if (!m.hash || !m.roll || m.gain <= 0 || COUNTED.has(m.hash)) continue
    const id = TOTAL[m.hash] ? `pseudo.pseudo_total_${TOTAL[m.hash]}` : `${/Exarch|Eater/.test(m.type) ? 'implicit' : 'explicit'}.stat_${m.hash}`
    // in points out of 100 for the ideal item, whatever the build's own scale
    const each = (m.gain / m.roll) * (100 / Math.max(w.chosen, .1))
    if (!weights.has(id) && Math.abs(each) >= .001) weights.set(id, Number(each.toPrecision(3)))
  }
  if (!category || !weights.size) return null
  const query = {
    status,
    stats: [{ type: 'weight', value: { min: Math.round(share * 100) }, filters: [...weights].slice(0, MOST).map(([id, weight]) => ({ id, value: { weight } })) }],
    filters: {
      type_filters: { filters: { category: { option: category }, rarity: { option: 'nonunique' } } },
      ...(most ? { trade_filters: { filters: { price: { option: 'divine', max: most } } } } : {}),
    },
  }
  return searchUrl(game, league, query, { 'statgroup.0': 'desc' })
}

/** Gems by name. In PoE 2 they are cut from uncut ones, so there is nothing to look for. */
export const gemTradeUrl = (game: Game, league: string, name: string, support: boolean) =>
  game === 'poe2' ? null : searchUrl(game, league, { status, type: support && !name.endsWith(' Support') ? `${name} Support` : name, stats: [{ type: 'and', filters: [] }] })
