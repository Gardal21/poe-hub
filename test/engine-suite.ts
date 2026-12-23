import fs from 'node:fs'
import zlib from 'node:zlib'
import { afterAll, describe, expect, it } from 'vitest'
import { addBuild, buildSummary, convert, deleteBuild, editBuild, listBuilds, listUpgrades, run, saveUpgrade } from '../server/builds.ts'
import { change, editDiary, listDiary, restore } from '../server/diary.ts'
import { engineInfo, stopEngine } from '../server/engine.ts'
import { treeOf } from '../server/tree.ts'
import type { Game } from '../shared/types.ts'
import { RING_POE1, RING_POE2 } from './items.ts'

export const xml = (g: Game) => fs.readFileSync(new URL(`fixtures/${g}.xml`, import.meta.url), 'utf8')
export const code = (s: string) => zlib.deflateSync(s).toString('base64').replaceAll('+', '-').replaceAll('/', '_')

const stat = (s: string, name: string) => Number(s.match(new RegExp(`stat="${name}" value="([^"]+)"`))![1])

/** One file per game calls this, so the two engines start and run side by side. */
export const engineSuite = (g: Game) => describe(`engine ${g}`, () => {
  const has = !!engineInfo(g)
  let id = 0
  afterAll(() => stopEngine(g))

  it.skipIf(!has)('imports a build and gets the numbers Path of Building saved', async () => {
    id = (await addBuild({ game: g, code: code(xml(g)), name: 'Prova' })).id
    const s = await buildSummary(id)
    expect(s.level).toBe(92)
    expect(s.profile.Life).toBe(stat(xml(g), 'Life'))
    // a new Path of Building release may rebalance the skill: only a large jump is a fault
    expect(s.profile.DPS / stat(xml(g), 'CombinedDPS')).toBeGreaterThan(0.5)
    expect(s.profile.DPS / stat(xml(g), 'CombinedDPS')).toBeLessThan(2)
  }, 60_000)
  it.skipIf(!has)('answers every request without changing the build', async () => {
    const before = (await buildSummary(id)).profile
    const ask = (cmd: string, params = {}) => run({ id, cmd, params })
    const belts = (await ask('uniques', { slot: 'Belt', limit: 5 })).list
    expect(belts).toHaveLength(5)
    // every suggestion comes with the whole list of what moves and the worth of each line
    expect(belts[0].diff.length).toBeGreaterThan(0)
    expect(belts[0].gives.length).toBeGreaterThan(0)
    const { list } = await ask('bases', { slot: 'Belt' })
    expect(list.length).toBeGreaterThan(3)
    const [good, poor] = [await ask('rare', { slot: 'Belt', base: list[0].name, ilvl: 84, tier: 1, weight: 0 }), await ask('rare', { slot: 'Belt', base: list[0].name, ilvl: 84, tier: 5, weight: 0 })]
    expect(good.mods.length).toBeGreaterThan(2)
    expect(good.result.ehp).toBeGreaterThan(poor.result.ehp)
    expect((await ask('supports')).present.length).toBeGreaterThan(0)
    expect(Array.isArray((await ask('nodes', { distance: 4 })).add)).toBe(true)
    expect((await ask('anoints')).list.length).toBeGreaterThan(10)
    await expect(ask('load')).rejects.toThrow('comando sconosciuto')
    // the same request after all of the above: nothing may have leaked into the build
    editBuild({ id, group: 99 }); editBuild({ id, group: 1 })
    const other = (await addBuild({ game: g, code: code(xml(g)), name: 'Altra' })).id
    editBuild({ id: other, group: 1 })
    expect((await buildSummary(other)).profile).toEqual(before)
    deleteBuild(other)
    expect(listBuilds(g).find(b => b.active)?.id).toBe(id)
  }, 60_000)
  it.skipIf(!has)('converts into a copy and keeps the original', async () => {
    const copy = await convert(id)
    expect(copy.id).not.toBe(id)
    expect(listBuilds(g)).toHaveLength(2)
    deleteBuild(copy.id)
  }, 60_000)
  it.skipIf(!has)('compares a pasted item and keeps it among the upgrades', async () => {
    const ring = g === 'poe1' ? RING_POE1 : RING_POE2
    const { list } = await run({ id, cmd: 'compare', params: { items: [{ raw: ring }, { raw: 'niente' }] } })
    expect(list[0].slots.map((s: { slot: string }) => s.slot).sort()).toEqual(['Ring 1', 'Ring 2'])
    // the empty ring slot can only gain from life and resistances
    expect(list[0].slots.find((s: { slot: string }) => s.slot === 'Ring 2')).toMatchObject({ dps: 0, problems: [] })
    expect(list[0].slots.find((s: { slot: string }) => s.slot === 'Ring 2').ehp).toBeGreaterThan(5)
    expect(list[0].slots.find((s: { slot: string }) => s.slot === 'Ring 2').life).toBeGreaterThan(60)
    expect(list[1].error).toBeTruthy()
    saveUpgrade({ buildId: id, slot: 'Ring 2', name: 'Doom Turn', raw: ring, price: '1.5' })
    expect(await listUpgrades(id)).toMatchObject([{ name: 'Doom Turn', price: 1.5, change: { slot: 'Ring 2' } }])
    expect(() => saveUpgrade({ id: 1, price: 'tanto' })).toThrow('prezzo')
  }, 60_000)
  it.skipIf(!has)('changes the build for good, writes it in the diary and goes back', async () => {
    const start = (await buildSummary(id)).profile
    const { list } = await run({ id, cmd: 'uniques', params: { slot: 'Belt', limit: 1 } })
    await change({ id, items: [{ slot: 'Belt', raw: list[0].raw }] })
    const node = (await run({ id, cmd: 'nodes', params: { distance: 6, weight: 1 } })).add[0]
    if (node) await change({ id, alloc: node.id })
    const diary = listDiary(id)
    expect(diary.map(d => d.kind)).toEqual(node ? ['albero', 'item', 'inizio'] : ['item', 'inizio'])
    expect(diary.at(-2)!.changes).toMatchObject([{ kind: 'item', slot: 'Belt', to: list[0].item.name }])
    if (node) expect(diary[0].changes[0].got).toContain(node.name)
    editDiary({ id: diary[0].id, note: 'provato in mappa' })
    await restore({ id: diary.at(-1)!.id })
    expect((await buildSummary(id)).profile).toEqual(start)
    expect(listDiary(id)[0].kind).toBe('ripristino')
    expect(listDiary(id)[1].note).toBe('provato in mappa')
  }, 60_000)
  it.skipIf(!has)('promises for a change exactly what the change then does', async () => {
    const s = await buildSummary(id), start = s.profile
    expect(s.points).toBeGreaterThan(s.passives)
    const nodes = await run({ id, cmd: 'nodes', params: { distance: 5 } }), gems = await run({ id, cmd: 'supports' })
    const add = nodes.add[0], drop = nodes.drop.find((d: { path: number[] }) => !d.path.some(x => add.path.includes(x))), gem = gems.swap[0]
    const tries = [add && drop && { alloc: add.id, dealloc: [drop.id] }, gem && { gem: { name: gem.name, replaces: gem.replaces } }].filter(Boolean)
    expect(tries.length).toBeGreaterThan(0)
    const { list } = await run({ id, cmd: 'measure', params: { list: tries } })
    for (const [i, t] of tries.entries()) {
      await change({ id, ...t })
      const now = (await buildSummary(id)).profile
      expect((now.DPS / start.DPS - 1) * 100).toBeCloseTo(list[i].dps, 0)
      expect((now.TotalEHP / start.TotalEHP - 1) * 100).toBeCloseTo(list[i].ehp, 0)
      await restore({ id: listDiary(id).at(-1)!.id })
      expect((await buildSummary(id)).profile).toEqual(start)
    }
  }, 60_000)
  it.skipIf(!has)('draws the tree of the build', async () => {
    const t = await treeOf(id), known = new Set(t.nodes.map(n => n.id))
    expect(t.nodes.length).toBeGreaterThan(1500)
    expect(t.links.every(([a, b]) => known.has(a) && known.has(b))).toBe(true)
    expect((await buildSummary(id)).nodes.filter(n => !known.has(n.id))).toEqual([])
    deleteBuild(id)
  }, 60_000)
})
