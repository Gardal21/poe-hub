import { describe, expect, it } from 'vitest'
import { DAY, DIVINE, HOUR, registry } from '../server/config.ts'
import { isNewPublicLeague, priceHour, wantedHours } from '../server/exchange.ts'
import { BadRequest } from '../server/errors.ts'
import { listStrategies, remove, saveSession, saveStrategy, totals } from '../server/farming.ts'
import { around, median, outlook, regulars } from '../server/market.ts'

const m = (a: string, qa: number, b: string, qb: number, league = 'L') => ({ league, market_pair: [a, b] as [string, string], volume_traded: { [a]: qa, [b]: qb } })
const cfg = { base: { id: 'chaos', label: 'c' }, refs: ['div'] }

describe('priceHour', () => {
  it('weights by volume across reference currencies', () => {
    const p = priceHour([m('chaos', 1000, 'div', 5), m('x', 10, 'chaos', 300), m('div', 1, 'x', 10)], 'L', cfg)
    expect(p.get('div')).toEqual({ qty: 6 - 1 + 0, val: 1000 })
    expect(p.get('x')).toEqual({ qty: 20, val: 500 }) // 300c + 1 div at 200c, for 20 pieces
  })
  it('ignores other leagues, untraded markets and pairs without a reference', () => {
    expect(priceHour([m('x', 1, 'chaos', 5, 'other'), m('y', 0, 'chaos', 0), m('y', 3, 'z', 4)], 'L', cfg).size).toBe(0)
  })
})

describe('wantedHours', () => {
  const lg = (id: string, start: string) => ({ id, name: id, patch: null, start })
  const old = lg('old', '2026-01-01T00:00:00Z'), cur = lg('cur', '2026-02-01T00:00:00Z')
  const now = Date.parse('2026-02-11T00:30:00Z') / 1000
  const { live, archive } = wantedHours([old, cur], cur, now)
  it('is hourly for three days, then every six hours, and never includes the running hour', () => {
    expect(live[0]).toBe(Date.parse('2026-02-10T23:00:00Z') / 1000)
    expect(live.filter(h => h > live[0] - 3 * DAY)).toHaveLength(72)
    expect(live.filter(h => h <= live[0] - 3 * DAY).every(h => h % (6 * HOUR) === 0)).toBe(true)
  })
  it('takes one hour a day from past leagues and stops at the next one', () => {
    expect(archive).toHaveLength(31)
  })
})

it('spots only new public leagues', () => {
  const c = registry.poe2
  expect(isNewPublicLeague('Nuova Lega', 900, c)).toBe(true)
  for (const id of ['HC Nuova Lega', 'Amici (PL123)', 'Standard', c.current]) expect(isNewPublicLeague(id, 900, c)).toBe(false)
  expect(isNewPublicLeague('Nuova Lega', 5, c)).toBe(false)
})

describe('outlook', () => {
  const days = (f: (d: number) => number) => new Map(Array.from({ length: 30 }, (_, i) => [i + 1, { qty: 1, val: f(i + 1) }]))
  const league = (x: (d: number) => number) => new Map([[DIVINE, days(() => 100)], ['x', days(x)]])
  it('takes the median move across leagues', () => {
    const o = outlook([league(d => (d > 10 ? 20 : 10)), league(() => 10), league(d => (d > 10 ? 15 : 10))], 'x', 5)!
    expect(o.leagues).toBe(3)
    expect(o.base).toBeCloseTo(0.5)
    expect(o.div).toBeCloseTo(0.5)
  })
  it('stays silent with a single league', () => expect(outlook([league(() => 1)], 'x', 5)).toBeNull())
  it('averages neighbouring days and handles gaps', () => {
    expect(around(new Map([[4, { qty: 1, val: 10 }], [6, { qty: 3, val: 10 }]]), 5)).toBe(5)
    expect(around(undefined, 5)).toBeNull()
    expect(median([3, 1, 2, 10])).toBe(2.5)
  })
})

it('counts only items traded on several days as part of a league', () => {
  const d = (n: number) => new Map(Array.from({ length: n }, (_, i) => [i + 1, { qty: 1, val: 1 }]))
  expect([...regulars(new Map([['stabile', d(5)], ['raro', d(1)]]), 5)]).toEqual(['stabile'])
})

describe('farming', () => {
  it('stores a session with its prices and totals', () => {
    const { id } = saveStrategy({ game: 'poe1', name: 'Essenze' })
    saveSession({ strategyId: id, minutes: 60, maps: 10, entries: [{ kind: 'cost', name: 'Scarab', qty: 10, unit: 2 }, { kind: 'loot', name: 'Essence', qty: 30, unit: 4 }] }, 200)
    const [s] = listStrategies('poe1')
    expect(s.sessions[0]).toMatchObject({ cost: 20, loot: 120, divPrice: 200, league: registry.poe1.current })
    expect(listStrategies('poe2')).toEqual([])
    remove('strategies', id)
    expect(listStrategies('poe1')).toEqual([])
  })
  it('rejects bad input', () => {
    expect(() => saveStrategy({ game: 'poe3', name: 'x' })).toThrow(BadRequest)
    expect(() => saveStrategy({ game: 'poe1', name: ' ' })).toThrow('obbligatorio')
    expect(() => saveStrategy({ game: 'poe1', name: 'x', link: 'javascript:alert(1)' })).toThrow('http')
    const { id } = saveStrategy({ game: 'poe1', name: 'x' })
    expect(() => saveSession({ strategyId: id, minutes: 0, entries: [] }, 200)).toThrow('Minuti')
    expect(() => saveSession({ strategyId: id, minutes: 5, entries: [] }, null)).toThrow('divine')
  })
  it('sums costs and loot', () => expect(totals([])).toEqual({ cost: 0, loot: 0 }))
})
