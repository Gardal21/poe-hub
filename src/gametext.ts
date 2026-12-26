import type { Game } from '../shared/types.ts'
import { className } from '../shared/classes.ts'
export { tradeCategory } from '../shared/classes.ts'

/** "(38-43)" becomes "40(38-43)", the way the game writes a roll; share 0 is the lowest roll. */
export function withRolls(line: string, share: number) {
  return line.replace(/\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g, (all, a: string, b: string) => {
    const digits = Math.max(...[a, b].map(n => n.split('.')[1]?.length ?? 0))
    return `${(Number(a) + (Number(b) - Number(a)) * share).toFixed(digits)}${all}`
  })
}

export interface TextMod { type: string; affix: string; tier: number; lines: string[] }
/** Writes an item the way the game copies it, so the item reader can turn it into a trade search. */
export function gameText(_: Game, i: { type: string; base: string; ilvl: number; mods: TextMod[]; implicit?: string[]; quality?: boolean }, share = 0.5) {
  return [
    `Item Class: ${className(i.type)}`, 'Rarity: Rare', 'Obiettivo', i.base.replace(/ \(.+\)$/, ''), '--------', ...(i.quality ? ['Quality: +20% (augmented)', '--------'] : []), `Item Level: ${i.ilvl}`, '--------',
    ...(i.implicit?.length ? ['{ Implicit Modifier }', ...i.implicit.map(l => `${withRolls(l, share)} (implicit)`), '--------'] : []),
    ...i.mods.flatMap(m => [`{ ${m.type} Modifier "${m.affix}" (Tier: ${m.tier}) }`, ...m.lines.map(l => withRolls(l, share))]), '',
  ].join('\n')
}
