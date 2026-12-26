import { describe, expect, it } from 'vitest'
import type { CraftItem, CraftMethods, CraftMod } from '../shared/types.ts'
import { buildTarget } from '../server/craft.ts'
import type { CraftData, RawBase, RawMod } from '../server/craftdata.ts'
import { craftMethods, reasons } from '../server/craftmethods.ts'
import { random } from '../server/craftmath.ts'
import { Planner, checkItem, checkWants } from '../server/craftplan.ts'
import { play, readItem } from '../server/craftsim.ts'
import { Workshop } from '../server/craftways.ts'
import { rule, slotsOf } from '../src/craft/slots.ts'

const mod = (id: string, type: 'Prefix' | 'Suffix', weight: number, level = 1): RawMod => ({ id, source: 'Item', type, affix: id, text: [`+(${level}-${level + 5}) ${id}`], level, group: id.toLowerCase(), stats: id, keys: ['ring', 'default'], weights: [weight, 0] })
const mods = [mod('Life', 'Prefix', 1000, 20), mod('Mana', 'Prefix', 1000, 30), mod('Es', 'Prefix', 800, 40), mod('Eva', 'Prefix', 600), mod('Arm', 'Prefix', 600), mod('Fire', 'Suffix', 1000, 25), mod('Cold', 'Suffix', 1000, 35), mod('Str', 'Suffix', 900, 5), mod('Dex', 'Suffix', 700, 45), mod('Int', 'Suffix', 400, 50)]
const base: RawBase = { name: 'Plain Ring', type: 'Ring', level: 1, tags: ['ring', 'default'] }
const lines = ['Prefix', 'Suffix'].flatMap(x => [`${x} Modifiers cannot be changed`, `1 ${x} Modifier cannot be changed`, `2 ${x} Modifiers cannot be changed`].map(text => ({ type: x === 'Prefix' ? 'Suffix' : 'Prefix', text })))
const data: CraftData = { version: '', bases: [base], mods, essences: [], bench: [] }
const key = (id: string) => { const m = mods.find(x => x.id === id)!; return `${m.type}|${m.group}|${m.stats}` }
/** An item with these modifiers, the ones wanted, and what can be bought. */
function ask(g: 'poe1' | 'poe2', has: string[], wants: string[], money: Record<string, number>, change: (m: CraftMod) => CraftMod = m => m) {
  const t = buildTarget(g, data, base, 84), shop = new Workshop(t, checkWants(t, wants.map(id => ({ key: key(id), tier: 1 }))), n => money[n] ?? null, 1), p = new Planner(shop)
  const item: CraftItem = checkItem(t, { rarity: 2, mods: has.map(id => change({ key: key(id), side: mods.find(m => m.id === id)!.type, group: id.toLowerCase(), tier: 1, level: mods.find(m => m.id === id)!.level, affix: id, text: [id] })) })
  return { shop, p, item, r: craftMethods(p, item, 10) }
}
const all = (r: CraftMethods | ReturnType<typeof craftMethods>) => r.methods.flatMap(m => m.steps.flatMap(s => s.why.map(w => `${w.kind}: ${w.text}`))).join('\n')
/** the odds that a new suffix is Fire when these are already there */
const fire = (...on: string[]) => 1000 / mods.filter(m => m.type === 'Suffix' && !on.includes(m.id)).reduce((n, m) => n + m.weights[0], 0)

/** Takes one away, `right` times out of one the wrong one, then slams with the chance `p`; when it fails and nothing good is gone, once more. */
const again = (right: number, p: number) => right * p / (1 - right * (1 - p))

