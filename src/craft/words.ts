import type { CraftMethod, CraftState, Game, MethodStep } from '../../shared/types.ts'
import { num, short } from '../lib.ts'
export { brief, odds } from '../../shared/affixes.ts'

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
export const share = (p: number) => `${num(p * 100)}%`
export const times = (n: number) => (n < 0.095 ? 'di rado' : n < 0.95 ? `${one.format(n)} volte` : n < 1.05 ? '1 volta' : `${n < 20 ? one.format(n) : short(Math.round(n))} volte`)
/** Small sums in the base currency, large ones in divines. */
export const money = (unit: string, div: number | null) => (n: number | null) => (n === null ? 'prezzo mancante' : div && n >= div ? `${short(n / div)} div` : `${num(n)} ${unit}`)

/** "Omen of Dextral Annulment" is "Dextral Annulment" to everybody. */
export const nick = (name: string) => name.replace(/^(Omen|Orb) of (the )?/, '').replace(/ Orb$/, '').replace(/ (con|su|with|on) .*$/, '')
/** A method in one line: its tools in the order they come. */
export const title = (m: CraftMethod) => m.steps.slice(0, 3).map(s => (s.parts.length > 1 && s.label.includes(' + ') ? s.label.split(' + ').map(nick).join(' + ') : s.label.includes(',') ? s.label.split(',')[0] : nick(s.label))).join(' → ') + (m.steps.length > 3 ? ' → …' : '')
/** Where an outcome of a step leads, in words. */
export function leads(t: MethodStep['then'][number], here: number): { text: string; tone: 'up' | 'down' | '' } {
  if (t.kind === 'done') return { text: 'esce quello che vuoi: finito', tone: 'up' }
  if (t.kind === 'lost') return { text: `va via un mod buono (${t.mods!.join(' o ')}): fermati`, tone: 'down' }
  if (t.kind === 'stuck') return { text: 'il posto resta preso per sempre da un mod che non vuoi', tone: 'down' }
  if (t.kind === 'stop') return { text: 'non esce, e da lì non conviene insistere: i mod buoni ci sono ancora', tone: '' }
  return { text: t.step === here ? 'non esce: riprova' : t.step > here ? `vai al passo ${t.step + 1}` : `torna al passo ${t.step + 1}`, tone: '' }
}
/** What the item looks like when a step comes up: only what tells it from the others. */
export function situation(s: CraftState, names: string[], sides: ('Prefix' | 'Suffix')[], most: number): string {
  const count = (side: 'Prefix' | 'Suffix') => [...s.good, ...s.bad].filter(i => sides[i] === side).length + (side === 'Prefix' ? s.prefixes : s.suffixes), free = [most - count('Prefix'), most - count('Suffix')]
  const go = [s.prefixes && `${s.prefixes} ${s.prefixes > 1 ? 'prefissi' : 'prefisso'}`, s.suffixes && `${s.suffixes} ${s.suffixes > 1 ? 'suffissi' : 'suffisso'}`].filter(Boolean).join(' e ')
  return [go && `${go} da togliere`, s.bad.length && `${join(s.bad.map(i => names[i]))} di tier basso`, (free[0] || free[1]) && s.rarity === 2 && `posto libero tra i ${[free[0] && 'prefissi', free[1] && 'suffissi'].filter(Boolean).join(' e i ')}`].filter(Boolean).join(', ')
}
