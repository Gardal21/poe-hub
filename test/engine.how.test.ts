import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import { addBuild, buildSummary, editBuild, run } from '../server/builds.ts'
import { TIERS } from '../server/targets.ts'
import { askBuild, engineInfo, solve, stopEngine } from '../server/engine.ts'
import type { BuildSummary, NodeResult, SkippedSupport, SupportResult, Target } from '../shared/types.ts'
import { code } from './engine-suite.ts'

/** A Gas Arrow Infiltrator as the game exports it: the damage is an explosion that something else has to set off, without critical hits
 *  and all of it fire, with "Chilled" ticked in the configuration. Path of Building alone gets all of this wrong. */
const GAS = fs.readFileSync(new URL('fixtures/gas-arrow.xml', import.meta.url), 'utf8'), g = 'poe2'

describe.skipIf(!engineInfo(g))('how a build works', () => {
  let id = 0, s: BuildSummary
  const plain = { key: 'gas', xml: GAS, group: null }
  beforeAll(async () => { id = (await addBuild({ game: g, code: code(GAS), name: 'Gas Arrow' })).id; s = await buildSummary(id) }, 60_000)
  afterAll(() => stopEngine(g))

  it('measures the explosion, not the arrow, and sees what sets it off', () => {
    const p = s.plan!
    expect(p.parts!.map(x => x.name)).toEqual(['Arrow', 'Gas Cloud', 'Explosion'])
    expect([p.part, p.auto, p.area, p.style, p.crit]).toEqual([3, true, true, 'still', false])
    expect(p.damage).toEqual([{ type: 'Fire', share: 1 }])
    expect(s.profile.DPS).toBeCloseTo(p.parts![2].dps, 0)
    expect(p.needs[0]).toMatchObject({ what: 'detonator', ok: true })
    expect(p.needs[0].by).toContainEqual({ skill: 'Flamewalker', slot: 'Boots' })
    expect(p.pieces.map(x => [x.item, x.why])).toEqual([['Birth of Fury', 'detonator'], ['The Flame of Hope', 'copies']])
    // all its damage is fire: nobody chills
    expect(p.ignored).toContainEqual({ state: 'Chilled', asks: 'Cold' })
  })
  it('says what every gem does and what it is there for', () => {
    const gems = s.groups.flatMap(x => x.gems), of = (n: string) => gems.find(x => x.name === n)!
    expect(of('Gas Arrow').role).toBe('main')
    expect(of('Gas Arrow').text!.parts.map(x => x.name)).toContain('Explosion')
    expect(of('Gas Arrow').text!.cost).toMatch(/Mana/)
    expect(of('Flamewalker').role).toBe('detonator')
    expect(of('Heavy Projectiles II').text!.parts[0].lines.join()).toMatch(/15% more Damage/)
    expect(of('Wind Dancer').text!.reserves).toBe('30 Spirit')
  })
  it('does not offer supports that ask for another way of playing', async () => {
    const r = await run({ id, cmd: 'supports' }) as { add: SupportResult[]; swap: SupportResult[]; skip: SkippedSupport[]; useful: SupportResult[] }
    const offered = [...r.add, ...r.swap].map(x => x.name)
    for (const n of ['Hit and Run', "Zerphi's Infamy", 'Close Combat', 'Garukhan', 'Inexorable']) expect(offered.filter(x => x.includes(n))).toEqual([])
    expect(r.skip.find(x => x.name === 'Hit and Run')!.cost).toMatch(/spostato/)
    // from where an archer stands it is among the best
    expect(r.add.slice(0, 3).map(x => x.name)).toContain('Longshot II')
    expect(r.useful.find(x => x.name.startsWith('Magnified Area'))!.good).toMatch(/area/)
    // one step of each at a time
    expect(new Set(offered.map(x => x.replace(/ [IVX]+$/, ''))).size).toBe(new Set(r.add.map(x => x.name.replace(/ [IVX]+$/, ''))).size)
  }, 60_000)
  it('gives nothing for critical hits or for chill, and shows them in full to who tries them', async () => {
    const quiver = (await run({ id, cmd: 'uniques', params: { slot: 'Weapon 2', limit: 40 } })).list.find((u: { item: { name: string } }) => u.item.name === "Asphyxia's Wrath")
    expect(quiver.gives.filter((x: { text: string; dps: number }) => /Chill/.test(x.text)).every((x: { dps: number }) => Math.abs(x.dps) < 0.1)).toBe(true)
    const ring = (a: string) => `Rarity: RARE\nProva\nRuby Ring\nImplicits: 0\n${a}`, slot = 'Ring 1'
    const [none, crit] = (await run({ id, cmd: 'compare', params: { items: [{ raw: ring('+1 to Strength'), slot }, { raw: ring('38% increased Critical Hit Chance'), slot }] } })).list
    expect(crit.slots[0].dps).toBeGreaterThan(none.slots[0].dps + 1)
    const wanted = (await run({ id, cmd: 'rare', params: { slot, base: 'Ruby Ring', ilvl: 82, tier: 1, weight: 1 } })).valuable as { text: string; gain: number }[]
    expect(wanted.filter(m => /Critical/.test(m.text)).every(m => m.gain < 0.1)).toBe(true)
  }, 60_000)
  it('suggests passives for what they do, not for the attributes on the way', async () => {
    const { add } = await run({ id, cmd: 'nodes', params: { distance: 8 } }) as { add: NodeResult[] }
    expect(add.length).toBeGreaterThan(5)
    expect(add.filter(n => /Critical/.test(n.lines.join()) && n.lines.length === 1)).toEqual([])
    const far = add.find(n => n.points > 2)!
    // in the order they are taken, the first next to what is already there
    expect(far.steps!.map(x => x.id).reverse()).toEqual(far.path.filter(x => x !== far.id))
  }, 60_000)
  it('takes the word of the player', async () => {
    editBuild({ id, prefs: { locks: {}, skip: [], plan: { crit: true, style: 'moving', part: 1, skill: 'Gas Arrow', nonsense: 1 } } })
    const now = await buildSummary(id)
    expect(now.plan).toMatchObject({ crit: true, critAuto: false, style: 'moving', part: 1 })
    expect(now.profile.DPS).toBeLessThan(s.profile.DPS / 5)
    const r = await run({ id, cmd: 'supports' }) as { add: SupportResult[] }
    expect(r.add.find(x => x.name === 'Hit and Run')!.cost).toMatch(/spostato/)
    editBuild({ id, prefs: { locks: {}, skip: [] } })
    expect((await buildSummary(id)).profile).toEqual(s.profile)
  }, 60_000)
  it('keeps the unique items the build stands on, and looks for no critical hits', async () => {
    const t = TIERS.massimo
    const r = await solve(g, plain, { cmd: 'bis', weight: .6, tier: t.tier, mods: t.mods, ilvl: 82, locks: {}, skip: [] } as { cmd: string }, () => {}, new AbortController().signal) as Target
    expect(r.kept.map(k => k.slot)).toContain('Boots')
    expect(r.kept.find(k => k.slot === 'Boots')!.reason).toMatch(/Flamewalker fa esplodere Gas Arrow/)
    expect(r.items.flatMap(i => i.item.lines).filter(l => /Critical/.test(l))).toEqual([])
    // what stays is still the same item: only its runes may change
    for (const i of r.items.filter(i => i.runes && !i.moved)) expect(r.kept.map(k => [k.slot, k.item!.name])).toContainEqual([i.slot, i.item.name])
    expect(['Fire', 'Cold', 'Lightning'].map(e => r.profile[`${e}Resist`] >= 75)).toEqual([true, true, true])
    // the bow worn for the skill it gives goes on giving it from the other set, and leaves its place to one that deals damage
    const [bow, spare] = ['Weapon 1', 'Weapon 1 Swap'].map(n => r.items.find(i => i.slot === n)!)
    expect(spare.item.name).toBe('The Flame of Hope')
    expect(spare.moved!.from).toBe('Weapon 1')
    expect(bow.item.name).not.toBe(spare.item.name)
    expect(r.profile.DPS).toBeGreaterThan(s.profile.DPS * 2)
    const quiver = r.items.find(i => i.slot === 'Weapon 2')!
    expect([quiver.item.name, quiver.others[0]?.item.name]).not.toContain("Asphyxia's Wrath")
  }, 120_000)
  it('starts over when the gear changes', async () => {
    // off with the boots: nothing sets off the clouds any more, and the search looks for something that does
    const bare = { key: 'bare', xml: GAS.replace(/<Slot itemId="6"[^>]*\/>/, '').replace('mainSocketGroup="1"', 'mainSocketGroup="1" '), group: null }
    const p = (await askBuild(g, bare, null))!.plan!
    expect(p.needs[0].ok).toBe(false)
    expect(p.needs[0].by).toEqual([{ node: 'Leave No Trace', idle: true }])
  }, 60_000)
  it('knows the ground a body armour sets on fire through a charm, and who fights up close', async () => {
    const pieces = `<Item id="900">Rarity: UNIQUE\nPragmatism\nMaji Platemail\nImplicits: 0\n230% increased Armour and Evasion\nCharms cannot be Used\nGrants Wildwood Empowerment Bonuses based on your Charms\n+2 Charm Slot</Item>`
      + `<Item id="901">Rarity: UNIQUE\nBeira's Anguish\nDousing Charm\nImplicits: 0\n(20-25)% Chance to gain a charge when you kill an enemy</Item>`
    const xml = GAS.replace(/<Slot itemId="6"[^>]*\/>/, '').replace(/<Slot [^>]*name="Body Armour"\/>/, '').replace(/<Slot [^>]*name="Charm 1"\/>/, '').replace('<ItemSet ', `${pieces}<ItemSet `)
      .replace(/(<ItemSet [^>]*>)/, '$1<Slot itemId="900" name="Body Armour"/><Slot active="true" itemId="901" name="Charm 1"/>').replace('Heavy Projectiles II', 'Close Combat II')
    const b = (await askBuild(g, { key: 'charm', xml, group: null }, null))!, p = b.plan!
    expect(p.needs[0].ok).toBe(true)
    expect(p.needs[0].by).toContainEqual(expect.objectContaining({ item: 'Pragmatism', charm: "Beira's Anguish", slot: 'Body Armour' }))
    expect(p.pieces).toContainEqual({ slot: 'Body Armour', item: 'Pragmatism', skill: "Beira's Anguish", why: 'ground' })
    expect([p.style, p.styleWhy]).toEqual(['melee', 'Close Combat II'])
    // what the charm gives for good, and the lines a trade search needs
    const charm = b.slots.find((x: { slot: string }) => x.slot === 'Charm 1')!.item!
    expect(charm.always!.join()).toMatch(/Ignited Ground/)
    expect(charm.trade).toContainEqual(expect.objectContaining({ lo: '20% Chance to gain a charge when you kill an enemy', hi: '25% Chance to gain a charge when you kill an enemy' }))
  }, 60_000)
  it('counts nothing that only lasts as long as a charm', async () => {
    const jewel = (a: string) => `Rarity: RARE\nProva\nRuby Ring\nImplicits: 0\n${a}`, slot = 'Ring 1'
    const [none, some] = (await run({ id, cmd: 'compare', params: { items: [{ raw: jewel('+1 to Strength'), slot }, { raw: jewel('30% increased Damage while you have an active Charm'), slot }] } })).list
    expect(Math.abs(some.slots[0].dps - none.slots[0].dps)).toBeLessThan(.1)
  }, 60_000)
})
