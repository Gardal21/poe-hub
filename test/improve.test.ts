import { describe, expect, it } from 'vitest'
import type { CraftItem, CraftMod, CraftSeries, Gain, Improve, ImproveStep } from '../shared/types.ts'
import { catalysed, improveAffixes, polish, type BenchLine, type Judge } from '../server/improve.ts'
import { ranked, risky, verdict, type Price } from '../src/craft/advice.ts'

const series = (side: 'Prefix' | 'Suffix', group: string, tiers: [number, number][], source: CraftSeries['source'] = 'normal'): CraftSeries =>
  ({ key: `${side}|${group}`, side, group, source, tags: [], tiers: tiers.map(([a, b]) => ({ level: 1, affix: '', text: [`+(${a}-${b}) ${group}`] })), above: [] }) as unknown as CraftSeries
const LIST = [
  series('Prefix', 'life', [[90, 110], [60, 80], [20, 40]]), series('Prefix', 'mana', [[90, 110], [60, 80]]), series('Prefix', 'armour', [[90, 110]]), series('Prefix', 'damage', [[30, 40], [10, 20]]),
  series('Suffix', 'fire', [[40, 44], [30, 34]]), series('Suffix', 'cold', [[40, 44], [30, 34]]), series('Suffix', 'speed', [[10, 14], [6, 8]]), series('Suffix', 'light', [[10, 14]]),
  series('Suffix', 'abyss1', [[20, 24]], 'desecrated'), series('Suffix', 'abyss2', [[20, 24]], 'desecrated'),
]
const has = (side: 'Prefix' | 'Suffix', group: string, tier: number, value: number, extra: Partial<CraftMod> = {}): CraftMod => ({ key: `${side}|${group}`, side, group, tier, level: 1, affix: '', text: [`+${value} ${group}`], ...extra })
const rare = (...mods: CraftMod[]): CraftItem => ({ rarity: 2, mods })
/** Points for each unit of a line: the build this item is for. `broken`: what the item is missing without fire resistance. */
const WORTH: Record<string, number> = { life: .1, damage: .3, fire: .1, cold: .1, speed: .8, abyss1: .3, abyss2: .28 }
const points = (lines: string[]) => lines.reduce((n, l) => { const [, a, b, group] = l.match(/^\+\(?(\d+)(?:-(\d+)\))? (.+)$/)!; return n + (Number(a) + Number(b ?? a)) / 2 * (WORTH[group] ?? 0) }, 0)
const judgeOf = (item: CraftItem, needsFire = false): Judge => async versions => versions.map((v): Gain => {
  const score = points(v.lines!) - points(item.mods.flatMap(m => m.text)), short = needsFire && !v.lines!.some(l => l.endsWith('fire'))
  return { dps: score, ehp: 0, score, problems: short ? ['resistenza fuoco a 40%'] : [], diff: [] }
})
const look = (item: CraftItem, o: { tier?: number; needsFire?: boolean; bench?: BenchLine[] } = {}) => improveAffixes(item, LIST, 3, o.tier ?? 1, judgeOf(item, o.needsFire), o.bench)
const ids = (steps: ImproveStep[]) => steps.map(s => s.id)

