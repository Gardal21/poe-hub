import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { afterAll, describe, expect, it } from 'vitest'
import { forget } from '../server/answers.ts'
import { addBuild, buildSummary as summaryOf, chooseVersion, getBuild, loaded, convert, copyWith, deleteBuild, deleteUpgrade, editBuild, listBuilds, listGear, listUpgrades, readGear, run, saveUpgrade, treeFrom } from '../server/builds.ts'
import { db } from '../server/db.ts'
import { change, changedCode, editDiary, listDiary, restore } from '../server/diary.ts'
import { askBuild, engineInfo, stopEngine, study } from '../server/engine.ts'
import { type Study, addRefs, metaFor, refsState, saveStudies } from '../server/refs.ts'
import { poolFor } from '../server/craftjobs.ts'
import { improve } from '../server/improve.ts'
import { treeOf } from '../server/tree.ts'
import { explain } from '../shared/affixes.ts'
import { writeTreeLink } from '../shared/treelink.ts'
import type { Change, Game, NodeResult, Target, TreeDraft, TreeEdit, TreeNode } from '../shared/types.ts'
import { RING_POE1, RING_POE2 } from './items.ts'

export const xml = (g: Game) => fs.readFileSync(new URL(`fixtures/${g}.xml`, import.meta.url), 'utf8')
export const code = (s: string) => zlib.deflateSync(s).toString('base64').replaceAll('+', '-').replaceAll('/', '_')

/** The same build with a second tree still to be started, one item for it, and its gems one place further down. */
export const severalTrees = (g: Game) => {
  const x = xml(g), [spec] = x.match(/<Spec [^>]*>[\s\S]*?<\/Spec>/)!, [gems] = x.match(/<Skill [\s\S]*?<\/Skill>/)!, [slot] = x.match(/<Slot [^>]*itemId="[1-9]\d*"[^>]*\/>/)!
  return x.replace(spec, `${spec.replace('<Spec ', '<Spec title="Finale" ')}<Spec title="^2Primi passi {a}" ${spec.match(/ascend\S+ (?:ascend\S+ )?classId\S+(?: classInternalId\S+)?/)![0]} masteryEffects="" nodes="" treeVersion="${spec.match(/treeVersion="([^"]+)/)![1]}"></Spec>`)
    .replace('</ItemSet>', `</ItemSet><ItemSet id="2" title="Un pezzo {a}">${slot}</ItemSet>`)
    .replace('</SkillSet>', `</SkillSet><SkillSet id="2" title="Prime gemme {a}"><Skill enabled="true" label="" mainActiveSkill="1"></Skill>${gems}</SkillSet>`)
}

