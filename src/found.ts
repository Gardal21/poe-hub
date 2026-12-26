import type { BuildItem, Compared, FoundItem, Game, Gap, SlotChange, Target } from '../shared/types.ts'
import { api, num } from './lib.ts'

// Items found around, on the trade site above all: read from whatever was copied, then set against the gear worn and the target.

/** Text that has an item in it, whether copied in the game or selected on the trade site. */
export const looksLikeItem = (t: string) => /^(?:Item Class|Rarity):/m.test(t) || /Item Level\s*:/i.test(t)
export const readItems = (game: Game, text: string, base?: string) => api<{ items: FoundItem[] }>('/item/read', { game, text, base }).then(r => r.items)
export const NOTHING = 'Qui non trovo nessun item. Sul trade seleziona tutto il riquadro, dal nome fino all\'ultimo mod, poi copia. Il sito e il gioco devono essere in inglese.'

/** `at` is the slot where it does most; `reach` how much of the target piece's improvement it gives there, `lacks` what it leaves missing. */
export interface Ranked extends FoundItem { item?: BuildItem; at?: SlotChange; reach: number | null; lacks: string[]; why?: string }
type Ask = (params: { slot?: string; items: { raw: string; slot?: string }[] }) => Promise<{ list: Compared[] }>

/** How much of the target piece's improvement an item gives, on strength alone. */
export const reachOf = (s?: SlotChange | null, best?: SlotChange | null) => (s && best && best.strength >= 1 ? s.strength / best.strength : null)
const list = (g?: Gap[]) => (Array.isArray(g) ? g : [])
/** What the build lacks with this item and not with the target piece; without one, what this item breaks. */
export const lacksOf = (s?: SlotChange | null, best?: SlotChange | null) => (!s ? [] : !best ? s.problems : list(s.gaps).filter(g => g.n > (list(best.gaps).find(x => x.k === g.k)?.n ?? 0) + .5).map(g => g.text))

/** The items in order, from the one that does most for the build. */
export async function weigh(ask: Ask, items: FoundItem[], goal: Target | null, slot?: string): Promise<Ranked[]> {
  const { list: tried } = await ask({ slot, items: items.map(i => ({ raw: i.raw, slot })) })
  const at = tried.map(c => (c.slots ?? []).reduce<SlotChange | undefined>((a, s) => (!a || s.strength > a.strength ? s : a), undefined))
  const wanted = (goal?.items ?? []).filter(g => !g.own && !g.moved && at.some(s => s?.slot === g.slot)), top = new Map<string, SlotChange>()
  if (wanted.length) (await ask({ slot, items: wanted.map(g => ({ raw: g.raw, slot: g.slot })) })).list.forEach((c, i) => { const s = c.slots?.[0]; if (s) top.set(wanted[i].slot, s) })
  return items.map((f, i): Ranked => {
    const s = at[i], best = s && top.get(s.slot)
    return { ...f, item: tried[i].item, at: s, reach: reachOf(s, best), lacks: lacksOf(s, best), why: s ? undefined : tried[i].error ?? (slot ? 'non va in questo slot' : 'la build non può equipaggiarlo') }
  }).sort((a, b) => (b.at?.strength ?? -1e9) - (a.at?.strength ?? -1e9))
}

/** In a few words, against what is worn and against the target. */
export function verdict(r: Ranked): string {
  if (!r.at) return r.why ?? ''
  if (r.at.strength < -.5) return 'peggio di quello che hai'
  if (r.at.strength <= .5) return 'come quello che hai'
  if (r.reach === null) return 'meglio di quello che hai'
  return r.reach > 1.02 ? 'meglio anche del BiS suggerito' : r.reach > .85 ? 'quasi come il BiS suggerito' : `fa il ${Math.round(r.reach * 100)}% del salto del BiS`
}
/** "mancano 10 Str, 15 Dex": the word once. */
export const together = (lacks: string[]) => lacks.map((t, i, l) => (t.startsWith('mancano ') && l.findIndex(x => x.startsWith('mancano ')) < i ? t.slice(8) : t)).join(', ')
/** "Ma mancano 10 Str, 15 Dex": what to find elsewhere before wearing it; nothing for an item not worth it. */
export const butText = (r: Ranked) => (!r.lacks.length || !r.at || r.at.strength <= .5 ? '' : `Ma ${together(r.lacks)}`)
export const priceText = (p: FoundItem['price']) => (!p ? '' : p.div === null ? p.text : / Divine Orb$/.test(p.text) ? `${num(p.div)} div` : `${p.text} (${num(p.div)} div)`)