describe('improving the modifiers of an item', () => {
  it('says what each modifier is worth and how many places are free', async () => {
    const r = await look(rare(has('Prefix', 'life', 1, 100), has('Prefix', 'mana', 1, 100), has('Suffix', 'speed', 2, 7)))
    expect(r.free).toEqual([1, 2])
    for (const [i, worth] of [10, 0, 5.6].entries()) expect(r.mods[i].score).toBeCloseTo(worth)
  })
  it('fills the empty places first, keeping what is useful and letting the rest go', async () => {
    const r = await look(rare(has('Prefix', 'life', 1, 100), has('Prefix', 'mana', 1, 100))), add = r.steps.filter(s => s.kind === 'add')
    expect(add[0]).toMatchObject({ id: 'add-Prefix|damage', takes: [] })
    expect(ids(add)).toContain('add-Suffix|speed')
    expect(add[0].wants!.map(w => w.key).sort()).toEqual(['Prefix|damage', 'Prefix|life'])
    expect(r.steps.some(s => s.kind === 'swap')).toBe(false)
  })
  it('puts the best one in place of the weakest where a side is full, and raises a low tier', async () => {
    const r = await look(rare(has('Suffix', 'light', 1, 12), has('Suffix', 'fire', 2, 34), has('Suffix', 'cold', 1, 42), has('Prefix', 'life', 3, 30)))
    expect(r.steps.filter(s => s.kind === 'swap')[0]).toMatchObject({ id: 'swap-Suffix|speed', takes: ['+12 light'] })
    expect(r.steps.find(s => s.id === 'tier-Prefix|life')!.gain.score).toBeCloseTo(7)
    expect(r.steps.find(s => s.id === 'tier-Suffix|fire')).toBeUndefined()
  })
  it('never asks for two desecrated modifiers, nor for one more where there is one already', async () => {
    const all = (await look(rare(has('Prefix', 'life', 1, 100)))).steps.find(s => s.kind === 'all')!
    expect(all.wants!.filter(w => w.key.includes('abyss'))).toHaveLength(1)
    const marked = await look(rare(has('Suffix', 'abyss2', 1, 22, { special: true }), has('Prefix', 'life', 1, 100)))
    expect(ids(marked.steps)).not.toContain('add-Suffix|abyss1')
  })
  it('leaves out what uncovers a resistance, whatever it gives', async () => {
    const item = rare(has('Suffix', 'fire', 2, 30), has('Suffix', 'cold', 1, 42), has('Suffix', 'abyss1', 1, 22))
    expect((await look(item, { needsFire: true })).steps.filter(s => s.kind === 'swap')).toEqual([])
    expect((await look(item)).steps.some(s => s.kind === 'swap' && s.takes[0] === '+30 fire')).toBe(true)
  })
  it('does not touch fractured modifiers', async () => {
    const r = await look(rare(has('Suffix', 'light', 1, 12, { fractured: true }), has('Suffix', 'fire', 1, 42), has('Suffix', 'cold', 1, 42)))
    expect(r.steps.every(s => !s.takes.includes('+12 light'))).toBe(true)
  })
  it('offers the bench where there is room, in place of what is crafted already', async () => {
    const bench: BenchLine[] = [{ side: 'Suffix', group: 'speed', text: ['+(6-8) speed'], cost: [['Chaos Orb', 2]] }, { side: 'Prefix', group: 'life', text: ['+(20-40) life'], cost: [['Chaos Orb', 1]] }]
    const life = has('Prefix', 'life', 1, 100), full = rare(life, has('Suffix', 'fire', 1, 42), has('Suffix', 'cold', 1, 42), has('Suffix', 'light', 0, 12, { crafted: true }))
    const free = (await look(rare(life), { bench })).steps.filter(s => s.kind === 'bench'), over = (await look(full, { bench })).steps.filter(s => s.kind === 'bench')
    expect(free).toMatchObject([{ gives: [{ side: 'Suffix', text: ['+(6-8) speed'] }], takes: [], parts: [{ name: 'Chaos Orb', qty: 2 }] }])
    expect(over).toMatchObject([{ takes: ['+12 light'], parts: [{ name: 'Orb of Scouring', qty: 1 }, { name: 'Chaos Orb', qty: 2 }] }])
    expect((await look(rare(life, has('Suffix', 'fire', 1, 42), has('Suffix', 'cold', 1, 42), has('Suffix', 'light', 1, 12)), { bench })).steps.some(s => s.kind === 'bench')).toBe(false)
  })
  it('knows the small touches', () => {
    expect(catalysed('+42 to maximum Life, 1.5% of Damage')).toBe('+50 to maximum Life, 1.8% of Damage')
    expect([polish('poe2', 'Wand'), polish('poe1', 'Wand'), polish('poe2', 'Helmet')]).toEqual(["Arcanist's Etcher", "Blacksmith's Whetstone", "Armourer's Scrap"])
  })
})

describe('what to do with an item', () => {
  const step = (id: string, score: number, craft = true): ImproveStep => ({ id, kind: craft ? 'add' : 'quality', gain: { dps: score, ehp: 0, score, problems: [], diff: [] }, gives: [], takes: [], ...(craft ? { wants: [{ key: id, tier: 1 }] } : {}) })
  const of = (steps: ImproveStep[], goal: Improve['goal'] = null, score = 0): Improve => ({ slot: 'Ring 1', slots: ['Ring 1'], mods: [], free: [0, 0], steps, goal, divPrice: 100, now: { dps: 0, ehp: 0, score } })
  const say = (steps: ImproveStep[], prices: Record<string, Price>) => verdict(of(steps), prices, { sure: true, worn: true }).text
  it('puts first what gives most for its price, and last what has none', () => {
    expect(ids(ranked([step('dear', 10), step('none', 20), step('cheap', 3)], { dear: { cost: 5000 }, none: { cost: null }, cheap: { cost: 50 } }, 100))).toEqual(['cheap', 'dear', 'none'])
  })
  it('says when to go on, when to stop and when to start from another base', () => {
    expect(say([step('a', 5)], { a: { cost: 100, safe: .9 } })).toMatch(/^Vale la pena/)
    expect(say([step('a', 5)], { a: { cost: 100, safe: .1 } })).toContain('il più delle volte l\'item si rovina')
    expect(say([step('a', 5)], { a: { cost: 5000, safe: .9 } })).toMatch(/^Fermati qui.*50/)
    expect(say([step('a', 5)], { a: { cost: 100, fresh: true } })).toContain('ripartire da una base nuova')
    expect(say([step('q', 1, false), step('a', 5)], { q: { cost: 1 }, a: { cost: null, none: true } })).toMatch(/^Fai i ritocchi/)
    expect(say([], {})).toContain('già a posto')
    expect([risky({ cost: 1, safe: .49 }), risky({ cost: 1 })]).toEqual([true, false])
  })
  it('says no to an item that would not beat the one worn even when finished', () => {
    const other = (score: number) => verdict(of([step('a', 5)], null, score), { a: { cost: 100, safe: .9 } }, { sure: true }).text
    expect(other(-12)).toContain('non batte quello che indossi')
    expect(other(-2)).toMatch(/^Vale la pena/)
  })
  it('knows what takes no crafting', () => {
    const frozen = (f: 'unico' | 'corrotto' | 'specchiato') => verdict(of([]), {}, { sure: true, frozen: f }).text
    expect([frozen('unico'), frozen('corrotto'), frozen('specchiato')]).toEqual([expect.stringContaining('Un unico non si crafta'), expect.stringContaining('corrotto'), expect.stringContaining('specchiato')])
  })
})
