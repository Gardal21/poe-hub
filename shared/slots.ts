/** Rings and jewels are interchangeable, the two hands are not. */
export const kindOf = (slot: string) => (slot.startsWith('Weapon') ? slot : slot.replace(/ \d+$/, ''))
/** The same modifier whatever its roll; engine.lua has the twin of this. */
export const family = (line: string) => line.replace(/\(-?[\d.]+--?[\d.]+\)/g, '#').replace(/\d+(?:\.\d+)?/g, '#')
export const isUnique = (i: { rarity: string }) => i.rarity === 'UNIQUE' || i.rarity === 'RELIC'
