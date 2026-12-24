import { describe, expect, it } from 'vitest'
import type { CraftItem, Want } from '../shared/types.ts'
import { FRESH, Workshop, buildTarget, fromLevel, play, readItem, series, spawnWeight, weigh } from '../server/craft.ts'
import { benchCost, readWeights, weightKey, weightPage, type CraftData, type Fossil, type RawBase, type RawMod } from '../server/craftdata.ts'
import { GOAL, Space, junkLeft, random } from '../server/craftmath.ts'
import { Planner, checkItem, checkWants } from '../server/craftplan.ts'

const mod = (id: string, type: 'Prefix' | 'Suffix', group: string, level: number, weight: number, extra: Partial<RawMod> = {}): RawMod =>
  ({ id, source: 'Item', type, affix: id, text: [`+(${level}-${level + 5}) ${group}`], level, group, stats: group, keys: ['ring', 'default'], weights: [weight, 0], ...extra })
const mods = [
  mod('Life1', 'Prefix', 'life', 1, 1000), mod('Life2', 'Prefix', 'life', 40, 500), mod('Life3', 'Prefix', 'life', 80, 250),
  mod('Mana1', 'Prefix', 'mana', 1, 1000), mod('Es1', 'Prefix', 'es', 1, 800), mod('Eva1', 'Prefix', 'eva', 1, 600), mod('Arm1', 'Prefix', 'arm', 1, 600),
  mod('Fire1', 'Suffix', 'fire', 1, 700, { tags: ['fire'] }), mod('Fire2', 'Suffix', 'fire', 50, 300, { tags: ['fire'] }), mod('Cold1', 'Suffix', 'cold', 1, 1000, { tags: ['cold'] }), mod('Str1', 'Suffix', 'str', 1, 900), mod('Dex1', 'Suffix', 'dex', 1, 900),
  mod('Bow1', 'Suffix', 'bow', 1, 1000, { keys: ['bow', 'default'] }), mod('Tree1', 'Prefix', 'tree', 1, 5000, { keys: ['genesis_tree_ring', 'default'] }),
]
const base: RawBase = { name: 'Plain Ring', type: 'Ring', level: 1, tags: ['ring', 'default'] }
const data: CraftData = { version: '', bases: [base], mods, essences: [{ name: 'Deafening Essence of Life', mods: { Ring: 'Life3' } }], bench: [] }
const goal = (g: 'poe1' | 'poe2', o: { ilvl?: number; tags?: string[]; fossils?: Fossil[] } = {}) => buildTarget(g, data, { ...base, tags: o.tags ?? base.tags }, o.ilvl ?? 84, { fossils: o.fossils })
const want = (id: string, tier = 1): Want => { const m = mods.find(x => x.id === id)!; return { key: `${m.type}|${m.group}|${m.stats}`, tier } }
const white: CraftItem = { rarity: 0, mods: [] }
const prices = (list: Record<string, number>) => (name: string) => list[name] ?? null
const plan = (g: 'poe1' | 'poe2', wants: Want[], list: Record<string, number>, basePrice = 1, o = {}) => { const shop = new Workshop(goal(g, o), wants, prices(list), basePrice); return { shop, p: new Planner(shop) } }

describe('mod pool', () => {
  it('takes the weight of the first matching tag', () => {
    expect(spawnWeight({ keys: ['two_hand', 'weapon', 'default'], weights: [0, 700, 100] }, new Set(['weapon', 'two_hand', 'default']))).toBe(0)
    expect(spawnWeight({ keys: ['two_hand', 'weapon', 'default'], weights: [0, 700, 100] }, new Set(['weapon', 'default']))).toBe(700)
    expect(spawnWeight({ keys: ['weapon'], weights: [700], mulKeys: ['caster'], muls: [50] }, new Set(['weapon', 'caster']))).toBe(350)
    expect(spawnWeight({ keys: ['bow'], weights: [700] }, new Set(['ring']))).toBe(0)
  })
  it('groups tiers best first and sets aside those that need a higher item level', () => {
    const s = series(mods, new Set(['ring', 'default']), 60), life = s.find(x => x.group === 'life')!
    expect(s.map(x => x.group).sort()).toEqual(['arm', 'cold', 'dex', 'es', 'eva', 'fire', 'life', 'mana', 'str'])
    expect(life.tiers.map(t => t.id)).toEqual(['Life2', 'Life1'])
    expect(life.above.map(t => t.id)).toEqual(['Life3'])
  })
  it('keeps the best tier when an orb asks for a higher level than exists', () => {
    const life = series(mods, new Set(['ring']), 100).find(x => x.group === 'life')!.tiers
    expect(fromLevel(life, 50).map(t => t.id)).toEqual(['Life3'])
    expect(fromLevel(life, 90).map(t => t.id)).toEqual(['Life3'])
    expect(fromLevel(life, 0)).toHaveLength(3)
  })
  it('never mixes what only the Genesis Tree gives with what orbs can roll', () => {
    const { list } = goal('poe2', { tags: ['genesis_tree_ring', 'ring', 'default'] })
    expect(list.find(s => s.group === 'tree')?.source).toBe('genesis')
    expect(list.filter(s => s.source === 'normal').some(s => s.group === 'tree')).toBe(false)
  })
})

