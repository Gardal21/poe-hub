import fs from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { ROOT } from '../server/config.ts'
import { readItems } from '../server/readitem.ts'
import { butText, lacksOf, looksLikeItem, priceText, reachOf, verdict, type Ranked } from '../src/found.ts'
import { parseItem } from '../src/parsers/index.ts'
import type { Game, SlotChange } from '../shared/types.ts'
import { BOW_POE2, RING_POE2 } from './items.ts'

// the readers of the browser load their tables over HTTP: here from disk
beforeAll(() => { globalThis.fetch = (async (url: string) => new Response(new Uint8Array(fs.readFileSync(new URL(url))))) as typeof fetch })

const has = (g: Game) => fs.existsSync(path.join(ROOT, 'engine', g, 'src', 'Data', 'TradeSiteStats.lua'))
const read = (text: string, base?: string, game: Game = 'poe2') => readItems({ game, text, base }).items
/** The lines of a section of the item written again, by what they have in common. */
const lines = (raw: string) => raw.split('\n').filter(l => l && !/^-+$/.test(l))

const RING = `Foe Whorl
Sapphire Ring
Item Level: 82
Requires: Level 65
+26% to Cold Resistance
P5
Adds 5 to 11 Physical Damage to Attacks
P2
+110 to maximum Life
S1
+32 to Dexterity
Exact Price:
5×Divine Orb
Fee: 2,150×Gold
Listed 3 hours ago
somebody#1234
Direct Whisper`

describe.skipIf(!has('poe2'))('an item selected on the trade site', () => {
  it('is written the way the game does, without price, seller and buttons', async () => {
    const [i, ...more] = read(RING)
    expect(more).toEqual([])
    expect(i).toMatchObject({ name: 'Foe Whorl', base: 'Sapphire Ring', rarity: 'RARE', price: { text: '5 Divine Orb', div: 5 }, unknown: [] })
    expect(lines(i.raw)).toEqual(['Item Class: Rings', 'Rarity: Rare', 'Foe Whorl', 'Sapphire Ring', 'Item Level: 82', '+26% to Cold Resistance (implicit)', 'Adds 5 to 11 Physical Damage to Attacks', '+110 to maximum Life', '+32 to Dexterity'])
    expect(await parseItem('poe2', i.raw)).toMatchObject({ base: 'Sapphire Ring', itemLevel: 82 })
  })
  it('does not take the tier beside a modifier for a part of its number', () => {
    const [i] = read('Dread Twist\tSapphire Ring\nItem Level: 80\nS218% increased Cast Speed\nS2+38% to Fire Resistance[36—40]\nP3 +95 to maximum Life [90–99]\nS1012% increased Rarity of Items found\n+30(28-33) to Dexterity\nCorrupted')
    expect(lines(i.raw).slice(5)).toEqual(['18% increased Cast Speed', '+38% to Fire Resistance', '+95 to maximum Life', '12% increased Rarity of Items found', '+30 to Dexterity', 'Corrupted'])
  })
  it('knows the runes from the modifiers, and how many they are', () => {
    const bow = (rune: string) => read(`Oblivion Strike\nFanatic Bow\nBows\nQuality: +20%\nPhysical Damage: 120-201\nItem Level: 82\n${rune}162% increased Physical Damage\n16% increased Attack Speed`)[0].raw
    expect(bow('40% increased Physical Damage\n')).toMatch(/Sockets: S S \n[\s\S]*40% increased Physical Damage \(rune\)\n--------\n162% increased Physical Damage\n/)
    expect(bow('')).not.toMatch(/Sockets|\(rune\)/)
    expect(bow('')).toContain('Quality: +20% (augmented)')
  })
  it('tells uniques and magic items, also when name and base run together', () => {
    const [xoph, magic] = read("Xoph's BloodAmber Amulet\nItem Level: 70\n+13 to Strength\n15% increased maximum Life\n+75% to Fire Resistance\nAvatar of Fire\nChilled Sapphire Ring of the Fox\nItem Level: 40\n+22% to Cold Resistance\n+12 to Dexterity")
    expect(xoph).toMatchObject({ name: "Xoph's Blood", base: 'Amber Amulet', rarity: 'UNIQUE' })
    expect(magic).toMatchObject({ name: 'Chilled Sapphire Ring of the Fox', base: 'Sapphire Ring', rarity: 'MAGIC' })
  })
  it('takes every result of a page, and nothing of its filters', () => {
    const page = `Search Items...\nWeapon Filters\nItem Level\nMin\n#% increased Physical Damage\n+# to maximum Life\nSearch\n56 matched\n${RING}\nDoom Loop\nIron Ring\nItem Level: 12\nAdds 1 to 4 Physical Damage to Attacks\n+22 to maximum Mana\n1×Divine Orb\nSapphire Ring\nItem Level: 10\n+20% to Cold Resistance\n1×Divine Orb`
    // the last one is a normal item: nothing to judge
    expect(read(page).map(i => [i.name, i.price?.div])).toEqual([['Foe Whorl', 5], ['Doom Loop', 1]])
  })
  it('puts loose modifiers on the base being looked at, and says what it did not understand', () => {
    const text = 'Adds 5 to 11 Physical Damage to Attacks\nQuesta riga non esiste nel gioco\n+110 to maximum Life'
    expect(read(text)).toEqual([])
    expect(read(text, 'Sapphire Ring')).toMatchObject([{ base: 'Sapphire Ring', unknown: ['Questa riga non esiste nel gioco'] }])
  })
  it('leaves an item copied in the game as it is', () => {
    expect(read(`${BOW_POE2}\n\n${RING_POE2}`).map(i => i.raw)).toEqual([BOW_POE2.trim(), RING_POE2.trim()])
    expect(read('ciao, questo non è un item')).toEqual([])
  })
})

