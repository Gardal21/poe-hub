import type { Game } from './types.ts'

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
/** The class of an item as the game writes it. */
export const className = (type: string) => typeOf(type)?.[0] ?? ({ Jewel: 'Jewels', Charm: 'Charms', Flask: 'Flasks' }[type] ?? type)
