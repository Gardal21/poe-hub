import fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { Game, TradeLine } from '../shared/types.ts'
import { family, kindOf } from '../shared/slots.ts'
import { alike, habits, type Study } from '../server/refs.ts'
import { searchable, tradeFor, tradeMods } from '../server/tradeids.ts'
import { askedOf, gemTradeUrl, uniqueTradeUrl, wishUrl } from '../src/trade.ts'

const queryOf = (url: string) => JSON.parse(new URL(url).searchParams.get('q')!)
const mod = (hash: number, roll: number, gain: number, type = 'Prefix') => ({ type, text: '', tier: 1, tiers: 8, hash, roll, gain })

describe('trade links', () => {
  it('ranks rares by what they do for the build', () => {
    const q = queryOf(wishUrl('poe2', 'Lega di prova', { type: 'Ring', chosen: 20, mods: [mod(3372524247, 40, 8, 'Suffix'), mod(3299347043, 100, 10), mod(2901986750, 15, 9), mod(123, 0, 5), mod(124, 10, -1)] }, .6, 5)!)
    expect(q.sort).toEqual({ 'statgroup.0': 'desc' })
    // resistances as totals, whatever they come from; what is worth nothing or cannot be searched stays out
    expect(q.query.stats).toEqual([{ type: 'weight', value: { min: 60 }, filters: [{ id: 'pseudo.pseudo_total_fire_resistance', value: { weight: 1 } }, { id: 'explicit.stat_3299347043', value: { weight: .5 } }] }])
    expect(q.query.filters.type_filters.filters).toEqual({ category: { option: 'accessory.ring' }, rarity: { option: 'nonunique' } })
    expect(q.query.filters.trade_filters.filters.price).toEqual({ option: 'divine', max: 5 })
  })
  it('never makes a search too long, and none without something to look for', () => {
    const many = Array.from({ length: 60 }, (_, i) => mod(i + 1, 10, 5))
    expect(queryOf(wishUrl('poe1', 'L', { type: 'Jewel', chosen: 20, mods: many })!).query.stats[0].filters.length).toBeLessThan(30)
    expect(wishUrl('poe1', 'L', { type: 'Ring', chosen: 20, mods: [] })).toBeNull()
  })
  it('uses totals the site knows', () => {
    for (const g of ['poe1', 'poe2'] as Game[]) {
      const known = fs.readFileSync(new URL(`../public/vendor-data/${g === 'poe1' ? 'apt' : 'ee2'}/data/en/stats.ndjson`, import.meta.url), 'utf8')
      const url = wishUrl(g, 'L', { type: 'Belt', chosen: 10, mods: [3372524247, 4220027924, 1671376347, 2923486259, 4080418644, 3261801346, 328541901].map(h => mod(h, 10, 1)) })!
      const ids = queryOf(url).query.stats[0].filters.map((f: { id: string }) => f.id)
      expect(ids).toHaveLength(7)
      expect(ids.filter((id: string) => !known.includes(`"${id}"`))).toEqual([])
    }
  })
  it('leaves out what the site cannot look for', () => {
    // physical damage on a weapon, called otherwise by the site; an unknown number; an implicit; a plain modifier
    const mods = [mod(1805374733, 75, 10), mod(1, 5, 5), mod(1509134228, 5, 5, 'Exarch'), mod(3299347043, 100, 10)]
    searchable('poe1', mods)
    searchable('poe1', mods)
    expect(mods.map(m => m.hash)).toEqual([1509134228, undefined, 1509134228, 3299347043])
  })
  it('finds uniques and gems by name', () => {
    expect(queryOf(uniqueTradeUrl('poe1', 'L', { name: 'The Taming', base: 'Prismatic Ring' })).query).toMatchObject({ name: 'The Taming', type: 'Prismatic Ring' })
    expect(queryOf(gemTradeUrl('poe1', 'L', 'Multistrike', true)!).query.type).toBe('Multistrike Support')
    expect(gemTradeUrl('poe2', 'L', 'Multistrike', true)).toBeNull()
  })
})

