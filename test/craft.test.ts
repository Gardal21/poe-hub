import { describe, expect, it } from 'vitest'
import { chance, entries, fromLevel, planPoe1, planPoe2, series, spawnWeight, type CraftData, type Entry, type Roll, type Series } from '../server/craft.ts'

const e = (side: 0 | 1, group: string, weight: number, good = 0, want = -1, tags: string[] = []): Entry => ({ side, group, tags, weight, good, want })

/** Exact chance, by walking every possible sequence of draws. */
function exact(pool: Entry[], wants: number, r: Roll) {
  const limit = r.limit ?? 3
  const walk = (left: number, used: string[], count: number[], need: number, d: number): number => {
    if (need === 0) return 1
    if (left === 0) return 0
    const open = pool.filter(x => !used.includes(x.group) && count[x.side] < limit && (d > 0 || !r.first || r.first(x)))
    const all = open.reduce((n, x) => n + x.weight, 0)
    return open.reduce((p, x) => {
      const next = count.map((n, i) => n + (i === x.side ? 1 : 0))
      const hit = x.good > 0 ? x.good / all * walk(left - 1, [...used, x.group], next, need - 1, d + 1) : 0
      const miss = x.want < 0 ? x.weight / all * walk(left - 1, [...used, x.group], next, need, d + 1) : 0
      return p + hit + miss
    }, 0)
  }
  return walk(r.affixes, r.blocked ?? [], [...r.taken ?? [0, 0]], wants, 0)
}

describe('chance', () => {
  const pool = [e(0, 'life', 1000, 250, 0, ['life']), e(0, 'mana', 1000), e(0, 'es', 800), e(0, 'eva', 600), e(1, 'fire', 900, 100, 1, ['fire']), e(1, 'cold', 900, 0, -1, ['cold']), e(1, 'str', 500), e(1, 'dex', 500)]
  const cases: [string, Entry[], number, Roll][] = [
    ['four affixes', pool, 2, { affixes: 4 }],
    ['six affixes with a full side', pool, 2, { affixes: 6 }],
    ['first affix forced to a type', pool, 2, { affixes: 5, first: x => x.tags.includes('fire') }],
    ['one affix already given', pool.filter(x => x.group !== 'mana').concat(e(0, 'mana', 1000)), 2, { affixes: 3, blocked: ['mana'], taken: [1, 0] }],
    ['two wants on the same side', [...pool.slice(0, 1), e(0, 'mana', 1000, 30, 1), ...pool.slice(2, 4), e(1, 'x', 4000), e(1, 'y', 100)], 2, { affixes: 4 }],
    ['very rare target', [e(0, 'a', 1000, 1, 0), e(0, 'b', 1000), e(0, 'c', 1000), e(0, 'd', 1000), e(1, 'f', 1000, 1, 1), e(1, 'g', 1000), e(1, 'h', 1000)], 2, { affixes: 4 }],
  ]
  it.each(cases)('matches the exact value: %s', (_, p, wants, r) => {
    const real = exact(p, wants, r)
    expect(real).toBeGreaterThan(0)
    expect(Math.abs(chance(p, wants, { ...r, trials: 200_000 }) / real - 1)).toBeLessThan(0.02)
    expect(Math.abs(chance(p, wants, r) / real - 1)).toBeLessThan(0.06)
  })
  it('is certain when nothing else can roll, and impossible when there is no room', () => {
    expect(chance([e(0, 'a', 5, 5, 0)], 1, { affixes: 1 })).toBeCloseTo(1)
    expect(chance(pool, 2, { affixes: 1 })).toBe(0)
  })
})

const mod = (id: string, type: 'Prefix' | 'Suffix', group: string, level: number, keys: string[], weights: number[], extra = {}) =>
  ({ id, source: 'Item', type, affix: id, text: [`+(${level}-${level + 5}) ${group}`], level, group, stats: group, keys, weights, ...extra })
const mods = [
  mod('Life1', 'Prefix', 'life', 1, ['ring', 'default'], [1000, 0]), mod('Life2', 'Prefix', 'life', 40, ['ring', 'default'], [500, 0]), mod('Life3', 'Prefix', 'life', 80, ['ring', 'default'], [250, 0]),
  mod('Mana1', 'Prefix', 'mana', 1, ['ring', 'default'], [1000, 0]), mod('Fire1', 'Suffix', 'fire', 1, ['ring', 'default'], [1000, 0], { tags: ['fire'] }), mod('Cold1', 'Suffix', 'cold', 1, ['ring', 'default'], [1000, 0], { tags: ['cold'] }),
  mod('Bow1', 'Suffix', 'bow', 1, ['bow', 'default'], [1000, 0]),
]

