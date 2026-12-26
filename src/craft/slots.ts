import type { CraftItem, CraftMod, CraftPool, CraftSeries, Game } from '../../shared/types.ts'

export type SideName = 'Prefix' | 'Suffix'
/**
 * One of the places of an item. `keep`: the modifier stays; `up`: the same one, but better; `swap`: another in its place;
 * `loose`: it may go; `free`: nothing there yet; `new`: nothing there and something wanted; `fixed`: fractured, for ever.
 */
export interface Slot { id: string; side: SideName; kind: 'keep' | 'up' | 'swap' | 'loose' | 'free' | 'new' | 'fixed'; mod?: CraftMod; /** place among the modifiers of the item */ at?: number; want?: CraftSeries; tier?: number }

/** The six places of an item with what is wanted in each. `place` remembers which modifier each new one was chosen for. */
export function slotsOf(item: CraftItem, wants: Map<string, number>, pool: CraftPool, place: Map<string, string>): Slot[] {
  return (['Prefix', 'Suffix'] as const).flatMap(side => {
    const mods = item.mods.map((m, at) => ({ m, at })).filter(x => x.m.side === side), series = [...wants.keys()].flatMap(k => pool.list.find(s => s.key === k && s.side === side) ?? [])
    const slots: Slot[] = mods.map(({ m, at }): Slot => {
      // a crafted modifier is not one of the table, but it can still be the wanted one
      const same = series.find(s => s.key === m.key || s.group === m.group), tier = same && wants.get(same.key)!, base = { id: m.key, side, mod: m, at }
      if (!same) return { ...base, kind: m.fractured ? 'fixed' : 'loose' }
      return { ...base, want: same, tier, kind: m.fractured ? 'fixed' : same.key !== m.key ? 'swap' : !m.tier || m.tier <= tier! ? 'keep' : 'up' }
    })
    for (let i = slots.length; i < pool.most; i++) slots.push({ id: `${side}-${i}`, side, kind: 'free' })
    const put = (s: Slot, x: CraftSeries) => { s.want = x; s.tier = wants.get(x.key); s.kind = s.mod ? 'swap' : 'new' }
    const left = series.filter(s => !slots.some(x => x.want === s)), open = (s: Slot) => s.kind === 'free' || s.kind === 'loose'
    const rest = left.filter(x => { const s = slots.find(y => y.id === place.get(x.key) && open(y)); if (s) put(s, x); return !s })
    for (const x of rest) { const s = slots.find(y => y.kind === 'free') ?? slots.find(y => y.kind === 'loose'); if (s) put(s, x) }
    return slots
  })
}

/** Where the next modifier can go: the rule everybody uses to aim at a side. */
export function rule(item: CraftItem, most: number, game: Game): string {
  if (item.rarity !== 2) return ''
  const [p, s] = (['Prefix', 'Suffix'] as const).map(x => item.mods.filter(m => m.side === x).length >= most)
  if (p && s) return 'È pieno da entrambi i lati: prima deve andare via un mod, e quello nuovo va per forza dallo stesso lato.'
  if (p || s) return `${p ? 'Prefissi' : 'Suffissi'} pieni: il prossimo mod va per forza tra i ${p ? 'suffissi' : 'prefissi'}.`
  return game === 'poe2' ? 'C\'è posto da entrambi i lati: per mirare usa un omen Sinistral (prefissi) o Dextral (suffissi), oppure riempi prima l\'altro lato.' : 'C\'è posto da entrambi i lati: per mirare riempi prima l\'altro lato, anche con un mod del banco.'
}