// the list of the trade site comes with Path of Building
const engine = (g: Game) => new URL(`../engine/${g}/src/Data/TradeSiteStats.lua`, import.meta.url)
describe.skipIf(!fs.existsSync(engine('poe2')) || !fs.existsSync(engine('poe1')))('modifiers in the words of the trade site', () => {
  const listed = (g: Game) => new Set([...fs.readFileSync(engine(g), 'utf8').matchAll(/\["id"\] = "([^"]+)"/g)].map(m => m[1]))
  const line = (text: string, lo?: string, hi?: string, more: Partial<TradeLine> = {}): TradeLine => ({ text, lo, hi, kind: 'explicit', ...more })
  const ids = (g: Game, lines: TradeLine[], gear?: 'weapon' | 'armour' | 'other') => tradeMods(g, lines, gear).map(m => m.ids.join(' '))

  it('finds the number of a line, whatever is written in it', () => {
    expect(ids('poe2', [line('+15% to all Elemental Resistances'), line('Adds 174 to 483 Fire Damage'), line('+2 Charm Slot'), line('Grants Skill: Level 11 Blazing Vortex')], 'armour'))
      .toEqual(['explicit.stat_2901986750', 'explicit.stat_709508406', 'explicit.stat_554899692', 'skill.blazing_vortex'])
    // on two lines; one the site does not have
    expect(tradeMods('poe2', [line('Ignites inflicted with this Weapon Spread to other'), line('Enemies that stay within 2 metres for 0.5 seconds'), line('Nothing the site has ever heard of')]).map(m => m.text))
      .toEqual(['Ignites inflicted with this Weapon Spread to other / Enemies that stay within 2 metres for 0.5 seconds'])
  })
  it('tells what is on the item itself from what is not', () => {
    const [own, all] = [ids('poe2', [line('16% increased Attack Speed')], 'weapon'), ids('poe2', [line('16% increased Attack Speed')], 'other')]
    expect(own).toHaveLength(1)
    expect(own).not.toEqual(all)
    // an item kept from before says nothing about it: either will do
    expect(ids('poe2', [line('16% increased Attack Speed')])).toEqual([`${own[0]} ${all[0]}`])
  })
  it('keeps the range a roll can have', () => {
    expect(tradeMods('poe2', [line('Adds 174 to 483 Fire Damage', 'Adds 136 to 465 Fire Damage', 'Adds 212 to 500 Fire Damage')])[0]).toMatchObject({ value: 328.5, lo: 300.5, hi: 356 })
    // the site writes it the other way round: the sign follows
    expect(tradeMods('poe2', [line('25% reduced Light Radius', '20% reduced Light Radius', '30% reduced Light Radius')])[0]).toMatchObject({ value: -25, lo: -20, hi: -30 })
  })
  it('only ever uses numbers the site has', () => {
    for (const g of ['poe1', 'poe2'] as Game[]) {
      const known = listed(g), texts = ['+50 to maximum Life', '+40% to Fire Resistance', '25% increased Movement Speed', '100% increased Energy Shield', '+30 to Strength', 'Avatar of Fire', '12% reduced Light Radius']
      const found = tradeMods(g, texts.map(t => line(t)), 'armour')
      expect(found.length).toBeGreaterThan(5)
      expect(found.flatMap(m => m.ids).filter(id => !known.has(id))).toEqual([])
    }
  })
  it('writes a unique with its rolls, and what never changes switched off', () => {
    const { mods } = tradeFor({ game: 'poe2', item: { rarity: 'UNIQUE', lines: [], gear: 'armour', trade: [
      line('230% increased Armour and Evasion', '200% increased Armour and Evasion', '260% increased Armour and Evasion'), line('+17% to Chaos Resistance'), line('Charms cannot be Used'),
      line('25% reduced Light Radius', '20% reduced Light Radius', '30% reduced Light Radius'),
    ] } })
    const [group] = queryOf(uniqueTradeUrl('poe2', 'L', { name: 'Pragmatism', base: 'Maji Platemail' }, mods, .5, 3)).query.stats
    expect(group.filters[0]).toEqual({ id: mods[0].ids[0], value: { min: 230 } })
    expect(group.filters.slice(1).every((f: { disabled?: boolean; value?: object }) => f.disabled && !f.value)).toBe(true)
    expect(group.filters).toHaveLength(4)
    // any roll will do: nothing is asked, all of it is there to be switched on
    expect(askedOf(mods, 0).list.some(x => x.on)).toBe(false)
  })
  it('asks for some of the random modifiers of a unique, not for all of them on one copy', () => {
    const pick = (n: number) => Array.from({ length: n }, (_, i) => ({ ids: [`explicit.stat_${i}`], text: `Mod ${i}`, pick: true }))
    const groups = (n: number) => JSON.parse(new URL(uniqueTradeUrl('poe2', 'L', { name: 'Grip of Kulemak', base: 'Abyssal Signet' }, pick(n))).searchParams.get('q')!).query.stats
    expect(groups(2)).toEqual([{ type: 'and', filters: [{ id: 'explicit.stat_0' }, { id: 'explicit.stat_1' }] }])
    expect(groups(5)[1]).toMatchObject({ type: 'count', value: { min: 3 } })
    expect(groups(5)[1].filters).toHaveLength(5)
  })
  it('adds up a modifier the item has twice, in the words too', () => {
    const twice = tradeMods('poe2', [{ text: 'Gain 10% of Damage as Extra Fire Damage' }, { text: 'Gain 10% of Damage as Extra Fire Damage' }])
    expect(twice.map(m => [m.text, m.value])).toEqual([['Gain 20% of Damage as Extra Fire Damage', 20]])
  })
  it('still asks for rolls on what was found before the hub kept them', () => {
    const { mods } = tradeFor({ game: 'poe2', item: { rarity: 'UNIQUE', lines: ['230% increased Armour and Evasion', 'Charms cannot be Used'] } })
    expect(askedOf(mods, .25).list.map(x => [x.on, x.min])).toEqual([[true, 207], [false, undefined]])
  })
  it('asks for the choice of a unique that comes in several kinds, by either number the site has for it', () => {
    const mods = [{ ids: ['explicit.stat_1', 'explicit.stat_2'], text: 'Avatar of Fire', pick: true }]
    expect(queryOf(uniqueTradeUrl('poe2', 'L', { name: 'X', base: 'Y' }, mods)).query.stats[1]).toEqual({ type: 'count', value: { min: 1 }, filters: [{ id: 'explicit.stat_1' }, { id: 'explicit.stat_2' }] })
  })
  it('writes the modifiers proposed for a rare next to what they are worth', () => {
    const mods = tradeMods('poe2', [line('+43% to Fire Resistance'), line('+150 to maximum Life'), line('+3 to Level of all Projectile Skills'), line('+20 to Spirit', undefined, undefined, { kind: 'implicit' })])
    const q = queryOf(wishUrl('poe2', 'L', { type: 'Amulet', chosen: 20, mods: [mod(3299347043, 100, 10)] }, .5, undefined, mods)!)
    expect(q.sort).toEqual({ 'statgroup.0': 'desc' })
    expect(q.query.stats[0].type).toBe('weight')
    // what the base has is not asked for; half of the three have to be there, from a tier or two below
    expect(q.query.stats[1]).toEqual({ type: 'count', value: { min: 1 }, filters: [{ id: 'pseudo.pseudo_total_fire_resistance', value: { min: 26 } }, { id: 'explicit.stat_3299347043', value: { min: 90 } }, { id: mods[2].ids[0], value: { min: 2 } }] })
  })
})

describe('what other players wear', () => {
  const item = (slot: string, name: string, rarity: string, lines: string[] = []) => ({ slot, type: 'Ring', raw: name, item: { name, base: 'Base', rarity, level: 1, lines } })
  const build = (skill: string, items: Study['items']): Study => ({ class: '', ascendancy: '', level: 90, skill, profile: { DPS: 1, TotalEHP: 1 }, items, gems: [{ name: skill, main: true }, { name: 'Fork', support: true }] })
  it('tells slots and modifiers apart, not hands or rolls', () => {
    expect([kindOf('Ring 2'), kindOf('Jewel 123'), kindOf('Weapon 2')]).toEqual(['Ring', 'Jewel', 'Weapon 2'])
    expect(family('+(36-41)% to Fire Resistance')).toBe(family('+39% to Fire Resistance'))
  })
  it('counts builds, not pieces', () => {
    const h = habits([build('Arc', [item('Ring 1', 'Foulborn Mark', 'UNIQUE'), item('Ring 2', 'Mark', 'UNIQUE')]), build('Arc', [item('Ring 1', 'Mark', 'UNIQUE'), item('Ring 2', 'Doom', 'RARE', ['+39% to Fire Resistance'])])])
    expect(h.Ring.uniques).toMatchObject([{ name: 'Mark', n: 2 }])
    expect(h.Ring.rare).toBe(.25)
    expect(h.Ring.mods).toEqual([{ name: '+#% to Fire Resistance', n: 1 }])
  })
  it('learns only from builds with the same skill', () => {
    expect(alike(build('Vaal Arc', []), 'Arc')).toBe(true)
    expect(alike(build('Fork', []), 'Arc')).toBe(false)
  })
})
