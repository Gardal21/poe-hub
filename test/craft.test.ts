import { describe, expect, it } from 'vitest'
import type { CraftItem, CraftSeries, Want } from '../shared/types.ts'
import { buildTarget, essencesOf, fromLevel, series, spawnWeight, weigh, type TargetOptions } from '../server/craft.ts'
import { benchCost, classNow, readWeights, weightKey, weightPage, type CraftData, type Fossil, type RawBase, type RawMod } from '../server/craftdata.ts'
import { Dropped, GOAL, Space, junkLeft, random, work } from '../server/craftmath.ts'
import { Planner, checkItem, checkWants } from '../server/craftplan.ts'
import { play, readItem, type Witness } from '../server/craftsim.ts'
import { FRESH, RECOMBINE, Workshop } from '../server/craftways.ts'
import { explain, wantsOf } from '../shared/affixes.ts'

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
    expect(weightPage({ name: '', type: 'Ring', tags: ['ring', 'default'] })).toBe('Rings')
    expect(weightPage({ name: '', type: 'Quarterstaff', tags: ['warstaff'] })).toBe('Quarterstaves')
    expect(weightPage({ name: '', type: 'Buckler', tags: ['buckler', 'dex_armour'] })).toBe('Bucklers')
    expect(weightPage({ name: '', type: 'Body Armour', tags: ['str_int_armour'] })).toBe('Body_Armours_str_int')
    expect(weightPage({ name: 'Time-Lost Ruby', type: 'Jewel', tags: [] })).toBe('Time-Lost_Ruby')
  })
})

describe('what a patch changed before the data did', () => {
  it('gives shields and quarterstaves the class they have now', () => {
    const now = (type: string, ...tags: string[]) => classNow({ type, tags })
    expect([now('Shield', 'str_shield', 'str_armour'), now('Shield', 'str_int_armour'), now('Shield', 'str_dex_armour'), now('Shield', 'buckler', 'dex_armour'), now('Staff', 'warstaff'), now('Staff', 'staff'), now('Targe', 'x')]).toEqual(['Tower Shield', 'Crest Shield', 'Targe', 'Buckler', 'Quarterstaff', 'Staff', 'Targe'])
  })
  it('finds the essence of a class the data still call by its old name', () => {
    const made = (type: string, inside: string) => buildTarget('poe2', { ...data, essences: [{ name: 'Essence of X', mods: { [inside]: 'Life3' } }] }, { ...base, type }, 84).list.find(x => x.group === 'life')!.tiers[0]
    expect(made('Quarterstaff', 'Warstaff').id).toBe('Life3')
    const t = buildTarget('poe2', { ...data, essences: [{ name: 'Essence of X', mods: { TowerShield: 'Life3' } }] }, { ...base, type: 'Tower Shield' }, 84)
    expect(new Workshop(t, [want('Life3')], prices({}), 1).ways.some(w => w.id.startsWith('Essence of X'))).toBe(true)
  })
  // with all three, two of them are the same thing to the goal: a suffix that is not needed
  it.each([[0, ['Strength', 'Dexterity']], [1000, ['Strength', 'Dexterity', 'Intelligence']]] as const)('an essence shown with a choice gives one of those the base can have, at random (%s)', (third, gives) => {
    const attribute = (name: string, on: number) => mod(name, 'Suffix', name, 44, on, { text: [`+(25-27) to ${name}`] })
    // with as many suffixes as in the game: the plan does not know whether the other attribute is on the item already
    const rest = Array.from({ length: 16 }, (_, i) => mod(`Rest${i}`, 'Suffix', `rest${i}`, 1, 1000))
    const from = { ...data, mods: [...mods, ...rest, attribute('Strength', 1000), attribute('Dexterity', 1000), attribute('Intelligence', third)], essences: [{ name: 'Greater Essence of the Infinite', mods: { Ring: 'EssenceDisplayAttributes3' } }] }, t = buildTarget('poe2', from, base, 84)
    expect(essencesOf(t).map(e => e.mods.map(m => m.id))).toEqual([gives])
    const shop = new Workshop(t, [{ key: t.list.find(s => s.group === 'Dexterity')!.key, tier: 1 }], prices({ ...MONEY, 'Greater Essence of the Infinite': 0.2 }), 2), p = new Planner(shop), r = p.best(readItem(shop, white))!, { mean, error } = follow(p, shop, 700)
    expect(r.steps.some(s => s.id === 'Greater Essence of the Infinite')).toBe(true)
    expect(Math.abs(mean - r.cost)).toBeLessThan(4 * error + r.cost * 0.02)
  })
  it('corrects an estimate only while it is the one from before the patch', () => {
    const regen = (weight: number, type: string) => { const list = [{ side: 'Suffix', tiers: [{ affix: 'of X', level: 1, weight: 1, text: ['(1-2) Life Regeneration per second'] }], above: [] }] as any, patch = weigh(list, { [weightKey('Suffix', 'of X', 1)]: weight }, type); return [list[0].tiers[0].weight, patch] }
    expect(regen(1000, 'Ring')).toEqual([800, '1.0.1'])
    expect(regen(900, 'Ring')).toEqual([900, undefined])
    expect(regen(1000, 'Belt')).toEqual([1000, undefined])
  })
})

