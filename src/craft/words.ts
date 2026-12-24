import type { CraftState, Game } from '../../shared/types.ts'
import { num, short } from '../lib.ts'

/** "+(41-45)% to Fire Resistance" is "Fire Resistance": enough to name a modifier in a sentence. */
export function brief(text: string[]) {
  const s = text.map(l => l.replace(/[+-]?\(?-?\d[\d.]*(?:-[\d.]+)?\)?%?/g, ' ').replace(/\s+/g, ' ').trim().replace(/^to (?=\S)/, '').replace(/^Adds to /, 'Adds ')).join(' e ')
  return s.charAt(0).toUpperCase() + s.slice(1)
}
const join = (list: string[]) => list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} e ${list.at(-1)}`
const RARITY = ['Bianco', 'Magico', 'Raro']
/** An item as the strategy sees it, in words. */
export function describe(s: CraftState, names: string[], game: Game): string {
  if (s.end) return s.end === 'done' ? 'Item finito' : 'Item da buttare'
  if (!s.rarity) return s.influenced ? 'Base bianca con l\'influenza' : 'Base bianca'
  const extra = [s.prefixes && `${s.prefixes} ${s.prefixes > 1 ? 'prefissi' : 'prefisso'}`, s.suffixes && `${s.suffixes} ${s.suffixes > 1 ? 'suffissi' : 'suffisso'}`].filter(Boolean) as string[]
  const out = [s.good.length ? `con ${join(s.good.map(i => names[i]))}` : 'senza i mod che vuoi']
  if (s.bad.length) out.push(`${join(s.bad.map(i => names[i]))} di tier troppo basso`)
  if (extra.length) out.push(`${join(extra)} che non ${s.prefixes + s.suffixes > 1 ? 'servono' : 'serve'}`)
  const lost = (what: 'prefix' | 'suffix', one: string, more: string) => { const n = s.fractured.filter(x => x === what).length; return n ? [n > 1 ? `${n} ${more}` : `un ${one}`] : [] }, stuck = [...lost('prefix', 'prefisso', 'prefissi'), ...lost('suffix', 'suffisso', 'suffissi')], firm = s.fractured.filter(x => typeof x === 'number').map(i => names[i as number])
  if (firm.length) out.push(`${join(firm)} ${firm.length > 1 ? 'fratturati' : 'fratturato'}`)
  if (stuck.length) out.push(`${stuck.length > 1 || /^\d/.test(stuck[0]) ? 'fratturati' : 'fratturato'} ${join(stuck)} che non ${stuck.length > 1 || /^\d/.test(stuck[0]) ? 'servono' : 'serve'}`)
  // which one is the special modifier matters only when it is not a wanted one: those are known by name
  if (typeof s.special === 'string') out.push(`di cui un ${s.special === 'prefix' ? 'prefisso' : 'suffisso'} ${game === 'poe2' ? 'dissacrato' : 'svelato'}`)
  if (s.influenced) out.push('già con l\'influenza')
  return `${RARITY[s.rarity]} ${out.join(', ')}`
}
const one = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 1 })
export const odds = (p: number) => (p > 0.9995 ? 'sicuro' : p >= 0.01 ? `${one.format(p * 100)}%` : p > 0 ? `1 su ${short(Math.round(1 / p))}` : 'mai')
export const share = (p: number) => `${num(p * 100)}%`
export const times = (n: number) => (n < 0.095 ? 'di rado' : n < 0.95 ? `${one.format(n)} volte` : n < 1.05 ? '1 volta' : `${n < 20 ? one.format(n) : short(Math.round(n))} volte`)
/** Small sums in the base currency, large ones in divines. */
export const money = (unit: string, div: number | null) => (n: number | null) => (n === null ? 'prezzo mancante' : div && n >= div ? `${short(n / div)} div` : `${num(n)} ${unit}`)
