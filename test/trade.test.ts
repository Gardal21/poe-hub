import fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { Game } from '../shared/types.ts'
import { family, kindOf } from '../shared/slots.ts'
import { alike, habits, type Study } from '../server/refs.ts'
import { searchable } from '../server/tradeids.ts'
import { gemTradeUrl, uniqueTradeUrl, wishUrl } from '../src/trade.ts'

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
    expect(queryOf(uniqueTradeUrl('poe1', 'L', 'The Taming', 'Prismatic Ring')).query).toMatchObject({ name: 'The Taming', type: 'Prismatic Ring' })
    expect(queryOf(gemTradeUrl('poe1', 'L', 'Multistrike', true)!).query.type).toBe('Multistrike Support')
    expect(gemTradeUrl('poe2', 'L', 'Multistrike', true)).toBeNull()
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
