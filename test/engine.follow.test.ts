import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import { addBuild, buildSummary, chooseVersion, editBuild } from '../server/builds.ts'
import { engineInfo, stopEngine } from '../server/engine.ts'
import { follow, followNodes, followPath, followSources, followWorth } from '../server/follow.ts'
import { addRefs } from '../server/refs.ts'
import { code } from './engine-suite.ts'

const g = 'poe2', GAS = fs.readFileSync(new URL('fixtures/gas-arrow.xml', import.meta.url), 'utf8')
/** Somebody else with the same skill: another ring, one support less, a tree without its last nodes, and a second tree for the levelling. */
const RING = 'Rarity: RARE\nProva\nRuby Ring\nImplicits: 0\n+90 to maximum Life\n+40% to Lightning Resistance\nAdds 20 to 35 Fire damage to Attacks'
const spec = GAS.match(/<Spec [\s\S]*?<\/Spec>/)![0], tree = (title: string, keep: number) => spec.replace(/nodes="([^"]*)"/, (_, n: string) => `nodes="${n.split(',').slice(0, keep).join()}"`).replace('<Spec ', `<Spec title="${title}" `)
const GUIDE = GAS.replace(/<Gem [^>]*nameSpec="Heavy Projectiles II"[^>]*(\/>|>[\s\S]*?<\/Gem>)/, '').replace('<ItemSet ', `<Item id="900">${RING}</Item><ItemSet `).replace('itemId="8"', 'itemId="900"')
  .replace(spec, tree('Lv 1-60', 30) + tree('Lv 61-100', 200))

describe.skipIf(!engineInfo(g))('a build beside another one', () => {
  let id = 0, from = ''
  beforeAll(async () => {
    id = (await addBuild({ game: g, code: code(GAS), name: 'Mia' })).id
    const r = await addRefs({ id, text: code(GUIDE) })
    expect(r).toMatchObject({ added: 1, failed: [] })
    from = `ref:${r.ids[0]}`
  }, 60_000)
  afterAll(() => stopEngine(g))

  it('shows both at the moment of the guide that suits the character', async () => {
    expect(followSources(id)).toEqual([expect.objectContaining({ key: from, what: 'ref', stages: 2 })])
    const f = await follow({ id, from })
    expect([f.by, f.versions!.now.tree, f.sameSkill, f.sameClass, f.later]).toEqual(['level', 2, true, true, undefined])
    expect(f.slots.filter(s => !s.same).map(s => [s.slot, s.theirs?.name])).toEqual([['Ring 1', 'Prova']])
    const ring = f.slots.find(s => s.slot === 'Ring 1')!
    expect(ring.gaps.filter(x => x.theirs !== undefined).map(x => x.text)).toContain('+40% to Lightning Resistance')
    expect(ring.type).toBe('Ring')
    expect(f.gems[0]).toMatchObject({ main: true, missing: [], extra: [expect.objectContaining({ name: 'Heavy Projectiles II' })] })
    // an earlier moment, asked for by hand
    const early = await follow({ id, from, stage: { tree: 1 } })
    expect([early.by, early.versions!.now.tree, early.later]).toEqual([null, 1, { tree: 2, name: 'Lv 61-100' }])
    expect(early.them.passives).toBeLessThan(f.them.passives)
    expect(early.tree.leave.length).toBeGreaterThan(f.tree.leave.length)
  }, 60_000)
  it('measures on this build what following it would do, and puts the pieces in order', async () => {
    const w = await followWorth({ id, from }), p = await followPath({ id, from })
    expect(w.gems!.dps).toBeLessThan(0)
    // the only piece that differs: alone, as a slot and as the whole gear it is the same change
    expect(w.slots['Ring 1'].dps).toBeCloseTo(w.gear!.dps, 1)
    expect([...p.steps.map(s => s.slot), ...p.rest]).toEqual(['Ring 1'])
    const n = await followNodes({ id, from, stage: { tree: 1 } }), mine = new Set((await buildSummary(id)).nodes.map(x => x.id))
    expect(n.drop.length).toBeGreaterThan(3)
    expect(n.drop.every(x => mine.has(x.id))).toBe(true)
  }, 60_000)
  it('compares with another build of the hub, and refuses what is gone', async () => {
    const other = (await addBuild({ game: g, code: code(GUIDE.replace('Lv 1-60', 'Act 1').replace('Lv 61-100', 'Endgame')), name: 'Altra' })).id
    expect(followSources(id).map(s => s.what)).toEqual(['ref', 'build'])
    expect(followSources(other).map(s => s.what)).toEqual(['build', 'self'])
    // the same build at its next moment, not at the one it is already in
    await chooseVersion({ id: other, tree: 1 })
    const next = await follow({ id: other, from: `build:${other}` })
    expect([next.by, next.versions!.now.tree]).toEqual(['next', 2])
    editBuild({ id: other, name: 'Rinominata' })
    expect((await follow({ id, from: `build:${other}` })).source.name).toBe('Rinominata')
    await expect(follow({ id, from: 'ref:999' })).rejects.toThrow('non c\'è più')
  }, 60_000)
})