describe('estimated weights', () => {
  const row = (Name: string, Level: string, ModGenerationTypeID: string, DropChance: unknown) => ({ Name, Level, ModGenerationTypeID, DropChance })
  const page = (normal: unknown[]) => `<script>var x = 1; new ModsView(${JSON.stringify({ note: 'a } and a \\" inside', normal })}); f({})</script>`
  it('reads the table of the page and skips modifiers without an estimate', () => {
    expect(readWeights(page([row('Life1', '1', '1', '800'), row('Fire1', '1', '2', 250), row('Cold1', '1', '2', 1)]))).toEqual({ [weightKey('Prefix', 'Life1', 1)]: 800, [weightKey('Suffix', 'Fire1', 1)]: 250 })
  })
  it('refuses a page without the table instead of making up numbers', () => {
    expect(() => readWeights('<html>Just a moment</html>')).toThrow()
    expect(() => readWeights(page([]))).toThrow()
  })
  it('marks the modifiers that had to be given a typical weight', () => {
    const list = series(mods, new Set(['ring', 'default']), 84)
    weigh(list, { [weightKey('Prefix', 'Life1', 1)]: 400, [weightKey('Prefix', 'Life2', 40)]: 200, [weightKey('Prefix', 'Life3', 80)]: 100 })
    const tier = (id: string) => list.flatMap(s => s.tiers).find(t => t.id === id)!
    expect([tier('Life1').weight, tier('Life3').weight, tier('Life1').guess ?? false]).toEqual([400, 100, false])
    expect(tier('Cold1').guess).toBe(true)
    expect(tier('Cold1').weight).toBeGreaterThan(0)
  })
  it('knows which page a base belongs to', () => {
    expect(weightPage({ type: 'Ring', tags: ['ring', 'default'] })).toBe('Rings')
    expect(weightPage({ type: 'Staff', tags: ['warstaff'] })).toBe('Quarterstaves')
    expect(weightPage({ type: 'Shield', tags: ['buckler', 'dex_armour'] })).toBe('Bucklers')
    expect(weightPage({ type: 'Body Armour', tags: ['str_int_armour'] })).toBe('Body_Armours_str_int')
  })
})

describe('arithmetic', () => {
  it('knows the average weight left once other modifiers took theirs away', () => {
    const w = [5, 3, 2], all = 10, draw = (x: number) => x / all
    const one = w.reduce((n, x) => n + draw(x) * (all - x), 0), two = w.reduce((n, x, i) => n + w.reduce((m, y, j) => m + (i === j ? 0 : draw(x) * y / (all - x) * (all - x - y)), 0), 0)
    const left = junkLeft(w)
    expect(left[0]).toBe(10); expect(left[1]).toBeCloseTo(one); expect(left[2]).toBeCloseTo(two)
    expect(junkLeft([])).toEqual([0, 0, 0, 0])
  })
  it('a single orb and a new base cost what the formula says', () => {
    const { shop, p } = plan('poe2', [want('Life3', 2)], { 'Orb of Transmutation': 3, 'Regal Orb': 100 }, 5), all = shop.t.list.filter(s => s.source === 'normal').flatMap(s => s.tiers).reduce((n, t) => n + t.weight, 0)
    const hit = 750 / all, r = p.best(readItem(shop, white))!
    expect(r.cost).toBeCloseTo((3 + (1 - hit) * 5) / hit + 100, 6)
    expect(r.steps.map(s => s.id)).toEqual(['Orb of Transmutation', 'Regal Orb', FRESH])
    expect(r.steps[0].uses).toBeCloseTo(1 / hit, 6)
    expect(r.unlucky).toBeGreaterThan(r.cost)
  })
  it('an essence that gives the only wanted mod is certain', () => {
    const { shop, p } = plan('poe1', [want('Life3')], { 'Deafening Essence of Life': 2, 'Chaos Orb': 1, 'Orb of Alchemy': 1, 'Orb of Scouring': 1 }), r = p.best(readItem(shop, white))!
    expect(r.cost).toBeCloseTo(2)
    expect(r.steps[0]).toMatchObject({ id: 'Deafening Essence of Life', uses: 1 })
    expect(r.steps[0].chance).toBeCloseTo(1)
  })
  it('leaves out what has no price and says so: it never counts as free', () => {
    const { shop, p } = plan('poe1', [want('Life3')], { 'Chaos Orb': 1, 'Orb of Alchemy': 1, 'Orb of Scouring': 1 }), r = p.best(readItem(shop, white))!
    expect(p.unpriced).toContain('Deafening Essence of Life')
    expect(r.steps.some(s => s.name.includes('Essence'))).toBe(false)
    expect(r.cost).toBeGreaterThan(2)
  })
})