/** Always worked out again: a kept answer would hide a build that something has changed. */
const buildSummary = (id: number) => { forget(); return summaryOf(id) }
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
  it.skipIf(!has)('finds what makes an item better, and what is left for one that takes no modifiers', async () => {
    const gear = await listGear(id), piece = gear.find(x => !x.unique && !x.corrupted && x.mods.length > 1 && x.slot !== 'Weapon 1 Swap')!
    const at = { game: g, base: piece.item.base, ilvl: Number(/Item Level: (\d+)/.exec(piece.raw)?.[1] ?? 84), influences: piece.influences }
    const item = { rarity: 2 as const, mods: explain(piece.mods, (await poolFor(at)).list) }
    const ask = (raw: string, of?: object) => improve({ ...at, id, tier: 'massimo', raw, slot: piece.slot, item: of })
    const r = await ask(piece.raw, item)
    expect(r.slot).toBe(piece.slot)
    expect(r.mods).toHaveLength(piece.mods.length)
    expect(r.steps.length).toBeGreaterThan(0)
    // everything proposed helps, breaks nothing and says how to get there
    for (const s of r.steps.filter(s => s.kind !== 'anoint')) expect([s.id, s.gain.score > 0, s.gain.problems, !!(s.wants ?? s.parts)]).toEqual([s.id, true, [], true])
    const best = r.steps.filter(s => s.kind === 'add' || s.kind === 'swap').sort((a, b) => b.gain.score - a.gain.score)[0], all = r.steps.find(s => s.kind === 'all')
    if (all) expect(all.gain.score).toBeGreaterThanOrEqual(best.gain.score)
    // a corrupted one takes runes at most
    const spoiled = await ask(`${piece.raw}\nCorrupted`)
    expect(spoiled.steps.every(s => s.kind === 'runes')).toBe(true)
  }, 90_000)
  it.skipIf(!has)('lists the gear a craft can start from, with what is on it', async () => {
    const ring = g === 'poe2' ? RING_POE2 : RING_POE1
    saveUpgrade({ buildId: id, slot: 'Ring 1', name: 'Prova', raw: ring })
    const gear = await listGear(id), worn = gear.filter(x => !x.kept), kept = gear.filter(x => x.kept)
    expect(worn.length).toBeGreaterThan(0)
    expect(worn.every(x => !!x.unique === (x.item.rarity === 'UNIQUE') && x.raw.includes(x.item.base))).toBe(true)
    expect(worn.some(x => x.mods.length > 2 && x.mods.every(m => m.text))).toBe(true)
    expect(kept).toHaveLength(1)
    expect(kept[0].slot).toBe('Ring 1')
    expect(kept[0].mods.length).toBeGreaterThan(1)
    expect(await readGear({ build: id, raw: ring })).toMatchObject({ item: { base: kept[0].item.base }, mods: kept[0].mods })
    await expect(readGear({ build: id, raw: 'niente' })).rejects.toThrow('Non riconosco')
    for (const u of await listUpgrades(id)) deleteUpgrade(u.id)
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
  it.skipIf(!has)('compares two items with each other', async () => {
    const ring = g === 'poe1' ? RING_POE1 : RING_POE2, better = ring.replace(/^\+\d+\(\d+-\d+\) to maximum Life/m, '+160 to maximum Life').replace('Doom Turn', 'Doom Loop')
    expect(better).toContain('+160')
    const one = async (slot: string, raw?: string, against?: string) => (await run({ id, cmd: 'compare', params: { slot, against, items: [{ raw, slot }] } })).list[0].slots[0]
    // what separates two items is what separates each of them from today's
    const [a, b, both] = [await one('Ring 2', ring), await one('Ring 2', better), await one('Ring 2', better, ring)]
    expect(both.replaces).toContain('Doom Turn')
    expect(both.life).toBeCloseTo(b.life - a.life, 3)
    expect(both.score).toBeGreaterThan(1)
    expect((await one('Ring 2', ring, better)).score).toBeLessThan(-1)
    expect(await one('Ring 2', ring, ring)).toMatchObject({ dps: 0, ehp: 0, score: 0, diff: [] })
    // the ring worn today, against the pasted one
    const [mine, back] = [await one('Ring 1', ring), await one('Ring 1', undefined, ring)]
    expect(back.life).toBeCloseTo(-mine.life, 3)
    await expect(one('Belt', ring, ring)).rejects.toThrow('non va in questo slot')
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
  it.skipIf(!has)('tries gear and gems together without touching the build', async () => {
    const s = await buildSummary(id), group = s.groups.find(x => x.index === s.mainGroup)!
    const gems = group.gems.map(x => ({ name: x.name, level: x.level, quality: x.quality, on: x.on }))
    const { list, worn } = await run({ id, cmd: 'catalog', params: { slot: 'Belt' } })
    expect(list.length).toBeGreaterThan(5)
    // what is already there makes no difference
    const same = await run({ id, cmd: 'trial', params: { items: worn ? [{ slot: 'Belt', raw: worn }] : [], groups: [{ index: group.index, gems }] } })
    expect(same.total).toMatchObject({ dps: 0, ehp: 0, problems: [] })
    const edits = { items: [{ slot: 'Belt', raw: list[0].raw }, { slot: 'Amulet', raw: null }], groups: [{ index: group.index, gems: [{ ...gems[0], level: 1 }, ...gems.slice(1, -1)] }] }
    const t = await run({ id, cmd: 'trial', params: edits })
    expect(t.parts.map((p: { slot?: string; group?: number }) => p.slot ?? p.group)).toEqual(['Belt', 'Amulet', group.index])
    expect(t.total.dps).toBeLessThan(-10)
    expect(t.parts[2].dps).toBeLessThan(-10)
    expect((await buildSummary(id)).profile).toEqual(s.profile)
    // the code to take away, and the build itself once the trial is kept, are what was promised
    const away = (await addBuild({ game: g, code: (await changedCode({ id, ...edits })).code, name: 'Portata via' })).id
    editBuild({ id: away, group: s.mainGroup })
    expect((await buildSummary(away)).profile.DPS).toBeCloseTo(t.after.DPS, 0)
    deleteBuild(away)
    editBuild({ id, active: true })
    await change({ id, ...edits })
    const now = (await buildSummary(id)).profile
    expect((now.DPS / s.profile.DPS - 1) * 100).toBeCloseTo(t.total.dps, 0)
    expect((now.TotalEHP / s.profile.TotalEHP - 1) * 100).toBeCloseTo(t.total.ehp, 0)
    await restore({ id: listDiary(id).at(-1)!.id })
    // supports that work with the skill, among all the gems there are
    const all = (await run({ id, cmd: 'gems' })).list, fits = (await run({ id, cmd: 'fits', params: { group: group.index } })).list
    expect(all.length).toBeGreaterThan(300)
    expect(fits.length).toBeGreaterThan(10)
    expect(fits.length).toBeLessThan(all.filter((x: { support: boolean }) => x.support).length)
  }, 60_000)
  it.skipIf(!has)('looks for the best gear from the build and from what others wear, not from what is worn', async () => {
    const s = await buildSummary(id), row = getBuild(id), free = ['Belt', 'Gloves']
    const locks = Object.fromEntries(s.slots.filter(x => !free.includes(x.slot)).map(x => [x.slot, true]))
    const bis = async (text: string, meta?: object) => askBuild(g, { ...loaded(row), key: String(Math.random()), xml: text }, { cmd: 'bis', weight: .5, tier: 2, mods: 5, ilvl: 82, locks, skip: [], meta } as { cmd: string }) as Promise<Target>
    const own = loaded(row).xml, bare = own.replace(/<Slot [^>]*>/g, m => (free.some(f => m.includes(`name="${f}"`)) ? m.replace(/itemId="\d+"/, 'itemId="0"') : m))
    const names = (t: Target) => t.items.map(i => `${i.slot}: ${i.item.name}, ${i.item.base}`)
    const [dressed, naked] = [await bis(own), await bis(bare)]
    expect(names(dressed).length).toBe(2)
    expect(names(dressed)).toEqual(names(naked))
    // down to the last modifier: the search neither looks at what is worn nor changes its mind from one run to the next
    expect(dressed.items.map(i => i.raw)).toEqual(naked.items.map(i => i.raw))
    const rare = dressed.items.find(i => i.valuable)!
    expect(rare.valuable!.mods.filter(m => m.hash && m.roll).length).toBeGreaterThan(5)
    // the same build, worn by somebody else with a unique nobody would calculate their way to
    const { list } = await run({ id, cmd: 'uniques', params: { slot: 'Gloves', limit: 12 } })
    const odd = list.find((u: { item: { name: string } }) => !names(dressed).some(n => n.includes(u.item.name)))
    const { done, errors } = await study<Study>(g, [own, 'niente'])
    expect(errors[1]).toBeTruthy()
    const other = { ...done[0]!, items: [...done[0]!.items.filter(i => i.slot !== 'Gloves'), { slot: 'Gloves', item: odd.item, type: 'Gloves', raw: odd.raw }] }
    saveStudies(row, [{ name: 'a', link: '', source: 'mano', study: other }, { name: 'b', link: '', source: 'mano', study: other }, { name: 'c', link: '', source: 'mano', study: { ...other, skill: 'Altro', gems: [] } }])
    const state = await refsState(id)
    expect(state.n).toBe(2)
    expect(state.slots.Gloves.uniques).toMatchObject([{ name: odd.item.name, n: 2 }])
    const told = await bis(own, await metaFor(row))
    expect((await bis(bare, await metaFor(row))).items.map(i => i.raw)).toEqual(told.items.map(i => i.raw))
    const gloves = told.items.find(i => i.slot === 'Gloves')!
    expect([gloves.item, ...gloves.others.map(o => o.item)].map(i => i.name)).toContain(odd.item.name)
  }, 120_000)
  it.skipIf(!has)('learns from the page of poe.ninja that counts who plays the build', async () => {
    const { list } = await run({ id, cmd: 'uniques', params: { slot: 'Gloves', limit: 12 } }), name = list.at(-1).item.name
    const { id: other } = await addBuild({ game: g, name: 'folla', code: code(loaded(getBuild(id)).xml) }) as { id: number }
    try {
      const page = (gloves: string) => `1,240 characters\nItems\n${gloves}\n62%\nNot An Item At All\n40%\nHeadhunter\n8.1%\nKeystones\n5%`
      expect(await addRefs({ id: other, text: page(name) })).toMatchObject({ added: 0, crowd: 2 })
      const state = await refsState(other)
      expect(state).toMatchObject({ n: 1240, codes: 0, refs: [], crowd: { n: 1240, uniques: 2 } })
      expect(state.slots.Gloves.uniques).toMatchObject([{ name, n: 769 }])
      expect(state.slots.Belt.uniques).toMatchObject([{ name: 'Headhunter', n: 100 }])
      expect((await metaFor(getBuild(other)))!.slots.Gloves.uniques[name]).toBeCloseTo(.62, 2)
      // a new page takes the place of the old one, and a page without items changes nothing
      await expect(addRefs({ id: other, text: 'Keystones 5%\nWitch 20%\nRanger 30%' })).rejects.toThrow('unici')
      expect((await refsState(other)).slots.Gloves.uniques).toHaveLength(1)
    } finally { deleteBuild(other) }
  }, 60_000)
  it.skipIf(!has)('draws the tree of the build', async () => {
    const t = await treeOf(id), known = new Set(t.nodes.map(n => n.id))
    expect(t.nodes.length).toBeGreaterThan(1500)
    expect(t.links.every(([a, b]) => known.has(a) && known.has(b))).toBe(true)
    // what grows from a cluster jewel is not part of the tree
    expect((await buildSummary(id)).nodes.filter(n => !known.has(n.id) && n.id < 65536)).toEqual([])
  }, 60_000)
  it.skipIf(!has)('tries changes of the tree on a draft, then makes them', async () => {
    const s = await buildSummary(id), tree = await treeOf(id)
    const draft = async (...edits: TreeEdit[]) => await run({ id, cmd: 'draft', params: { edits } }) as TreeDraft
    const ids = (d: { nodes: { id: number }[] | number[] }) => d.nodes.map(n => (typeof n === 'number' ? n : n.id)).sort((a, b) => a - b)
    const start = await draft()
    expect(ids(start)).toEqual(ids(s))
    expect([start.used, start.points]).toEqual([s.passives, s.points])
    // what a node does is what the suggestions said, and costs the points they said
    const { add, drop } = await run({ id, cmd: 'nodes', params: { distance: 5 } }) as { add: NodeResult[]; drop: NodeResult[] }
    const take: TreeEdit = { act: 'take', id: add[0].id }, leave: TreeEdit = { act: 'drop', id: drop.find(d => !d.path.some(n => add[0].path.includes(n)))!.id }
    const one = await draft(take)
    expect(one.used).toBe(start.used + add[0].points)
    expect(one.total!.dps).toBeCloseTo(add[0].dps, 1)
    expect(one.total!.ehp).toBeCloseTo(add[0].ehp, 1)
    // going back leaves nothing behind, and what cannot be done is said
    expect(ids(await draft(leave))).not.toContain(leave.id)
    const again = await draft()
    expect(ids(again)).toEqual(ids(start))
    expect(again.own).toEqual(start.own)
    expect((await draft(take, { act: 'take', id: add[0].id })).skipped).toEqual([1])
    // a node with a choice: a mastery next to a notable taken in PoE 1, an attribute already taken in PoE 2
    const has = new Set(start.nodes), beside = (n: TreeNode) => tree.links.some(([a, b]) => (a === n.id && has.has(b)) || (b === n.id && has.has(a)))
    const node = tree.nodes.find(n => n.options && (g === 'poe1' ? n.type === 'Mastery' && !has.has(n.id) && beside(n) : has.has(n.id) && start.own?.[n.id]?.pick))!
    const option = node.options!.find(o => o.value !== start.own?.[node.id]?.pick)!, pick: TreeEdit = { act: g === 'poe1' ? 'take' : 'choose', id: node.id, value: option.value }
    const picked = await draft(take, pick)
    expect(picked.skipped).toBeUndefined()
    expect(picked.own![node.id]).toMatchObject({ pick: option.value, lines: option.lines })
    const values = (await run({ id, cmd: 'draft', params: { edits: [take, pick], options: node.options!.map(o => o.value) } })).list as (Change | false)[]
    expect((values[node.options!.indexOf(option)] as Change).score).toBeCloseTo(picked.step!.score, 3)
    // the ascendancy can change, and an empty tree can be filled again
    const other = start.ascendancies.find(a => a.id !== start.ascendancy)!
    expect(await draft({ act: 'ascend', value: other.id })).toMatchObject({ ascendancy: other.id, ascendancyUsed: 0, used: start.used })
    const near = tree.nodes.find(n => n.id === add[0].id)!
    const empty = await draft({ act: 'clear' }), refilled = await draft({ act: 'clear' }, { act: 'take', id: near.id })
    expect(empty.nodes).toEqual([])
    expect(refilled.nodes).toContain(near.id)
    // the build saved is the one that was promised, in a copy and in place
    const edits = [take, leave, pick], end = await draft(...edits)
    const copy = (await copyWith({ id, edits })).id
    for (const at of [copy, id]) {
      if (at === id) { editBuild({ id, active: true }); expect((await buildSummary(id)).profile).toEqual(s.profile); await change({ id, edits }) }
      const now = await buildSummary(at)
      expect(ids(now)).toEqual(ids(end))
      expect((now.profile.DPS / s.profile.DPS - 1) * 100).toBeCloseTo(end.total!.dps, 1)
      expect((now.profile.TotalEHP / s.profile.TotalEHP - 1) * 100).toBeCloseTo(end.total!.ehp, 1)
    }
    deleteBuild(copy)
    deleteBuild(id)
  }, 90_000)
  it.skipIf(!has)('looks at another tree of the same code, with its gear and gems', async () => {
    const several = severalTrees(g), at = (await addBuild({ game: g, code: code(several), name: 'Guida' })).id, start = await buildSummary(at)
    expect(start.versions).toMatchObject({ tree: [{ name: 'Finale' }, { name: 'Primi passi', nodes: 0 }], now: { tree: 1, items: 1, gems: 1 } })
    expect(await chooseVersion({ id: at, tree: 2 })).toEqual({ followed: ['items', 'gems'] })
    const first = await buildSummary(at)
    expect(first.versions!.now).toMatchObject({ tree: 2, items: 2, gems: 2 })
    expect([first.passives, first.slots.filter(x => x.item).length, first.skill, first.mainGroup]).toEqual([0, 1, start.skill, 2])
    expect(first.profile.TotalEHP).toBeLessThan(start.profile.TotalEHP)
    expect(listDiary(at).map(d => d.kind)).toEqual(['versione', 'inizio'])
    // only the gear: the page can say that it is not the one of this tree
    await chooseVersion({ id: at, items: 1 })
    expect((await buildSummary(at)).versions!.apart).toEqual(['items'])
    // back where it was, and nothing to tell
    await chooseVersion({ id: at, tree: 1, gems: 1 })
    const back = await buildSummary(at)
    expect([back.profile, back.mainGroup, back.versions]).toEqual([start.profile, start.mainGroup, start.versions])
    expect(listDiary(at).map(d => d.kind)).toEqual(['inizio'])
    await expect(chooseVersion({ id: at, tree: 5 })).rejects.toThrow('non è più nella build')
    // a build in a file of Path of Building: the file stays as it is
    const file = path.join(os.tmpdir(), `poe-hub-${process.pid}-${g}.xml`)
    fs.writeFileSync(file, several)
    try {
      db.prepare('UPDATE builds SET file = ?, xml = NULL WHERE id = ?').run(file, at)
      await chooseVersion({ id: at, tree: 2 })
      const linked = await buildSummary(at)
      expect([linked.profile, linked.versions!.now]).toEqual([first.profile, first.versions!.now])
      await chooseVersion({ id: at, tree: 1, items: 1, gems: 1 })
      expect(getBuild(at).versions).toBeNull()
      expect((await buildSummary(at)).profile).toEqual(start.profile)
      expect(fs.readFileSync(file, 'utf8')).toBe(several)
    } finally { fs.rmSync(file); deleteBuild(at) }
  }, 90_000)
  it.skipIf(!has)('takes only the tree out of a link or of another code', async () => {
    const at = (await addBuild({ game: g, code: code(severalTrees(g)), name: 'Solo albero' })).id, whole = await buildSummary(at)
    await chooseVersion({ id: at, tree: 2, items: 1, gems: 1 })
    const draft = async (...edits: TreeEdit[]) => await run({ id: at, cmd: 'draft', params: { edits } }) as TreeDraft
    const sorted = (l: number[]) => [...l].sort((a, b) => a - b), want = sorted(whole.nodes.map(n => n.id)), before = await buildSummary(at)
    expect(before.passives).toBe(0)
    const own = await treeFrom({ id: at, text: code(xml(g)) }), edit: TreeEdit = { act: 'import', value: own.value }, got = await draft(edit)
    expect(got.skipped ?? got.lost).toBeUndefined()
    expect([sorted(got.nodes), got.used]).toEqual([want, whole.passives])
    // the official format, as other planners write it
    const spec = xml(g).match(/<Spec [^>]*>/)![0], number = (name: string) => Number(spec.match(new RegExp(` ${name}="(\\d+)`))![1])
    const picks = Object.fromEntries([...spec.matchAll(/\{(\d+),(\d+)\}/g)].map(m => [m[1], Number(m[2])]))
    const link = writeTreeLink('passive-skill-tree', { class: number('classId'), ascendancy: number('ascendClassId'), nodes: want.filter(n => n < 65536), picks })
    const { value } = await treeFrom({ id: at, text: link }), linked = await draft({ act: 'import', value, attribute: 'Dexterity' })
    expect([sorted(linked.nodes), linked.class, linked.ascendancy]).toEqual([want, got.class, got.ascendancy])
    if (g === 'poe2') expect(Object.values(linked.own!).some(o => o.pick === 'Dexterity')).toBe(true)
    // nodes this tree does not have are left out and counted, and a tree of something else is refused
    const wrong = [1, 2, 3]
    expect((await draft({ act: 'import', value: (await treeFrom({ id: at, text: writeTreeLink('passive-skill-tree', { class: 0, nodes: [...want.filter(n => n < 65536), ...wrong], picks }) })).value })).lost).toBe(3)
    const strange = await draft({ act: 'import', value: (await treeFrom({ id: at, text: writeTreeLink('passive-skill-tree', { class: 0, nodes: wrong }) })).value })
    expect([strange.skipped, strange.used]).toEqual([[0], 0])
    // saved, it is the same build
    await change({ id: at, edits: [edit] })
    const now = await buildSummary(at)
    expect([sorted(now.nodes.map(n => n.id)), now.profile]).toEqual([want, whole.profile])
    for (const [text, says] of [['', 'Incolla'], ['ciao', 'non valido'], ['https://poeplanner.com/abc', 'Non riconosco'], ['https://www.pathofexile.com/fullscreen-atlas-skill-tree/AAAABgAAAA==', 'atlas'], [link.slice(0, -40), 'incompleto'], [writeTreeLink('passive-skill-tree', { class: 1, nodes: [] }), 'vuoto'], [code(xml(g === 'poe1' ? 'poe2' : 'poe1')), 'build di PoE']])
      await expect(treeFrom({ id: at, text })).rejects.toThrow(says)
    deleteBuild(at)
  }, 90_000)
  it.skipIf(!has)('says when a node on the way is missing, and joins the tree again', async () => {
    const whole = await addBuild({ game: g, code: code(xml(g)), name: 'Intera' }), s = await buildSummary(whole.id), tree = await treeOf(whole.id)
    expect(s.cut).toBeUndefined()
    // a node on the way with a fair part of the tree behind it
    const mine = new Set(s.nodes.map(n => n.id)), ways = s.nodes.filter(n => !n.ascendancy && n.id < 65536 && tree.links.filter(([a, b]) => (a === n.id && mine.has(b)) || (b === n.id && mine.has(a))).length > 1)
    let gap = 0
    for (const n of ways) {
      const { used } = await run({ id: whole.id, cmd: 'draft', params: { edits: [{ act: 'drop', id: n.id }] } }) as TreeDraft
      if (s.passives - used > 7 && used > s.passives / 3) { gap = n.id; break }
    }
    expect(gap).toBeGreaterThan(0)
    deleteBuild(whole.id)
    const broken = severalTrees(g).replace(new RegExp(`(<Spec title="Finale"[^>]* nodes="[^"]*?)\\b${gap}\\b,?`), '$1'), at = (await addBuild({ game: g, code: code(broken), name: 'Spezzata' })).id, cut = await buildSummary(at)
    expect(cut.cut!.back).toBeGreaterThan(5)
    expect(cut.passives).toBeLessThan(s.passives - 5)
    const own = await treeFrom({ id: at, own: true }), d = await run({ id: at, cmd: 'draft', params: { edits: [{ act: 'import', value: own.value }] } }) as TreeDraft
    expect([d.lost, d.joined!.length > 0]).toEqual([undefined, true])
    for (const n of mine) if (n !== gap) expect(d.nodes).toContain(n)
    // a change of the other tree does not lose what is written of this one
    const written = getBuild(at).xml!.match(/<Spec [\s\S]*?<\/Spec>/)![0]
    await chooseVersion({ id: at, tree: 2 })
    const first = (await run({ id: at, cmd: 'nodes', params: { distance: 5 } })).add[0] as NodeResult
    await change({ id: at, edits: [{ act: 'take', id: first.id }] })
    expect((await buildSummary(at)).passives).toBeGreaterThan(0)
    expect(getBuild(at).xml).toContain(written)
    // a copy on the newest version closes the gaps of every tree
    const copy = await convert(at)
    expect(copy).toMatchObject({ of: 2, added: 0, addedElsewhere: d.joined!.length })
    await chooseVersion({ id: copy.id, tree: 1 })
    expect((await buildSummary(copy.id)).cut).toBeUndefined()
    deleteBuild(copy.id)
    deleteBuild(at)
  }, 90_000)
})
