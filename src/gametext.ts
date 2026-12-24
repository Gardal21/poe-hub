import type { Game } from '../shared/types.ts'

/** Path of Building's item types: name of the class in game, category on the trade site. */
const TYPES: Record<string, [string, string]> = {
  Ring: ['Rings', 'accessory.ring'], Amulet: ['Amulets', 'accessory.amulet'], Belt: ['Belts', 'accessory.belt'], Quiver: ['Quivers', 'armour.quiver'],
  Helmet: ['Helmets', 'armour.helmet'], 'Body Armour': ['Body Armours', 'armour.chest'], Gloves: ['Gloves', 'armour.gloves'], Boots: ['Boots', 'armour.boots'],
  Shield: ['Shields', 'armour.shield'], 'Tower Shield': ['Tower Shields', 'armour.towershield'], 'Crest Shield': ['Crest Shields', 'armour.crestshield'], Targe: ['Targes', 'armour.targe'], Buckler: ['Bucklers', 'armour.buckler'],
  Focus: ['Foci', 'armour.focus'], Bow: ['Bows', 'weapon.bow'], Crossbow: ['Crossbows', 'weapon.crossbow'],
  Claw: ['Claws', 'weapon.claw'], Dagger: ['Daggers', 'weapon.dagger'], Wand: ['Wands', 'weapon.wand'], Sceptre: ['Sceptres', 'weapon.sceptre'],
  Staff: ['Staves', 'weapon.staff'], Quarterstaff: ['Quarterstaves', 'weapon.warstaff'], Spear: ['Spears', 'weapon.spear'], Flail: ['Flails', 'weapon.flail'], Talisman: ['Talismans', 'weapon.talisman'], Trap: ['Traps', 'weapon.trap'],
  'One Handed Axe': ['One Hand Axes', 'weapon.oneaxe'], 'Two Handed Axe': ['Two Hand Axes', 'weapon.twoaxe'],
  'One Handed Mace': ['One Hand Maces', 'weapon.onemace'], 'Two Handed Mace': ['Two Hand Maces', 'weapon.twomace'],
  'One Handed Sword': ['One Hand Swords', 'weapon.onesword'], 'Two Handed Sword': ['Two Hand Swords', 'weapon.twosword'],
}
const typeOf = (t: string) => TYPES[t] ?? TYPES[t.replace(/^(One|Two) Hand /, '$1 Handed ')]
export const tradeCategory = (type: string, game?: Game) => (type === 'Jewel' ? (game === 'poe1' ? 'jewel.base' : 'jewel') : typeOf(type)?.[1])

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
    `Item Class: ${typeOf(i.type)?.[0] ?? i.type}`, 'Rarity: Rare', 'Obiettivo', i.base.replace(/ \(.+\)$/, ''), '--------', ...(i.quality ? ['Quality: +20% (augmented)', '--------'] : []), `Item Level: ${i.ilvl}`, '--------',
    ...(i.implicit?.length ? ['{ Implicit Modifier }', ...i.implicit.map(l => `${withRolls(l, share)} (implicit)`), '--------'] : []),
    ...i.mods.flatMap(m => [`{ ${m.type} Modifier "${m.affix}" (Tier: ${m.tier}) }`, ...m.lines.map(l => withRolls(l, share))]), '',
  ].join('\n')
}