describe('short methods for the item in hand', () => {
  it('three prefixes send the slam to the suffixes, and it is said', () => {
    const { r } = ask('poe2', ['Life', 'Mana', 'Es', 'Cold', 'Str'], ['Life', 'Mana', 'Es', 'Cold', 'Str', 'Fire'], { 'Exalted Orb': 1 })
    expect(r.methods).toHaveLength(1)
    expect(r.methods[0].chance).toBeCloseTo(fire('Cold', 'Str'), 9)
    expect(r.methods[0].cost).toBeCloseTo(1, 9)
    expect(all(r)).toMatch(/block: I prefissi sono pieni \(3 su 3\)/)
  })
  it('an Omen of Dextral Annulment keeps the prefixes safe, and beats a plain Annulment', () => {
    const on = ['Life', 'Mana', 'Es', 'Cold', 'Dex', 'Str'], wants = ['Life', 'Mana', 'Es', 'Cold', 'Dex', 'Fire'], plain = ask('poe2', on, wants, { 'Exalted Orb': 1, 'Orb of Annulment': 1 }), omen = ask('poe2', on, wants, { 'Exalted Orb': 1, 'Orb of Annulment': 1, 'Omen of Dextral Annulment': 1 })
    expect(plain.r.methods[0].chance).toBeCloseTo(again(1 / 6, fire('Cold', 'Dex')), 6)
    expect(omen.r.methods[0].chance).toBeCloseTo(again(1 / 3, fire('Cold', 'Dex')), 6)
    expect(omen.r.methods[0].steps.map(s => s.label)).toEqual(['Orb of Annulment + Omen of Dextral Annulment', 'Exalted Orb'])
    expect(all(omen.r)).toMatch(/aim: Omen of Dextral Annulment: toglie solo un suffisso/)
    const [lost] = omen.r.methods[0].steps[0].then.filter(t => t.kind === 'lost')
    expect(lost.chance).toBeCloseTo(2 / 3, 9)
    expect(lost.mods).toHaveLength(2)
  })
  it('an Omen of Whittling is a sure swap only when the wrong modifier has the lowest level', () => {
    const money = { 'Chaos Orb': 1, 'Omen of Whittling': 1 }, wants = ['Life', 'Mana', 'Es', 'Cold', 'Dex', 'Fire']
    const good = ask('poe2', ['Life', 'Mana', 'Es', 'Cold', 'Dex', 'Str'], wants, money).r.methods[0], bad = ask('poe2', ['Life', 'Mana', 'Es', 'Cold', 'Dex', 'Int'], wants, money).r
    expect(good.steps[0].label).toMatch(/Whittling/)
    expect(good.chance).toBeGreaterThanOrEqual(fire('Cold', 'Dex', 'Str') - 1e-9)
    expect(good.steps[0].then.some(t => t.kind === 'lost')).toBe(false)
    expect(good.steps[0].why.map(w => w.text).join()).toMatch(/quindi va via proprio quello/)
    // there the lowest one is a good one: the omen would take it away
    expect(bad.methods.some(m => /Whittling/.test(m.steps[0].label))).toBe(false)
  })
  it('a fractured modifier in the way cannot be replaced', () => {
    const lock = (m: CraftMod) => (m.group === 'str' ? { ...m, fractured: true } : m)
    const { r } = ask('poe2', ['Life', 'Cold', 'Str'], ['Life', 'Cold', 'Dex', 'Fire'], { 'Exalted Orb': 1, 'Orb of Annulment': 1 }, lock)
    expect(r).toEqual({ methods: [], none: 'stuck' })
  })
  it('says when there is nothing to do, or no way', () => {
    expect(ask('poe2', ['Life', 'Cold'], ['Life', 'Cold'], { 'Exalted Orb': 1 }).r.none).toBe('done')
    expect(ask('poe2', ['Life', 'Cold'], ['Life', 'Cold', 'Fire'], {}).r.none).toBe('none')
  })
  it('PoE 1: what the bench gave goes first, at no risk', () => {
    const own = (m: CraftMod) => (m.group === 'str' ? { ...m, crafted: true } : m), { r } = ask('poe1', ['Life', 'Mana', 'Es', 'Cold', 'Dex', 'Str'], ['Life', 'Mana', 'Es', 'Cold', 'Dex', 'Fire'], { 'Exalted Orb': 1, 'Orb of Scouring': 1 }, own)
    expect(r.before).toEqual(['Str'])
    expect(r.methods[0].chance).toBeCloseTo(fire('Cold', 'Dex'), 9)
  })
  it('the chance is the one real items have', () => {
    const { shop, p, item, r } = ask('poe2', ['Life', 'Mana', 'Es', 'Cold', 'Dex', 'Str'], ['Life', 'Mana', 'Es', 'Cold', 'Dex', 'Fire'], { 'Exalted Orb': 1, 'Orb of Annulment': 1, 'Omen of Dextral Annulment': 1 }), rnd = random(3), ways = r.methods[0].steps.map(s => shop.ways.find(w => w.label === s.label || p.show(w).label === s.label)!)
    let hit = 0
    const runs = 20_000
    const kept = (x: CraftItem) => ['life', 'mana', 'es', 'cold', 'dex'].every(g => x.mods.some(m => m.group === g))
    for (let n = 0; n < runs; n++) { let x = item; for (let i = 0; kept(x) && !p.done(x); i++) x = play(shop, ways[i % 2], x, rnd)!; hit += p.done(x) ? 1 : 0 }
    expect(Math.abs(hit / runs - r.methods[0].chance)).toBeLessThan(4 * Math.sqrt(r.methods[0].chance / runs))
  })
})

