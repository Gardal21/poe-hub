// What somebody made of the window over the game: its panels, their order, its size.
export const PANELS = { item: 'Item', craft: 'Crafting', next: 'Prossimo upgrade', prices: 'Prezzi' }
export type PanelId = keyof typeof PANELS
const IDS = Object.keys(PANELS) as PanelId[]
export interface Taste { w: number; h: number; x: number; y: number; /** size of the text, in percent */ text: number; order: PanelId[]; off: PanelId[]; shut: PanelId[]; /** to read what was copied as soon as the window is clicked */ auto: boolean }
const START: Taste = { w: 380, h: 600, x: 40, y: 80, text: 100, order: IDS, off: [], shut: [], auto: true }
/** What is kept may come from another version: panels gone are dropped, new ones go last. */
export function tidy(kept: Partial<Taste> | null): Taste {
  const t = { ...START, ...kept }, known = (l: PanelId[]) => [...new Set(Array.isArray(l) ? l : [])].filter(x => IDS.includes(x))
  return { ...t, text: Math.min(140, Math.max(70, Number(t.text) || 100)), order: [...known(t.order), ...IDS.filter(x => !known(t.order).includes(x))], off: known(t.off), shut: known(t.shut) }
}
/** The panels with one of them where another one is. */
export function moved(order: PanelId[], id: PanelId, to: PanelId): PanelId[] {
  const at = order.indexOf(to), rest = order.filter(x => x !== id)
  return id === to || at < 0 ? order : [...rest.slice(0, at), id, ...rest.slice(at)]
}