const MONEY = { 'Orb of Transmutation': 0.1, 'Orb of Alteration': 0.1, 'Orb of Augmentation': 0.1, 'Regal Orb': 0.5, 'Orb of Alchemy': 0.3, 'Chaos Orb': 1, 'Orb of Scouring': 0.5, 'Exalted Orb': 4, 'Orb of Annulment': 5, 'Fracturing Orb': 20, 'Greater Exalted Orb': 8, 'Perfect Exalted Orb': 20, 'Greater Orb of Transmutation': 1, 'Greater Orb of Augmentation': 1, 'Greater Regal Orb': 3, 'Omen of Sinistral Exaltation': 3, 'Omen of Whittling': 6, 'Omen of Greater Exaltation': 2 }
/** Crafts real items by the rules of the simulator, which knows every modifier, following the strategy made on the simplified states. */
function follow(p: Planner, shop: Workshop, runs: number, start = white) {
  const rnd = random(7)
  let sum = 0, square = 0
  for (let n = 0; n < runs; n++) {
    let item = start, cost = 0
    while (!p.done(item)) {
      const a = p.advise('best', item)!, next = play(shop, a.rule, item, rnd)
      expect(next).not.toBeNull()
      item = next!; cost += shop.cost(a.rule)!
      for (const side of ['Prefix', 'Suffix']) expect(item.mods.filter(m => m.side === side).length).toBeLessThanOrEqual(item.rarity === 2 ? 3 : item.rarity)
      expect(new Set(item.mods.map(m => m.group)).size).toBe(item.mods.length)
    }
    sum += cost; square += cost * cost
  }
  const mean = sum / runs
  return { mean, error: Math.sqrt((square / runs - mean * mean) / runs) }
}
describe('strategy against simulation', () => {
  it('finds the same costs starting from an earlier answer as from nothing', () => {
    const shop = new Workshop(goal('poe1'), [want('Life3'), want('Mana1'), want('Fire2')], prices(MONEY), 2), ways = shop.ways.filter(w => shop.cost(w) !== null)
    const space = new Space(shop.model, ways.map(w => ({ ops: w.ops, needs: w.needs, cost: shop.cost(w)!, last: w.last })), 0), start = space.reach(readItem(shop, white)), all = space.solve(undefined, start)
    for (const without of ways.slice(1)) {
      const allowed = (a: number) => ways[a] !== without, cold = space.solve(allowed, start), warm = space.solve(allowed, start, all)
      expect(Math.abs(warm.cost[start] / cold.cost[start] - 1)).toBeLessThan(1e-5)
      expect(cold.cost[start]).toBeGreaterThanOrEqual(all.cost[start] * (1 - 1e-6))
    }
  })
  it.each([['poe1', 2], ['poe2', 2]] as const)('%s: costs on average what the plan says', (g, tier) => {
    const { shop, p } = plan(g, [want('Life3', tier), want('Fire2')], MONEY, 2), r = p.best(readItem(shop, white))!, { mean, error } = follow(p, shop, 1500)
    expect(Math.abs(mean - r.cost)).toBeLessThan(4 * error + r.cost * 0.01)
    expect(r.buy.reduce((n, b) => n + b.qty * b.price!, 0)).toBeCloseTo(r.cost, 3)
  })
  it('starts from the item in hand when that is cheaper', () => {
    const { shop, p } = plan('poe1', [want('Life3'), want('Fire2')], MONEY, 2), life = goal('poe1').list.find(s => s.group === 'life')!
    const item = checkItem(shop.t, { rarity: 1, mods: [{ key: life.key, tier: 1 }] })
    const cost = p.best(readItem(shop, item))!.cost
    expect(cost).toBeLessThan(plan('poe1', [want('Life3'), want('Fire2')], MONEY, 2).p.best(readItem(shop, white))!.cost)
  })
  it('the alternatives cost more than the best one and do without what they say', async () => {
    const { shop, p } = plan('poe1', [want('Life3'), want('Fire2')], MONEY, 2), code = readItem(shop, white), best = p.best(code)!, others = await p.others(code)
    expect(others.length).toBeGreaterThan(0)
    for (const r of others) expect(r.cost).toBeGreaterThan(best.cost)
    expect(others.map(r => r.cost)).toEqual(others.map(r => r.cost).sort((a, b) => a - b))
  })
})