describe('mod pool', () => {
  it('takes the weight of the first matching tag', () => {
    expect(spawnWeight({ keys: ['two_hand', 'weapon', 'default'], weights: [0, 700, 100] }, new Set(['weapon', 'two_hand', 'default']))).toBe(0)
    expect(spawnWeight({ keys: ['two_hand', 'weapon', 'default'], weights: [0, 700, 100] }, new Set(['weapon', 'default']))).toBe(700)
    expect(spawnWeight({ keys: ['weapon'], weights: [700], mulKeys: ['caster'], muls: [50] }, new Set(['weapon', 'caster']))).toBe(350)
    expect(spawnWeight({ keys: ['bow'], weights: [700] }, new Set(['ring']))).toBe(0)
  })
  it('groups tiers best first and respects item level', () => {
    const s = series(mods, new Set(['ring', 'default']), 60)
    expect(s.map(x => x.group).sort()).toEqual(['cold', 'fire', 'life', 'mana'])
    expect(s.find(x => x.group === 'life')!.tiers.map(t => t.id)).toEqual(['Life2', 'Life1'])
  })
  it('keeps the best tier when an orb asks for a higher level than exists', () => {
    const life = series(mods, new Set(['ring']), 100).find(x => x.group === 'life')! as Series
    expect(fromLevel(life, 50).map(t => t.id)).toEqual(['Life3'])
    expect(fromLevel(life, 90).map(t => t.id)).toEqual(['Life3'])
    expect(fromLevel(life, 0)).toHaveLength(3)
  })
})

describe('plans', () => {
  const data: CraftData = { version: '', bases: [], mods, essences: [{ name: 'Essence of Life', mods: { Ring: 'Life3' } }], bench: [] }
  const tags = new Set(['ring', 'default'])
  const target = (g: 'poe1' | 'poe2', ilvl = 84) => ({ g, base: { name: 'Ring', type: 'Ring', level: 1, tags: [...tags] }, tags, ilvl, data, list: series(mods, tags, ilvl) })
  const key = (id: string) => { const m = mods.find(x => x.id === id)!; return `${m.type}|${m.group}|${m.stats}` }
  const none = async () => []

  it('PoE 1: an essence that gives the only wanted mod is certain, and cost is price over chance', async () => {
    const plan = await planPoe1(target('poe1'), [{ key: key('Life3'), tier: 1 }], () => 2, none)
    expect(plan.find(m => m.name === 'Essence of Life')).toMatchObject({ chance: 1, cost: 2 })
    for (const m of plan.filter(x => !x.name.startsWith('Alteration'))) expect(m.cost).toBeCloseTo(m.each! / m.chance)
    expect(plan.map(m => m.cost)).toEqual(plan.map(m => m.cost).sort((a, b) => a! - b!))
  })
  it('PoE 1: a missing price is reported as unknown, never as zero', async () => {
    const plan = await planPoe1(target('poe1'), [{ key: key('Life3'), tier: 1 }], n => (n === 'Essence of Life' ? null : 1), none)
    expect(plan.at(-1)).toMatchObject({ name: 'Essence of Life', cost: null })
  })
  it('PoE 2: offers only the orbs that fit the item as it is', () => {
    const want = [{ key: key('Life3'), tier: 1 }]
    const names = (present: string[], filler: [number, number], w = want) => planPoe2(target('poe2'), w, present, filler, () => 1).map(o => o.name)
    expect(names([], [0, 0]).every(n => n.includes('Transmutation'))).toBe(true)
    expect(names([], [0, 1]).some(n => n === 'Orb of Augmentation')).toBe(true)
    expect(names([], [1, 0]).some(n => n.includes('Augmentation'))).toBe(false) // a magic item holds one prefix
    expect(names([], [1, 2]).filter(n => n.includes('Dextral'))).toEqual([]) // a suffix omen cannot give a prefix
    expect(names([key('Life3')], [1, 1])).toEqual([])
  })
  it('PoE 2: with equal weights the chance is the share of good tiers', () => {
    const [orb] = planPoe2({ ...target('poe2'), list: series(mods.map(m => ({ ...m, weights: [1, 0] })), tags, 84) }, [{ key: key('Life3'), tier: 2 }], [], [0, 0], () => 1).filter(o => o.name === 'Orb of Transmutation')
    expect(orb.chance).toBeCloseTo(2 / 6) // 2 of 3 life tiers, plus mana, fire, cold
  })
  it('entries keep the scale of fossils on both the weight and the wanted part', () => {
    const [life] = entries(target('poe1').list, [{ key: key('Life3'), tier: 1 }], () => 2)
    expect(life).toMatchObject({ weight: 3500, good: 500, want: 0 })
  })
})
