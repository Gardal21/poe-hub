import type { CraftMethods, CraftPlan, Improve, ImproveStep } from '../../shared/types.ts'
import { num } from '../lib.ts'
import { title } from './words.ts'

/** What a step costs on average, in the currency of the game. */
export interface Price {
  /** null: something has no price, or there is no way to get there */
  cost: number | null
  /** the cheapest way starts from a new base */
  fresh?: boolean
  /** chance of getting there without losing a good modifier of the item in hand */
  safe?: number
  /** the tools, in the order they come */
  how?: string
  /** no way known */
  none?: boolean
}
/** One try on the item in hand, or the whole strategy when there is nothing on it to lose. */
export function priceOf(a: CraftMethods | CraftPlan): Price {
  if ('methods' in a) { const m = a.methods[0]; return m ? { cost: m.cost, safe: m.chance, how: title(m) } : { cost: null, none: true } }
  const best = a.routes[0]
  return best ? { cost: best.cost, fresh: best.steps[0]?.id === 'base', safe: best.safe, how: best.steps.find(s => s.id !== 'base')?.name } : { cost: null, none: true }
}
/** What one that ends well takes: the tries that fail are paid too. */
const real = (p: Price) => p.cost! / Math.max(.02, p.safe ?? 1)
/** What costs little and touches no modifier has its price already. */
export const partsPrice = (s: ImproveStep): Price | undefined => (!s.parts?.length ? undefined : { cost: s.parts.some(p => p.price === null) ? null : s.parts.reduce((n, p) => n + p.qty * p.price!, 0) })

/** Points gained for each divine; what costs next to nothing counts as a twentieth, or it would always come first. */
export const yieldOf = (score: number, cost: number, div: number) => score / (cost / div + .05)
/** The most convenient first; what has no price goes last, the biggest gain first. */
export function ranked(steps: ImproveStep[], prices: Record<string, Price>, div: number | null): ImproveStep[] {
  const y = (s: ImproveStep) => { const p = prices[s.id]; return p?.cost === null || p?.cost === undefined ? -1 / (1 + Math.max(0, s.gain.score)) : yieldOf(s.gain.score, real(p), div || 1) }
  return [...steps].sort((a, b) => y(b) - y(a))
}

/** Under this many points for each divine, and over this many divines, the money does more somewhere else. */
const POOR = .5, DEAR = 3
export const poor = (s: ImproveStep, p: Price | undefined, div: number | null) => !!p?.cost && !!div && real(p) / div > DEAR && s.gain.score / (real(p) / div) < POOR
const touch = (s: ImproveStep) => !s.wants && s.kind !== 'anoint'

/** One change after another. */
export const after = (a: number, b: number) => ((1 + a / 100) * (1 + b / 100) - 1) * 100
/** More likely to ruin the item than to finish it. */
export const risky = (p: Price | undefined) => p?.safe !== undefined && p.safe < .5

/** What to do with this item, all things considered: go on, stop here or look for another. */
export function verdict(i: Improve, prices: Record<string, Price>, o: { sure: boolean; /** what the player has on, and not another item */ worn?: boolean; frozen?: 'unico' | 'corrotto' | 'specchiato' | '' }): { tone: 'up' | 'warn' | ''; text: string } {
  const div = i.divPrice, craft = i.steps.filter(s => s.wants), light = i.steps.filter(touch), all = craft.find(s => s.kind === 'all')
  const best = Math.max(0, ...i.steps.map(s => s.gain.score)), far = i.goal ? best / i.goal.gain.score : null
  const end = !i.goal ? '' : far! >= .85 ? ' Portato in fondo arriva quasi al livello del BiS.' : far! < .5 ? ` Anche portato in fondo fa solo ${Math.round(far! * 100)}% del salto che farebbe il pezzo del BiS (${i.goal.name}).` : ` Portato in fondo fa ${Math.round(far! * 100)}% del salto che farebbe il pezzo del BiS (${i.goal.name}).`
  if (o.frozen === 'specchiato') return { tone: '', text: 'È specchiato: non si può più modificare.' }
  if (o.frozen === 'corrotto') return { tone: light.length ? 'up' : '', text: `È corrotto: non si crafta più.${light.length ? ' Puoi solo cambiare le rune.' : ' Così com\'è, non c\'è altro da fare.'}${i.goal ? end : ''}` }
  if (o.frozen === 'unico') return { tone: light.length ? 'up' : '', text: `Un unico non si crafta: puoi ritoccare solo valori, qualità e, in PoE 2, rune.${light.length ? '' : ' Per la tua build non c\'è un ritocco che cambi qualcosa.'}${i.goal ? end : ''}` }
  if (!o.worn && i.now.score + best < .5) return { tone: 'warn', text: 'Anche portato in fondo non batte quello che indossi: non spenderci niente.' }
  if (!i.steps.length) return { tone: 'up', text: `Per la tua build è già a posto: a questa spesa nessun cambio lo migliora.${end}` }
  if (!craft.length) return { tone: 'up', text: `I mod sono già a posto per questa spesa: restano solo i ritocchi.${end}` }
  if (!o.sure) return { tone: '', text: 'Calcolo quanto costa in media ogni cambio, compreso il rischio di perdere i mod buoni…' }
  const known = craft.filter(s => prices[s.id]?.cost), first = light.some(s => prices[s.id]?.cost) ? 'Fai i ritocchi, che costano poco e non rovinano niente, ma ' : ''
  const say = (s: string) => (first ? first + s : s.charAt(0).toUpperCase() + s.slice(1))
  if (!known.length) return { tone: 'warn', text: `${say('con i metodi che l\'hub conosce non arrivi ai mod che servono partendo da qui.')}${end}` }
  if (known.every(s => prices[s.id].fresh)) return { tone: 'warn', text: `${say('non spenderci altro in craft: per ognuno di questi cambi costa meno ripartire da una base nuova.')}${end}` }
  if (known.every(s => poor(s, prices[s.id], div))) {
    const s = ranked(known, prices, div)[0]
    return { tone: 'warn', text: `${say(`fermati qui con il craft: il cambio che rende di più costa in media ${num(prices[s.id].cost! / div!)} divine e dà poco. Con quei soldi migliori di più un altro slot, o ne trovi uno già fatto.`)}${end}` }
  }
  const top = ranked(known, prices, div)[0]
  if (risky(prices[top.id])) return { tone: 'warn', text: `${first ? 'Fai i ritocchi, che costano poco e non rovinano niente. ' : ''}Migliorarlo ancora conviene solo se accetti il rischio: il più delle volte l'item si rovina.${end}` }
  return { tone: 'up', text: `Vale la pena lavorarci: parti dal primo dell'elenco.${all && prices.all?.cost && !poor(all, prices.all, div) ? ' Se vuoi portarlo in fondo, guarda l\'ultima voce.' : ''}${end}` }
}