describe('arithmetic', () => {
  it('knows the average weight left once other modifiers took theirs away', () => {
    const w = [5, 3, 2], all = 10, draw = (x: number) => x / all
    const one = w.reduce((n, x) => n + draw(x) * (all - x), 0), two = w.reduce((n, x, i) => n + w.reduce((m, y, j) => m + (i === j ? 0 : draw(x) * y / (all - x) * (all - x - y)), 0), 0)
    const left = junkLeft(w)
    expect(left[0]).toBe(10); expect(left[1]).toBeCloseTo(one); expect(left[2]).toBeCloseTo(two)
    expect(junkLeft([])).toEqual([0, 0, 0, 0, 0, 0, 0])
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
    expect(p.manual(n => n in { 'Chaos Orb': 1, 'Orb of Alchemy': 1, 'Orb of Scouring': 1 })).toContainEqual({ name: 'Deafening Essence of Life', price: null })
    expect(r.steps.some(s => s.name.includes('Essence'))).toBe(false)
    expect(r.cost).toBeGreaterThan(2)
  })
})

const MONEY = { 'Orb of Transmutation': 0.1, 'Orb of Alteration': 0.1, 'Orb of Augmentation': 0.1, 'Regal Orb': 0.5, 'Orb of Alchemy': 0.3, 'Chaos Orb': 1, 'Orb of Scouring': 0.5, 'Exalted Orb': 4, 'Orb of Annulment': 5, 'Fracturing Orb': 20, 'Greater Exalted Orb': 8, 'Perfect Exalted Orb': 20, 'Greater Orb of Transmutation': 1, 'Greater Orb of Augmentation': 1, 'Greater Regal Orb': 3, 'Omen of Sinistral Exaltation': 3, 'Omen of Whittling': 6, 'Omen of Greater Exaltation': 2 }
/** Crafts real items by the rules of the simulator, which knows every modifier, following the strategy made on the simplified states. */
function follow(p: Planner, shop: Workshop, runs: number, start = white, id = 'best') {
  // whatever is done to an item, something comes out: the chances of every action add up to one
  const { cut, p: odds } = (p as unknown as { full: { space: Space } }).full.space.share()
  for (let d = 0; d < cut.length - 1; d++) expect(Math.abs(odds.subarray(cut[d], cut[d + 1]).reduce((n, x) => n + x, 0) - 1)).toBeLessThan(1e-9)
  const rnd = random(7)
  let sum = 0, square = 0
  for (let n = 0; n < runs; n++) {
    let item = start, cost = 0
    while (!p.done(item)) {
      const a = p.advise(id, item)!, next = play(shop, a.rule, item, rnd)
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
    const rules = ways.map(w => ({ ops: w.ops, needs: w.needs, cost: shop.cost(w)!, last: w.last })), space = new Space(shop.model, rules, 0), start = space.reach(readItem(shop, white)), all = space.solve({ start })
    for (const without of ways.slice(1)) {
      const allowed = (a: number) => ways[a] !== without, cold = space.solve({ allowed, start }), warm = space.solve({ allowed, start, from: all })
      expect(Math.abs(warm.cost[start] / cold.cost[start] - 1)).toBeLessThan(1e-5)
      expect(cold.cost[start]).toBeGreaterThanOrEqual(all.cost[start] * (1 - 1e-6))
      // the same question on a map with only those actions, taken from the whole one or explored from nothing
      const some = rules.flatMap((_, a) => (allowed(a) ? [a] : [])), cut = space.part(some, start, all, false), part = new Space(shop.model, some.map(a => rules[a]), 0, false, undefined, cut.atlas), fresh = new Space(shop.model, some.map(a => rules[a]), 0), at = fresh.reach(readItem(shop, white))
      expect(part.reach(readItem(shop, white))).toBe(cut.at)
      expect(Math.abs(part.solve({ start: cut.at, from: cut.sol }).cost[cut.at] / cold.cost[start] - 1)).toBeLessThan(1e-5)
      expect(Math.abs(fresh.solve({ start: at }).cost[at] / cold.cost[start] - 1)).toBeLessThan(1e-5)
    }
  })
  it('stops when nobody waits for the answer, and can start again', () => {
    const { shop, p } = plan('poe2', [want('Life3'), want('Fire2')], MONEY, 2), code = readItem(shop, white)
    work.dropped = () => true
    try { expect(() => p.best(code)).toThrow(Dropped) } finally { work.dropped = () => false }
    expect(p.best(code)!.cost).toBeCloseTo(plan('poe2', [want('Life3'), want('Fire2')], MONEY, 2).p.best(code)!.cost, 6)
  })
  it.each([['poe1', 2], ['poe2', 2]] as const)('%s: costs on average what the plan says', (g, tier) => {
    const { shop, p } = plan(g, [want('Life3', tier), want('Fire2')], MONEY, 2), r = p.best(readItem(shop, white))!, { mean, error } = follow(p, shop, 1500)
    expect(Math.abs(mean - r.cost)).toBeLessThan(4 * error + r.cost * 0.01)
    expect(r.buy.reduce((n, b) => n + b.qty * b.price!, 0)).toBeCloseTo(r.cost, 3)
  }, 20_000) // pure arithmetic: with the other suites running next to it, it takes its time
  it('starts from the item in hand when that is cheaper', () => {
    const { shop, p } = plan('poe1', [want('Life3'), want('Fire2')], MONEY, 2), life = goal('poe1').list.find(s => s.group === 'life')!
    const item = checkItem(shop.t, { rarity: 1, mods: [{ key: life.key, tier: 1 }] })
    const cost = p.best(readItem(shop, item))!.cost
    expect(cost).toBeLessThan(plan('poe1', [want('Life3'), want('Fire2')], MONEY, 2).p.best(readItem(shop, white))!.cost)
  })
  it('the alternatives cost more than the best one and do without what they say', () => {
    const { shop, p } = plan('poe1', [want('Life3'), want('Fire2')], MONEY, 2), code = readItem(shop, white), best = p.best(code)!, others = p.others(best.steps.map(s => s.id))
    expect(others.length).toBeGreaterThan(0)
    for (const o of others) { const r = p.route(o.id, code); if (r) expect(r.cost).toBeGreaterThan(best.cost * 0.97) }
    const without = others.find(o => o.id.startsWith('-'))!, kind = without.id.slice(1)
    expect(p.route(without.id, code)!.steps.some(s => shop.ways.find(w => w.id === s.id)!.kinds.includes(kind))).toBe(false)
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
  it('PoE 2 Alchemy starts a magic item over, PoE 1 Alchemy refuses it', () => {
    const magic = item(1, 'Mana1', 'Cold1'), seen = Array.from({ length: 40 }, (_, i) => play(shop2, shop2.ways.find(w => w.id === 'Orb of Alchemy')!, magic, random(i + 1))!)
    for (const x of seen) expect([x.rarity, x.mods.length]).toEqual([2, 4])
    expect(seen.some(x => !x.mods.some(m => m.key === magic.mods[0].key))).toBe(true)
    expect(use(shop1, 'Orb of Alchemy', magic)).toBeNull()
  })
  it('PoE 2 Fracturing Orb does not count a desecrated modifier', () => {
    const it4 = item(2, 'Mana1', 'Es1', 'Cold1', 'Str1'), marked = (x: CraftItem): CraftItem => ({ ...x, mods: x.mods.map((m, i) => (i ? m : { ...m, special: true })) })
    expect(use(shop2, 'Fracturing Orb', it4)!.mods.filter(m => m.fractured)).toHaveLength(1)
    expect(use(shop2, 'Fracturing Orb', marked(it4))).toBeNull()
    expect(use(shop2, 'Fracturing Orb', marked(item(2, 'Mana1', 'Es1', 'Cold1', 'Str1', 'Dex1')))!.mods.find(m => m.fractured)!.special).toBeUndefined()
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

const more = [
  mod('Veil1', 'Prefix', 'veil', 1, 1000, { source: 'Veiled' }), mod('Veil2', 'Suffix', 'veil2', 1, 500, { source: 'Veiled' }), mod('Veil3', 'Suffix', 'veil3', 1, 800, { source: 'Veiled' }), mod('Veil4', 'Prefix', 'veil4', 1, 700, { source: 'Veiled' }),
  mod('Abyss1', 'Prefix', 'abyss1', 65, 1000, { source: 'Desecrated', keys: ['ring', 'ulaman_mod'], weights: [1, 1] }), mod('Abyss2', 'Suffix', 'abyss2', 65, 1000, { source: 'Desecrated', keys: ['ring', 'kurgal_mod'], weights: [1, 1] }), mod('Abyss3', 'Prefix', 'abyss3', 65, 1000, { source: 'Desecrated', keys: ['ring', 'kurgal_mod'], weights: [1, 1] }),
  mod('CrusadeSpeed1', 'Prefix', 'speed', 1, 600, { keys: ['ring_crusader'], weights: [600] }), mod('CrusadeSpeed2', 'Prefix', 'speed', 70, 300, { keys: ['ring_crusader'], weights: [300] }), mod('CrusadeSpeedMaven', 'Prefix', 'speed', 85, 0, { keys: ['ring_crusader'], weights: [0], affix: "Elevated Crusader's", stats: 'speed+' }), mod('CrusadeAura1', 'Suffix', 'aura', 1, 500, { keys: ['ring_crusader'], weights: [500] }),
  ...[1, 2, 3].map(i => mod(`Blood${i}`, 'Suffix', `blood${i}`, 65, 1, { source: 'Bloodmarked', keys: ['ring'], weights: [1], tags: ['conquerors_maraketh_mod'] })), mod('Blood4', 'Suffix', 'blood4', 65, 1, { source: 'Bloodmarked', keys: ['amulet', 'ring'], weights: [1, 0], tags: ['conquerors_vampire_mod'] }),
  mod('HunterDot1', 'Suffix', 'dot', 1, 500, { keys: ['ring_basilisk'], weights: [500] }), mod('HunterCurse1', 'Prefix', 'curse', 1, 250, { keys: ['ring_basilisk'], weights: [250] }),
]
// as many as there are in the game, or the ones already on the item would weigh too much
for (let i = 4; i < 20; i++) more.push(mod(`Abyss${i}`, i % 2 ? 'Prefix' : 'Suffix', `abyss${i}`, 65, 1000, { source: 'Desecrated', keys: ['ring'], weights: [1] }))
const both = { ...base, influence: { crusader: 'ring_crusader', basilisk: 'ring_basilisk' } }, all: CraftData = { ...data, mods: [...mods, ...more] }, alloy = { name: 'Test Alloy', mods: { Rings: { text: '+(1-2) alloyed', side: 'Prefix' as const, level: 1 } } }
const RICH = { ...MONEY, "Crusader's Exalted Orb": 30, "Hunter's Exalted Orb": 30, "Awakener's Orb": 100, 'Orb of Dominance': 80, 'Veiled Chaos Orb': 8, 'Veiled Exalted Orb': 15, 'Preserved Collarbone': 12, 'Ancient Collarbone': 20, 'Omen of Light': 9, 'Omen of Abyssal Echoes': 7, 'Omen of the Sovereign': 10, 'Test Alloy': 6, 'Omen of Putrefaction': 5, 'Omen of Catalysing Exaltation': 4, 'Flesh Catalyst': 0.1, "Xoph's Catalyst": 0.1, 'Omen of Homogenising Exaltation': 2, 'Craicic Croaker': 1, 'Farric Wolf Alpha': 1, 'Farric Lynx Alpha': 1, 'Fenumal Plagued Arachnid': 1 }
const tagged = { ...all, mods: all.mods.map(m => (m.group === 'life' ? { ...m, tags: ['life'] } : m)) }
const ready = (g: 'poe1' | 'poe2', wanted: [string, number][], o: TargetOptions = {}, money: Record<string, number> = RICH, from = tagged) => {
  const t = buildTarget(g, from, both, 84, { alloys: [alloy], ...o }), wants = wanted.map(([re, tier]) => ({ key: t.list.find(s => s.tiers.some(x => x.id === re || (re === 'alloy' && s.source === 'alloy')))!.key, tier }))
  const shop = new Workshop(t, checkWants(t, wants), prices(money), 2)
  return { shop, p: new Planner(shop) }
}
describe('the bench', () => {
  const FULL = { ...RICH, 'Vermilion Gold': 1, 'Auric Gold': 2, 'Eternal Gold': 3, 'Bloodvial of Rithva': 6 }
  it.each([['poe1', []], ['poe2', []], ['poe1', [['Life3', 1], ['Fire2', 2]]], ['poe2', [['Life3', 1], ['Fire2', 2]]]] as ['poe1' | 'poe2', [string, number][]][])('%s, wanting %j: what it says can be used can be used, and nothing else', (g, wanted) => {
    const { shop, p } = ready(g, wanted, {}, FULL), rnd = random(5), wrong = new Set<string>()
    let item = white
    for (let i = 0; i < 90; i++) {
      const list = p.options(item), able = list.filter(w => !w.off)
      // a new base can always be taken, whatever became of the item
      expect(able.map(w => w.id)).toContain(FRESH)
      for (const w of list) if (Array.from({ length: 60 }).some(() => play(shop, shop.ways.find(x => x.id === w.id)!, item, rnd)) === !!w.off) wrong.add(`${w.label}: ${w.off ?? 'si può'} | ${item.rarity} ${item.mods.map(m => m.side[0] + (m.fractured ? 'f' : '') + (m.special ? 's' : '')).join('')}`)
      // a white base now and then, or everything would soon be full or stuck
      const next = able.filter(w => w.id !== FRESH), id = next[Math.floor(rnd() * next.length)]?.id
      item = i % 9 === 8 || !id ? white : play(shop, shop.ways.find(w => w.id === id)!, item, rnd) ?? item
    }
    expect([...wrong]).toEqual([])
  })
  it('puts every method in order, and the first one is what the strategy would do', () => {
    const { shop, p } = ready('poe2', [['Life3', 1], ['Fire2', 1]]), blind = p.options(white)
    expect(blind.some(w => w.total !== undefined)).toBe(false)
    expect(blind.filter(w => w.place).length).toBe(blind.filter(w => !w.off && w.id !== FRESH).length)
    const best = p.best(readItem(shop, white))!, magic = checkItem(shop.t, { rarity: 1, mods: [{ key: shop.wants[0].key, tier: 1 }] })
    for (const item of [white, magic]) {
      const ranked = p.options(item).filter(w => w.place).sort((a, b) => a.place! - b.place!), costs = ranked.flatMap(w => w.total ?? [])
      expect(ranked.length).toBeGreaterThan(item === white ? 1 : 5)
      expect(costs).toEqual([...costs].sort((a, b) => a - b))
      // the strategy on the page gives a little away to be shorter
      expect(p.advise('best', item)!.left).toBeGreaterThan(costs[0] * 0.999)
      expect(p.advise('best', item)!.left).toBeLessThan(costs[0] * 1.1)
    }
    expect(best.cost).toBeGreaterThan(p.options(magic).find(w => w.place === 1)!.total!)
  })
  it('counts what an action may ruin', () => {
    const { shop, p } = ready('poe2', [['Life3', 1], ['Fire2', 1]]), item = checkItem(shop.t, { rarity: 2, mods: [{ key: shop.wants[0].key, tier: 1 }, { key: shop.t.list.find(s => s.tiers.some(t => t.id === 'Mana1'))!.key, tier: 1 }] })
    const of = (id: string) => p.options(item).find(w => w.id === id)!
    expect(of('Orb of Annulment').lose).toBeCloseTo(0.5)
    expect(of('Exalted Orb').lose).toBe(0)
    expect(of('Exalted Orb').gain).toBeGreaterThan(0)
    expect(of('Orb of Transmutation').off).toBe('serve un item bianco')
  })
})
const drop = (...names: string[]) => Object.fromEntries(Object.entries(RICH).filter(([n]) => !names.includes(n)))
describe('special ways', () => {
  it.each([
    ['an unveiled modifier', 'poe1', 'best', 'veiled', [['Veil1', 1], ['Fire2', 1]], {}, RICH],
    ['an influence added at the right time', 'poe1', 'best', 'influence', [['CrusadeSpeed2', 1], ['Fire2', 2]], { influences: ['crusader'], later: true }, RICH],
    ['two influences', 'poe1', 'best', 'awakener', [['CrusadeSpeed2', 2], ['HunterDot1', 1], ['Cold1', 1]], { influences: ['crusader', 'basilisk'], later: true }, RICH],
    ['an elevated modifier', 'poe1', 'best', 'dominance', [['CrusadeSpeedMaven', 1], ['Fire2', 2]], { influences: ['crusader'] }, RICH],
    ['beasts', 'poe1', 'beast', 'beast', [['Life3', 1], ['Fire2', 1], ['Mana1', 1]], {}, RICH],
    ['the Recombinator', 'poe1', 'recomb', 'recomb', [['Life3', 1], ['Fire2', 1], ['Mana1', 1]], {}, RICH],
    ['a desecrated modifier', 'poe2', 'best', 'abyss', [['Abyss1', 1], ['Life3', 2], ['Fire2', 1]], {}, RICH],
    ['an alloy', 'poe2', 'best', 'alloy', [['alloy', 1], ['Fire2', 1]], {}, RICH],
    ['catalysts', 'poe2', 'best', 'catalyst', [['Life3', 1], ['Mana1', 1], ['Fire2', 1]], {}, drop('Omen of Homogenising Exaltation', 'Preserved Collarbone', 'Ancient Collarbone')],
    ['a type already on the item', 'poe2', 'best', 'homogen', [['Life3', 1], ['Fire2', 1], ['CrusadeTwin', 1]], {}, drop('Omen of Catalysing Exaltation', 'Preserved Collarbone', 'Ancient Collarbone')],
    ['a corrupted finish', 'poe2', 'corrupt', 'corrupt', [['Abyss1', 1], ['Abyss2', 1]], {}, RICH],
    ['Forgemarks', 'poe2', 'forge', 'forge', [['Life3', 1], ['Fire2', 1], ['Mana1', 1]], {}, { ...RICH, 'Vermilion Gold': 1, 'Auric Gold': 2, 'Eternal Gold': 3 }],
    ['a Bloodforged modifier', 'poe2', 'best', 'blood', [['Blood1', 1], ['Life3', 2]], {}, { ...RICH, 'Bloodvial of Rithva': 6 }],
  ] as [string, 'poe1' | 'poe2', string, string, [string, number][], TargetOptions, Record<string, number>][])('%s: costs what the plan says', (_, g, route, kind, wanted, o, money) => {
    const twin = { ...tagged, mods: [...tagged.mods, mod('CrusadeTwin', 'Prefix', 'twin', 1, 100, { tags: ['fire'] })] }
    const { shop, p } = ready(g, wanted, o, money, kind === 'homogen' ? twin : tagged), code = readItem(shop, white), r = route === 'best' ? p.best(code)! : p.route(route, code)!
    expect(new Set(r.steps.flatMap(s => shop.ways.find(w => w.id === s.id)!.kinds))).toContain(kind)
    const { mean, error } = follow(p, shop, 700, white, route)
    expect(Math.abs(mean - r.cost)).toBeLessThan(4 * error + r.cost * 0.02)
    expect(r.buy.reduce((n, b) => n + b.qty * b.price!, 0)).toBeCloseTo(r.cost, 2)
  })
  it('Forgemarks fracture what they give, on the same side, and work once', () => {
    const { shop } = ready('poe2', [['Life3', 1]]), made = (...ids: string[]) => checkItem(shop.t, { rarity: 2, mods: ids.map(id => ({ key: want(id).key, tier: 1 })) })
    const it4 = made('Mana1', 'Es1', 'Cold1', 'Str1'), forge = (name: string) => shop.ways.find(w => w.id === `Vermilion Gold ${name}`)!, after = play(shop, forge('2+1'), it4, random(5))!
    expect(after.mods.filter(m => m.fractured).map(m => m.side).sort()).toEqual(['Prefix', 'Prefix', 'Suffix'])
    expect(after.mods.filter(m => !m.fractured && m.side === 'Suffix')).toHaveLength(1)
    expect(play(shop, forge('1+0'), after, random(5))).toBeNull()
    expect(play(shop, forge('0+3'), it4, random(5))).toBeNull()
    // the state counts what is fractured on each side
    const { held, locked, fractured } = shop.model.state(readItem(shop, after))
    expect(held[0] + held[1] + locked.filter(Boolean).length).toBe(fractured)
    expect(fractured).toBe(3)
  })
  it('a flux changes the element of a resistance and keeps its tier, if the item does not have that one already', () => {
    const rolls = [[6, 10], [11, 15], [16, 20], [21, 25], [26, 30]], res = (e: string, list: number[][]) => list.map(([lo, hi], i) => mod(`${e}Res${i}`, 'Suffix', `${e}Res`, i * 10 + 1, 1000, { text: [`+(${lo}-${hi})% to ${e} Resistance`] }))
    const from = { ...data, mods: [...mods, ...res('Fire', rolls), ...res('Cold', rolls), ...res('Chaos', [[4, 7], [8, 11], [12, 15], [16, 19]])] }, t = buildTarget('poe2', from, base, 84), shop = new Workshop(t, [], prices(RICH), 1)
    const have = (...ids: string[]) => checkItem(t, { rarity: 2, mods: ids.map(id => { const s = t.list.find(x => x.tiers.some(y => y.id === id))!; return { key: s.key, tier: s.tiers.findIndex(y => y.id === id) + 1 } }) })
    const flux = (name: string, it: CraftItem) => play(shop, shop.ways.find(w => w.id === name)!, it, random(1))?.mods.map(m => m.text[0])
    expect(flux('Blazing Flux', have('Mana1', 'ColdRes3'))).toEqual(['+(1-6) mana', '+(21-25)% to Fire Resistance'])
    expect(flux('Void Flux', have('ColdRes4'))).toEqual(['+(16-19)% to Chaos Resistance'])
    expect(flux('Blazing Flux', have('ColdRes3', 'FireRes1'))).toBeUndefined()
    expect(flux('Blazing Flux', have('Mana1', 'ChaosRes1'))).toBeUndefined()
    expect(shop.ways.some(w => w.id === 'Crackling Flux')).toBe(false)
    expect(shop.ways.filter(w => w.family === 'Flux').every(w => w.extra)).toBe(true)
  })
  it('one Bloodforged modifier for each item, from its own vial', () => {
    const t = ready('poe2', [['Blood1', 1]]).shop.t, list = t.list.filter(s => s.source === 'bloodforged')
    expect(list.map(s => s.by)).toEqual(new Array(3).fill(['Bloodvial of Rithva']))
    expect(() => checkWants(t, list.slice(0, 2).map(s => ({ key: s.key, tier: 1 })))).toThrow(/Bloodforged/)
  })
  it('asks for the price of what the exchange does not trade, and the Recombinator is free until told', () => {
    const { shop, p } = ready('poe1', [['Life3', 1], ['Fire2', 1]], {}, drop('Craicic Croaker'))
    const manual = p.manual(n => n !== 'Craicic Croaker' && n !== RECOMBINE)
    expect(manual).toEqual(expect.arrayContaining([{ name: 'Craicic Croaker', price: null }, { name: RECOMBINE, price: 0 }]))
    expect(shop.cost(shop.ways.find(w => w.id.startsWith('imprint'))!)).toBeNull()
  })
  it('never plans to corrupt the item without saying so', () => {
    const { shop, p } = ready('poe2', [['Life3', 3]], {}, RICH)
    expect(p.best(readItem(shop, white))!.steps.some(s => s.id === 'putrefaction')).toBe(false)
  })
  it('shows the three options and marks the modifier taken, which has no second', () => {
    const { shop } = ready('poe2', [['Life3', 1]]), seen: Witness = { offered: [], spent: [] }, bone = shop.ways.find(w => w.id === 'Preserved Collarbone')!
    const it = checkItem(shop.t, { rarity: 2, mods: [{ key: want('Mana1').key, tier: 1 }] }), after = play(shop, bone, it, random(5), seen)!
    expect(seen.offered).toHaveLength(1); expect(seen.offered[0]).toHaveLength(3)
    expect(after.mods.filter(m => m.special)).toHaveLength(1)
    expect(play(shop, bone, after, random(5))).toBeNull()
  })
  it('a corrupted item takes nothing more', () => {
    const { shop } = ready('poe2', [['Life3', 1]]), it = checkItem(shop.t, { rarity: 2, corrupted: true, mods: [{ key: want('Mana1').key, tier: 1 }] })
    expect(play(shop, shop.ways.find(w => w.id === 'Exalted Orb')!, it, random(5))).toBeNull()
    expect(play(shop, shop.ways[0], it, random(5))).toEqual(white)
  })
  it('one veiled modifier for each item', () => {
    const t = ready('poe1', [['Veil1', 1]]).shop.t, veiled = t.list.filter(s => s.source === 'veiled')
    expect(() => checkWants(t, veiled.slice(0, 2).map(s => ({ key: s.key, tier: 1 })))).toThrow(/svelato/)
  })
})

describe('jewels', () => {
  const jewel = (id: string, type: 'Prefix' | 'Suffix', group: string, on = 1) => mod(id, type, group, 1, on, { source: 'Jewel', keys: ['jewel'], weights: [on] })
  const list = [...['a', 'b', 'c', 'd', 'e'].map(x => jewel(`P${x}`, 'Prefix', `p${x}`)), ...['a', 'b', 'c', 'd', 'e'].map(x => jewel(`S${x}`, 'Suffix', `s${x}`)), jewel('Only', 'Suffix', 'only', 0)]
  const ruby: RawBase = { name: 'Ruby', type: 'Jewel', level: 1, tags: ['jewel'] }, from: CraftData = { ...data, bases: [ruby], mods: list, essences: [], emotions: [{ name: 'Liquid One', mods: { Ruby: { Prefix: 'Pa' } } }, { name: 'Liquid Two', mods: { Ruby: { Prefix: 'Pb', Suffix: 'Only' } } }, { name: 'Liquid Contempt', mods: { Ruby: { Prefix: 'Pc' } } }] }
  const t = buildTarget('poe2', from, ruby, 82), key = (id: string) => t.list.find(s => s.tiers.some(x => x.id === id))!.key
  const shopFor = (...ids: string[]) => new Workshop(t, checkWants(t, ids.map(id => ({ key: key(id), tier: 1 }))), prices({ ...RICH, 'Liquid One': 3, 'Liquid Two': 5, 'Raw Bloodstone': 4 }), 1)
  it.each([['best', ['Pa', 'Sb']], ['best', ['Only', 'Pc']], ['forge', ['Pa', 'Pb', 'Sb']]])('%s, %s: costs what the plan says', (route, ids) => {
    const shop = shopFor(...ids), p = new Planner(shop), code = readItem(shop, white), r = route === 'best' ? p.best(code)! : p.route(route, code)!, { mean, error } = follow(p, shop, 700, white, route)
    expect(Math.abs(mean - r.cost)).toBeLessThan(4 * error + r.cost * 0.02)
  })
  it('have two modifiers on each side and one crafted', () => {
    const shop = shopFor('Pa'), full = checkItem(t, { rarity: 2, mods: ['Pd', 'Pe', 'Sa', 'Sb'].map(id => ({ key: key(id), tier: 1 })) }), use = (id: string, it: CraftItem) => play(shop, shop.ways.find(w => w.id === id)!, it, random(3))
    expect(use('Exalted Orb', full)).toBeNull()
    const after = use('Liquid One', full)!
    expect(after.mods).toHaveLength(4)
    expect(after.mods.filter(m => m.crafted).map(m => m.key)).toEqual([key('Pa')])
    // the server reads it back as it was, crafted and with its tier
    expect(checkItem(t, after)).toEqual(after)
    expect(use('Liquid Two', after)).toBeNull()
    expect(shop.ways.some(w => w.id === 'Liquid Contempt')).toBe(false)
    expect(() => checkWants(t, ['Pa', 'Pb', 'Pc'].map(id => ({ key: key(id), tier: 1 })))).toThrow(/2 prefissi/)
  })
})

describe('starting from an item already owned', () => {
  it.each(['poe1', 'poe2'] as const)('%s: knows how often the good modifiers get to the end', g => {
    const { shop, p } = plan(g, [want('Life3'), want('Fire2')], MONEY, 2), item = checkItem(shop.t, { rarity: 2, mods: ['Life3', 'Cold1', 'Str1', 'Mana1'].map(id => ({ key: want(id).key, tier: 1 })) })
    const code = readItem(shop, item), r = p.route('mine', code)!, life = want('Life3').key, rnd = random(11), RUNS = 3000
    let safe = 0
    for (let n = 0; n < RUNS; n++) {
      let now = item
      while (!p.done(now) && now.mods.some(m => m.key === life && m.tier === 1)) now = play(shop, p.advise('mine', now)!.rule, now, rnd)!
      if (p.done(now)) safe++
    }
    expect(r.safe).toBeGreaterThan(0)
    expect(Math.abs(safe / RUNS - r.safe!)).toBeLessThan(4 * Math.sqrt(r.safe! * (1 - r.safe!) / RUNS) + .01)
    // nothing good to lose, nothing to say
    expect(p.best(readItem(shop, white))!.safe).toBeUndefined()
  }, 20_000)
  it('also tells how to go on with it when a new base is cheaper', () => {
    const { shop, p } = ready('poe2', [['Life3', 1], ['Fire2', 1]]), mine = checkItem(shop.t, { rarity: 2, mods: ['Fire2', 'Cold1', 'Str1', 'Mana1', 'Es1', 'Eva1'].map(id => ({ key: want(id).key, tier: 1 })) })
    const code = readItem(shop, mine), best = p.best(code)!
    expect(best.steps.some(s => s.id === FRESH)).toBe(true)
    expect(p.others(best.steps.map(s => s.id), true).map(o => o.id)).toContain('mine')
    expect(p.others(best.steps.map(s => s.id)).map(o => o.id)).not.toContain('mine')
    const r = p.route('mine', code)!
    expect(r.steps.some(s => s.id === FRESH || s.id === 'Orb of Scouring')).toBe(false)
    expect(r.cost).toBeGreaterThan(best.cost * 0.99)
    const { mean, error } = follow(p, shop, 700, mine, 'mine')
    expect(Math.abs(mean - r.cost)).toBeLessThan(4 * error + r.cost * 0.02)
  })

  const m = (id: string, type: 'Prefix' | 'Suffix', level: number, ...stats: string[]) => ({ ...mod(id, type, id.replace(/\d+$/, ''), level, 1000), text: stats })
  const list = buildTarget('poe1', { ...data, mods: [
    m('Es1', 'Prefix', 1, '+(10-20) to maximum Energy Shield'), m('Es2', 'Prefix', 40, '+(30-40) to maximum Energy Shield'),
    m('EsMana1', 'Prefix', 1, '+(5-9) to maximum Energy Shield', '+(20-25) to maximum Mana'), m('Mana1', 'Prefix', 1, '+(40-60) to maximum Mana'), m('Fire1', 'Suffix', 1, '+(20-30)% to Fire Resistance'),
  ] }, base, 84, {}).list as unknown as CraftSeries[]
  const read = (...lines: (string | { text: string; [k: string]: unknown })[]) => explain(lines.map(l => (typeof l === 'string' ? { text: l } : l)) as Parameters<typeof explain>[0], list).map(x => [x.side[0], x.tier, x.group.replace(/\d+$/, '')])
  it('reads the tier from the value', () => {
    expect(read('+35 to maximum Energy Shield', '+24% to Fire Resistance')).toEqual([['P', 1, 'Es'], ['S', 1, 'Fire']])
    expect(read('+15 to maximum Energy Shield')).toEqual([['P', 2, 'Es']])
  })
  it('takes apart the lines that add up two modifiers', () => {
    expect(read('+42 to maximum Energy Shield', '+22 to maximum Mana').sort()).toEqual([['P', 1, 'Es'], ['P', 1, 'EsMana']])
  })
  it('turns an item into the modifiers to ask for, and names the ones it cannot', () => {
    const mods = explain([{ text: '+15 to maximum Energy Shield' }, { text: '+24% to Fire Resistance' }, { text: 'Grants something nobody wrote down' }], list), { wants, lost } = wantsOf(mods, list)
    expect([...wants].map(([k, t]) => [k.split('|')[1], t])).toEqual(mods.filter(x => x.tier).map(x => [x.key.split('|')[1], x.tier]))
    expect(wants.size).toBe(2)
    expect(lost).toEqual(['Grants something nobody wrote down'])
    // what the bench gave has values of its own: it asks for the best tier not above them
    const benched = list.map(s => (s.group.startsWith('Es') && !s.group.startsWith('EsMana') ? { ...s, bench: { text: '+(18-26) to maximum Energy Shield', cost: null } } : s))
    const made = { key: 'altro-0', side: 'Prefix' as const, group: 'altro-0', tier: 0, level: 1, affix: '', text: ['+22 to maximum Energy Shield'], crafted: true }
    expect([...wantsOf([made], benched).wants.values()]).toEqual([2])
    // never two of a source that gives one only
    const veiled = list.map(s => ({ ...s, source: 'veiled' as const }))
    expect(wantsOf(mods, veiled)).toMatchObject({ lost: [mods[1].text[0], mods[2].text[0]] })
  })
  it('keeps what it does not know, on the side with room', () => {
    const mods = explain([{ text: '+35 to maximum Energy Shield' }, { text: 'Grants something nobody wrote down' }, { text: '+99% to Fire Resistance', fractured: true }], list)
    expect(mods).toHaveLength(3)
    expect(mods.find(x => x.text[0].startsWith('Grants'))).toMatchObject({ tier: 0, side: 'Suffix' })
    // more than the best tier gives, as quality can do: still that modifier
    expect(mods.find(x => x.text[0].startsWith('+99%'))).toMatchObject({ tier: 1, fractured: true })
  })
})
