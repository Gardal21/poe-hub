import { describe, expect, it } from 'vitest'
import { isCrowd, names, readCrowd } from '../server/crowd.ts'
import { withCrowd } from '../server/refs.ts'
import type { BuildItem } from '../shared/types.ts'

const known = new Set(['Headhunter', 'Pragmatism', 'Birth of Fury'])
const want = [{ name: 'Pragmatism', share: 0.62 }, { name: 'Headhunter', share: 0.081 }, { name: 'Birth of Fury', share: 0.03 }]

describe('the page of poe.ninja copied by hand', () => {
  it.each([
    ['on the same line', 'Items\nPragmatism 62%\nHeadhunter 8.1%\nBirth of Fury\t3%\nRare Ring 90%'],
    ['on the next line', '1,240 characters\nItems\nPragmatism\n62%\nHeadhunter\n8,1%\nBirth of Fury\n3%\nKeystones\nIron Reflexes\n12%'],
    ['on the line before', 'Items\n62%\nPragmatism\n8.1%\nHeadhunter\n3%\nBirth of Fury\n'],
    ['after a head count', 'Pragmatism\n(769)\n62%\nHeadhunter\n100\n8.1%\nBirth of Fury\n37\n3%'],
  ])('finds the percentages %s', (_, text) => {
    expect(isCrowd(text)).toBe(true)
    expect(names(text)).toEqual(expect.arrayContaining([...known]))
    expect(readCrowd(text, known).list).toEqual(want)
  })
  it('tells how many they are only when the page does', () => {
    expect(readCrowd('Pragmatism 62%', known).n).toBe(null)
    // the whole league and those left by the filters
    expect(readCrowd('248,332 characters\nPragmatism 62%\n1.240 characters', known).n).toBe(1240)
  })
  it('does not take codes and links for a page', () => {
    expect(isCrowd('https://pobb.in/abc https://pobb.in/def')).toBe(false)
    expect(isCrowd('eNrtPWtz2zaynzO_gqOZ3rR3Yos')).toBe(false)
  })
  it('counts the crowd with the single builds, and only for uniques', () => {
    const item = { name: 'x' } as BuildItem, u = (name: string, share: number, slot: string) => ({ name, share, slot, raw: name, item })
    const slots = withCrowd({ Ring: { rare: 0.5, uniques: [{ name: 'Mark', n: 1 }], mods: [{ name: '+# to Life', n: 2 }], types: [] } }, 2, 98, [u('Mark', 0.5, 'Ring 1'), u('Doom', 0.1, 'Ring 1'), u('Belted', 0.9, 'Belt')])
    expect(slots.Ring.uniques.map(x => [x.name, x.n, x.raw])).toEqual([['Mark', 50, 'Mark'], ['Doom', 10, 'Doom']])
    expect(slots.Ring.mods).toEqual([{ name: '+# to Life', n: 2 }])
    expect(slots.Ring.rare).toBeCloseTo((0.5 * 2 + 0.7 * 98) / 100)
    expect(slots.Belt).toMatchObject({ uniques: [{ name: 'Belted', n: 88 }] })
  })
})
