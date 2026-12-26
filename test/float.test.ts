import { describe, expect, it } from 'vitest'
import type { CraftMethod, CraftRoute, CraftState, Market } from '../shared/types.ts'
import { stepsOfMethod, stepsOfRoute } from '../src/float/follow.ts'
import { rowOf } from '../src/float/look.ts'
import { moved, tidy } from '../src/float/taste.ts'

const state = (x: Partial<CraftState>): CraftState => ({ rarity: 2, good: [], bad: [], prefixes: 0, suffixes: 0, fractured: [], ...x } as CraftState)
const money = (n: number | null) => `${n} ex`

describe('the window over the game', () => {
  it('opens with every panel, and as it was left', () => {
    expect(tidy(null)).toMatchObject({ order: ['item', 'craft', 'next', 'prices'], off: [], text: 100, auto: true })
    expect(tidy({ order: ['prices', 'item'], off: ['craft'], text: 85, w: 500 })).toMatchObject({ order: ['prices', 'item', 'craft', 'next'], off: ['craft'], text: 85, w: 500 })
  })
  it('survives what another version kept', () => {
    expect(tidy({ order: ['gone', 'next', 'next'] as never, off: 'x' as never, text: 900 })).toMatchObject({ order: ['next', 'item', 'craft', 'prices'], off: [], text: 140 })
  })
  it('puts a panel where another one is, up and down', () => {
    expect(moved(['item', 'craft', 'next', 'prices'], 'prices', 'item')).toEqual(['prices', 'item', 'craft', 'next'])
    expect(moved(['item', 'craft', 'next', 'prices'], 'item', 'next')).toEqual(['craft', 'next', 'item', 'prices'])
    expect(moved(['item', 'craft'], 'item', 'item')).toEqual(['item', 'craft'])
  })
  it('knows the price of what is traded by the piece from the name under the rarity', () => {
    const market = { rows: [{ name: 'Orb of Annulment', price: 135 }] } as unknown as Market
    expect(rowOf('Item Class: Stackable Currency\r\nRarity: Currency\r\nOrb of Annulment\r\n--------\r\nStack Size: 1/20', market)?.price).toBe(135)
    expect(rowOf('Item Class: Rings\nRarity: Rare\nDire Loop\nSapphire Ring', market)).toBeUndefined()
    expect(rowOf('Orb of Annulment', market)).toBeUndefined()
  })
})

describe('a strategy followed one step at a time', () => {
  it('sends every outcome of a method to its step, to the end or to a stop', () => {
    const m = { steps: [
      { label: 'Perfect Exalted + Sinistral Exaltation', parts: [{ name: 'Perfect Exalted Orb' }, { name: 'Omen of Sinistral Exaltation' }], cost: 750, state: state({}), why: [{ kind: 'aim', text: 'Solo prefissi.' }], then: [{ kind: 'done', step: -1, chance: .2 }, { kind: 'step', step: 1, chance: .8 }] },
      { label: 'Orb of Annulment', parts: [{ name: 'Orb of Annulment' }], cost: 135, state: state({ prefixes: 1 }), why: [], then: [{ kind: 'step', step: 0, chance: .5 }, { kind: 'lost', step: -1, chance: .5, mods: ['Life'] }] },
    ] } as unknown as CraftMethod
    const [one, two] = stepsOfMethod(m, ['Fire Damage'], ['Prefix'], 3, money)
    expect(one).toMatchObject({ title: 'Perfect Exalted + Sinistral Exaltation', icons: ['Omen of Sinistral Exaltation', 'Perfect Exalted Orb'], when: '', cost: '750 ex' })
    expect(one.then.map(o => [o.to, o.tone])).toEqual([[-1, 'up'], [1, '']])
    expect(two.when).toContain('1 prefisso da togliere')
    expect(two.then.map(o => [o.to, o.tone])).toEqual([[0, ''], [null, 'down']])
  })
  it('starts a whole strategy from the white base', () => {
    const r = { steps: [
      { id: 'base', name: 'Base nuova', parts: [{ name: 'base' }], cost: 1, when: [{ state: state({ rarity: 0 }), share: 1 }], then: [{ step: 1, chance: 1, state: state({ rarity: 0 }), similar: false }] },
      { id: 'alch', name: 'Orb of Alchemy', parts: [{ name: 'Orb of Alchemy' }], cost: 2, when: [{ state: state({ rarity: 0 }), share: 1 }], then: [{ step: -1, chance: .1, state: state({ end: 'done' }), similar: false }, { step: 0, chance: .9, state: state({ prefixes: 3, suffixes: 1 }), similar: true }] },
    ] } as unknown as CraftRoute
    const [one, two] = stepsOfRoute(r, ['Life'], 'poe2', 'Sapphire Ring', money)
    expect(one).toMatchObject({ title: 'Base nuova (Sapphire Ring)', base: 'Sapphire Ring', icons: [], when: 'Base bianca' })
    expect(two.then.map(o => [o.to, o.where])).toEqual([[-1, 'finito'], [0, 'passo 1']])
    expect(two.then[1].text).toMatch(/o simile$/)
  })
})