describe('rules', () => {
  const shop1 = new Workshop(goal('poe1'), [want('Life3')], prices(MONEY), 1), shop2 = new Workshop(goal('poe2'), [want('Life3')], prices(MONEY), 1)
  const item = (rarity: 0 | 1 | 2, ...ids: string[]) => checkItem(shop1.t, { rarity, mods: ids.map(id => { const s = shop1.t.list.find(x => x.tiers.some(t => t.id === id))!; return { key: s.key, tier: s.tiers.findIndex(t => t.id === id) + 1 } }) })
  const use = (shop: Workshop, id: string, it: CraftItem) => play(shop, shop.ways.find(w => w.id === id)!, it, random(3))
  it('refuses what the game refuses', () => {
    expect(use(shop1, 'Orb of Alteration', white)).toBeNull()
    expect(use(shop1, 'Exalted Orb', item(1, 'Mana1'))).toBeNull()
    expect(use(shop1, 'Exalted Orb', item(2, 'Mana1', 'Es1', 'Eva1', 'Cold1', 'Str1', 'Dex1'))).toBeNull()
    expect(use(shop1, 'Orb of Augmentation', item(1, 'Mana1', 'Cold1'))).toBeNull()
    expect(use(shop1, 'Fracturing Orb', item(2, 'Mana1', 'Es1', 'Cold1'))).toBeNull()
  })
  it('a fractured modifier survives, and is the only one that does', () => {
    const f = use(shop1, 'Fracturing Orb', item(2, 'Mana1', 'Es1', 'Cold1', 'Str1'))!, kept = f.mods.filter(m => m.fractured)
    expect(kept).toHaveLength(1)
    const s = use(shop1, 'Orb of Scouring', f)!
    expect(s.mods.map(m => m.key)).toEqual([kept[0].key])
    expect(s.rarity).toBe(1)
  })
  it('PoE 2 Chaos swaps one modifier, PoE 1 Chaos rerolls all of them', () => {
    const it = item(2, 'Mana1', 'Es1', 'Cold1', 'Str1'), after = use(shop2, 'Chaos Orb', it)!
    expect(after.mods).toHaveLength(4)
    expect(after.mods.filter(m => it.mods.some(o => o.key === m.key)).length).toBeGreaterThanOrEqual(3)
    expect(use(shop1, 'Chaos Orb', it)!.mods.length).toBeGreaterThanOrEqual(4)
  })
  it('tells a finished item from one with a tier too low', () => {
    expect(shop1.model.finish(readItem(shop1, item(2, 'Life3', 'Cold1')))).toBe(GOAL)
    expect(shop1.model.state(readItem(shop1, item(2, 'Life1'))).status).toEqual([2])
  })
  it('turns away impossible goals and items', () => {
    const t = goal('poe1'), low = goal('poe1', { ilvl: 60 })
    expect(() => checkWants(t, [want('Life3', 9)])).toThrow()
    expect(() => checkWants(t, [{ key: 'Prefix|bow|bow', tier: 1 }])).toThrow()
    expect(() => checkWants(t, [want('Life3'), want('Mana1'), want('Es1'), want('Eva1')])).toThrow(/3 prefissi/)
    expect(() => checkWants(low, [want('Life3', 3)])).toThrow()
    expect(checkWants(low, [want('Life3', 2)])).toHaveLength(1)
    expect(() => item(1, 'Mana1', 'Es1')).toThrow(/magico/)
    expect(() => item(2, 'Life1', 'Mana1', 'Es1', 'Eva1')).toThrow(/3 prefissi/)
  })
  it('the bench has a price only when the recipe is known', () => {
    const m = { type: 'Suffix', text: ['+(5-9) fire'], group: 'fire', types: ['Ring'] }
    expect(benchCost({ 'Suffix|+(5-9) fire': [{ types: ['Ring'], cost: [['Chaos Orb', 2]] }] }, m, 'Ring')).toEqual([['Chaos Orb', 2]])
    expect(benchCost({}, m, 'Ring')).toBeNull()
  })
})
