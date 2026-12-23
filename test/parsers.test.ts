import fs from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { externalLinks, parseItem, rollQuality, tradeUrl } from '../src/parsers/index.ts'
import { BOW_POE2, RING_POE1, RING_POE1_SIMPLE, UNIQUE_POE1 } from './items.ts'

// The parsers load their tables over HTTP in the browser; here they read the same files from disk.
beforeAll(() => {
  globalThis.fetch = (async (url: string) => new Response(new Uint8Array(fs.readFileSync(new URL(url))))) as typeof fetch
})

describe('PoE 1', () => {
  it('reads tiers, ranges and roll quality', async () => {
    const i = await parseItem('poe1', RING_POE1)
    expect(i).toMatchObject({ base: 'Two-Stone Ring', rarity: 'Rare', itemLevel: 84, needsAdvanced: false, unknown: [] })
    const life = i.mods.find(m => m.side === 'prefix')!
    expect(life).toMatchObject({ name: 'Virile', tier: 3, lines: [{ text: '+66 to maximum Life', value: 66, min: 60, max: 69 }] })
    expect(life.lines[0].quality).toBeCloseTo(6 / 9)
    expect(i.mods.filter(m => m.side === 'suffix').map(m => m.tier)).toEqual([3, 5])
  })

  it('asks for the detailed copy when mods have no details', async () => {
    const i = await parseItem('poe1', RING_POE1_SIMPLE)
    expect(i).toMatchObject({ base: 'Two-Stone Ring', needsAdvanced: true, mods: [] })
  })

  it('searches uniques by name and keeps implicit and explicit life apart', async () => {
    const i = await parseItem('poe1', UNIQUE_POE1)
    expect(i).toMatchObject({ name: 'Headhunter', base: 'Leather Belt', corrupted: true, unknown: [] })
    const q = JSON.parse(new URL(tradeUrl('poe1', 'Covens', i, new Set(), 0.9)).searchParams.get('q')!)
    expect(q.query).toMatchObject({ name: 'Headhunter', type: 'Leather Belt' })
    expect(i.tradeStats.filter(s => s.text.includes('maximum Life')).map(s => s.value).sort()).toEqual([34, 57])
  })

  it('builds a link to the official trade page', async () => {
    const i = await parseItem('poe1', RING_POE1)
    const life = i.tradeStats.find(s => s.text.includes('maximum Life'))!
    const url = new URL(tradeUrl('poe1', 'Covens', i, new Set([life.id]), 0.9))
    expect(url.origin + url.pathname).toBe('https://www.pathofexile.com/trade/search/Covens')
    expect(JSON.parse(url.searchParams.get('q')!).query).toMatchObject({ type: 'Two-Stone Ring', stats: [{ filters: [{ id: life.id, value: { min: 59.4 } }] }] })
  })
})

describe('PoE 2', () => {
  it('reads a rare bow with a two-number mod', async () => {
    const i = await parseItem('poe2', BOW_POE2)
    expect(i).toMatchObject({ base: 'Rider Bow', rarity: 'Rare', itemLevel: 80, needsAdvanced: false, unknown: [] })
    expect(i.mods[0]).toMatchObject({ side: 'prefix', tier: 6 })
    expect(i.mods[0].lines[0]).toMatchObject({ text: 'Adds 12 to 21 Physical Damage', averaged: true, min: 15, max: 19.5 })
    expect(i.mods[1].lines[0]).toMatchObject({ text: '9% increased Attack Speed', value: 9, min: 8, max: 10, quality: 0.5 })
    expect(externalLinks('poe2', i)[2].url).toBe('https://poe2db.tw/us/Rider_Bow')
  })
})

it('rejects text that is not an item', async () => {
  await expect(parseItem('poe1', 'ciao')).rejects.toThrow('non riconosciuto')
})

it('flips roll quality when lower is better', () => {
  expect(rollQuality({ value: 10, min: 10, max: 20 }, -1)).toBe(1)
  expect(rollQuality({ value: 5, min: 5, max: 5 }, 1)).toBeNull()
})
