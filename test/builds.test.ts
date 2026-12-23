import { describe, expect, it } from 'vitest'
import { gameText, withRolls } from '../src/gametext.ts'
import { code, xml } from './engine-suite.ts'
import { addBuild, anointName, checkXml, decode } from '../server/builds.ts'


describe('build codes', () => {
  it('reads a code, even split over lines', () => {
    const c = code(xml('poe1'))
    expect(decode(`${c.slice(0, 50)}\n ${c.slice(50)}\n`)).toBe(xml('poe1'))
  })
  it('explains what is wrong', () => {
    expect(() => decode('non un codice')).toThrow('Codice non valido')
    expect(() => checkXml('poe1', '<html>')).toThrow('non è un codice')
    expect(() => checkXml('poe2', xml('poe1'))).toThrow('build di PoE 1')
  })
  it('never opens a file outside the Path of Building folders', async () => {
    await expect(addBuild({ game: 'poe1', file: 'C:\\Windows\\win.ini' })).rejects.toThrow('file non trovato')
  })
  it('names oils and emotions as the exchange does', () => {
    const traded = ['Ancient Liquid Fear', 'Concentrated Liquid Fear', 'Black Oil']
    expect([anointName('BlackOil', traded), anointName('Fear', traded), anointName('Nuovo', traded)]).toEqual(['Black Oil', 'Concentrated Liquid Fear', 'Nuovo'])
  })
})

describe('ideal item text', () => {
  it('writes rolls the way the game does', () => {
    expect(withRolls('Adds (10-20) to (30-40) Damage', 0.5)).toBe('Adds 15(10-20) to 35(30-40) Damage')
    expect(withRolls('Regenerate (32.1-48) Life', 0)).toBe('Regenerate 32.1(32.1-48) Life')
    expect(gameText('poe1', { type: 'Ring', base: 'Two-Toned (A/B)', ilvl: 84, mods: [{ type: 'Prefix', affix: 'X', tier: 1, lines: ['+(1-3) to Y'] }] })).toContain('Item Class: Rings\nRarity: Rare\nObiettivo\nTwo-Toned\n')
  })
})