describe('the bench of PoE 1', () => {
  const crafts = [...lines.map(l => ({ ...l, group: 'meta', price: 'Divine Orb' })), { type: 'Suffix', text: '+(1-5) spare', group: 'spare', price: 'Chaos Orb' }, { type: 'Prefix', text: '+(1-5) filler', group: 'filler', price: 'Chaos Orb' }]
  const benched: CraftData = { ...data, bench: crafts.map(l => ({ type: l.type, text: [l.text], group: l.group, types: ['Ring'] })) }, costs = Object.fromEntries(crafts.map(l => [`${l.type}|${l.text}`, [{ types: ['Ring'], cost: [[l.price, 1] as [string, number]] }]]))
  const money: Record<string, number> = { 'Exalted Orb': 1, 'Orb of Annulment': 1, 'Orb of Scouring': .1, 'Divine Orb': 10, 'Chaos Orb': .1 }
  const shop = (wants: string[]) => { const t = buildTarget('poe1', benched, base, 84, { costs }); return new Workshop(t, checkWants(t, wants.map(id => ({ key: key(id), tier: 1 }))), n => money[n] ?? null, 1) }
  const item = (s: Workshop, has: string[]) => checkItem(s.t, { rarity: 2, mods: has.map(id => ({ key: key(id), tier: 1 })) })
  it('a crafted modifier fills the last place of a side, so the slam lands on the other', () => {
    const s = shop(['Life', 'Mana', 'Cold', 'Dex', 'Es']), way = s.ways.find(w => w.id === 'block-0')!, start = item(s, ['Life', 'Mana', 'Cold', 'Dex']), rnd = random(5)
    for (let i = 0; i < 300; i++) { const x = play(s, way, start, rnd)!; expect(x.mods).toHaveLength(5); expect(x.mods[4].side).toBe('Prefix') }
    expect(reasons(way, s.model.state(readItem(s, start)), { places: 3, wants: [0, 0, 1, 1, 0] })[0].text).toMatch(/ultimo posto tra i suffissi/)
    // with two places to fill one craft is not enough
    expect(play(s, way, item(s, ['Life', 'Mana', 'Cold']), rnd)).toBeNull()
  })
  it('a locked side is never touched, and the Annulment may hit the lock itself', () => {
    const s = shop(['Life', 'Mana', 'Es', 'Cold', 'Fire']), way = s.ways.find(w => w.id === 'lock-0-3-annul')!, start = item(s, ['Life', 'Mana', 'Es', 'Cold', 'Str']), rnd = random(9), runs = 6000
    let none = 0
    for (let i = 0; i < runs; i++) { const x = play(s, way, start, rnd)!; expect(x.mods.filter(m => m.side === 'Prefix')).toHaveLength(3); if (x.mods.length === 5) none++ }
    // two suffixes and the lock, which takes the third place
    expect(none / runs).toBeCloseTo(1 / 3, 1)
    const out = s.model.run(way.ops, readItem(s, start))!
    expect([...out.values()].reduce((n, x) => n + x, 0)).toBeCloseTo(1, 9)
    expect(out.get(readItem(s, start))).toBeCloseTo(1 / 3, 9)
  })
})

describe('places of the item', () => {
  const t = buildTarget('poe2', data, base, 84), pool = { list: t.list.map(s => ({ ...s, tiers: s.tiers })), most: 3 } as unknown as Parameters<typeof slotsOf>[2]
  const m = (id: string, x: Partial<CraftMod> = {}): CraftMod => ({ key: key(id), side: mods.find(y => y.id === id)!.type, group: id.toLowerCase(), tier: 2, level: 1, affix: id, text: [id], ...x })
  const kinds = (mods: CraftMod[], wants: [string, number][], place: [string, string][] = []) => slotsOf({ rarity: 2, mods }, new Map(wants.map(([id, n]) => [key(id), n])), pool, new Map(place.map(([a, b]) => [key(a), b]))).map(s => `${s.kind}${s.want ? `:${s.want.group}` : ''}`)
  it('tells what stays, what changes and what is still to come', () => {
    expect(kinds([m('Life'), m('Mana', { tier: 1 }), m('Str', { fractured: true }), m('Cold')], [['Life', 1], ['Mana', 1], ['Fire', 1]], [['Fire', key('Cold')]])).toEqual(['up:life', 'keep:mana', 'free', 'fixed', 'swap:fire', 'free'])
    // without a place of its own a new one goes where there is room, then on what may go
    expect(kinds([m('Cold'), m('Dex'), m('Str')], [['Fire', 1], ['Dex', 2]])).toEqual(['free', 'free', 'free', 'swap:fire', 'keep:dex', 'loose'])
  })
  it('says which side the next modifier goes to', () => {
    const full = ['Life', 'Mana', 'Es'].map(x => m(x)), say = (mods: CraftMod[]) => rule({ rarity: 2, mods }, 3, 'poe2')
    expect(say(full)).toMatch(/^Prefissi pieni: .* tra i suffissi/)
    expect(say([...full, m('Cold'), m('Dex'), m('Str')])).toMatch(/dallo stesso lato/)
    expect(say([m('Life')])).toMatch(/Sinistral \(prefissi\) o Dextral \(suffissi\)/)
  })
})