describe.skipIf(!has('poe1'))('the same in the first game', () => {
  it('reads name, base, implicit and price', () => {
    const [i] = read('Gale Knuckle\nTwo-Stone Ring\nItem Level: 84\nRequires Level 60\n+14% to Fire and Cold Resistances\n+78 to maximum Life\n+41% to Lightning Resistance\nExact Price:\n2×Divine Orb', undefined, 'poe1')
    expect(i).toMatchObject({ name: 'Gale Knuckle', base: 'Two-Stone Ring', rarity: 'RARE', price: { div: 2 } })
    expect(i.raw).toContain('+14% to Fire and Cold Resistances (implicit)')
  })
})

describe('the verdict on something found', () => {
  const at = (strength: number, gaps: [string, number][] = [], problems: string[] = []) => ({ slot: 'Ring 1', strength, problems, gaps: gaps.map(([k, n]) => ({ k, n, text: `mancano ${n} ${k}` })) }) as unknown as SlotChange
  const say = (s: SlotChange, best: SlotChange | null) => verdict({ at: s, reach: reachOf(s, best) } as Ranked)
  it('goes by how strong the item is, and tells apart what is missing', () => {
    const best = at(30, [['Str', 4]])
    expect(say(at(27, [['Dex', 15]]), best)).toBe('quasi come il BiS suggerito')
    expect(lacksOf(at(27, [['Dex', 15], ['Str', 4]]), best)).toEqual(['mancano 15 Dex'])
    expect(say(at(33), best)).toBe('meglio anche del BiS suggerito')
    expect(say(at(12), best)).toBe('fa il 40% del salto del BiS')
    expect(say(at(-3), best)).toBe('peggio di quello che hai')
    expect(say(at(5), null)).toBe('meglio di quello che hai')
    expect([butText({ at: at(9), lacks: ['resistenza fuoco a 60%', 'mancano 10 Str', 'mancano 15 Dex'] } as unknown as Ranked), butText({ at: at(-9), lacks: ['mancano 10 Str'] } as unknown as Ranked)]).toEqual(['Ma resistenza fuoco a 60%, mancano 10 Str, 15 Dex', ''])
    expect(lacksOf(at(5, [['Dex', 15]], ['mancano 15 Dex']), null)).toEqual(['mancano 15 Dex'])
  })
  it('writes the price in divine orbs, and spots an item among other texts', () => {
    expect([priceText({ text: '5 Divine Orb', div: 5 }), priceText({ text: '30 Exalted Orb', div: .083 }), priceText(undefined)]).toEqual(['5 div', '30 Exalted Orb (0,083 div)', ''])
    expect([looksLikeItem(RING), looksLikeItem('Item Class: Rings\nRarity: Rare'), looksLikeItem('due righe\nqualsiasi')]).toEqual([true, true, false])
  })
})
