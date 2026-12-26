import { describe, expect, it } from 'vitest'
import { readTreeLink, writeTreeLink } from '../shared/treelink.ts'
import { goesWith, inOrder, keep, levelsIn, stageFor, treeText, using, versionsOf, withGroup, withKept, withOneTree, withOthers, withTree } from '../server/versions.ts'
import { severalTrees, xml } from './engine-suite.ts'

const GUIDE = `<PathOfBuilding>
<Build level="90" mainSocketGroup="1"><PlayerStat stat="Life" value="1"/></Build>
<Config activeConfigSet="2"><ConfigSet id="1" title="Leveling"/><ConfigSet id="2" title="Endgame"/></Config>
<Items activeItemSet="7"><Item id="1">Titolo &lt;ItemSet id="99"&gt;</Item><ItemSet id="7" title="Boss {2,3}"><Slot itemId="1" name="Belt"/></ItemSet><ItemSet id="4" title="leveling"><Slot name="Belt" itemId="0"/><Slot name="Ring 1" itemId="1"/></ItemSet></Items>
<Skills activeSkillSet="1"><SkillSet id="1" title="Tutto"><Skill><Gem level="1"/></Skill></SkillSet></Skills>
<Tree activeSpec="3">
<Spec title="^2Leveling" ascendClassId="0" classId="1" nodes="5,6,7" treeVersion="3_29"><URL>x</URL></Spec>
<Spec title="^x33FF77Mappe &amp; boss {2}" ascendClassId="1" classId="1" nodes="5,6,7,8" treeVersion="3_29_ruthless"></Spec>
<Spec ascendClassId="1" classId="1" secondaryAscendClassId="2" nodes="" treeVersion="3_30"/>
</Tree></PathOfBuilding>`

describe('the trees of one code', () => {
  it('reads what there is to choose from', () => {
    const v = versionsOf(GUIDE)
    expect(v.tree).toEqual([{ id: 1, name: 'Leveling', nodes: 2, tree: '3.29' }, { id: 2, name: 'Mappe & boss', nodes: 2, tree: '3.29' }, { id: 3, name: 'Senza nome 3', nodes: 0, tree: '3.30' }])
    expect(v.items).toEqual([{ id: 7, name: 'Boss' }, { id: 4, name: 'leveling' }])
    expect(v.gems).toEqual([{ id: 1, name: 'Tutto' }])
    expect(v.options.map(x => x.name)).toEqual(['Leveling', 'Endgame'])
    expect(v.now).toEqual({ tree: 3, items: 7, gems: 1, options: 2 })
    expect(v.apart).toBeUndefined()
    for (const g of ['poe1', 'poe2'] as const) expect(versionsOf(xml(g)).tree).toHaveLength(1)
  })
  it('finds what goes with a tree, by name or by mark', () => {
    expect(goesWith(GUIDE, 1)).toEqual({ items: 4, options: 1 })
    expect(goesWith(GUIDE, 2)).toEqual({ items: 7 })
    expect(goesWith(GUIDE, 3)).toEqual({})
    expect(versionsOf(using(GUIDE, { tree: 1 })).apart).toEqual(['items', 'options'])
  })
  it('leaves alone a set that is only a name', () => {
    const bare = GUIDE.replace('<Slot name="Ring 1" itemId="1"/>', '')
    expect(versionsOf(bare).items).toEqual([{ id: 7, name: 'Boss' }, { id: 4, name: 'leveling', empty: true }])
    expect(goesWith(bare, 1)).toEqual({ options: 1 })
  })
  it('puts back the trees that a change had nothing to do with', () => {
    const saved = GUIDE.replaceAll('5,6,7', '5')
    expect(withOthers(GUIDE, saved)).toBe(GUIDE)
    expect(withOthers(using(GUIDE, { tree: 1 }), using(saved, { tree: 1 }))).toBe(using(GUIDE, { tree: 1 }).replace('nodes="5,6,7"', 'nodes="5"'))
    expect(withOthers(xml('poe1'), GUIDE)).toBe(GUIDE)
  })
  it('changes which ones are in use, and nothing else', () => {
    const now = using(GUIDE, { tree: 1, items: 4, options: 1 })
    expect(versionsOf(now).now).toEqual({ tree: 1, items: 4, gems: 1, options: 1 })
    expect(using(now, { tree: 3, items: 7, options: 2 })).toBe(GUIDE)
    expect(using('<Tree><Spec nodes="1"/><Spec nodes="2"/></Tree>', { tree: 2 })).toBe('<Tree activeSpec="2"><Spec nodes="1"/><Spec nodes="2"/></Tree>')
    expect(() => using(GUIDE, { tree: 9 })).toThrow('non è più nella build')
    expect(withGroup(GUIDE, 5)).toContain('<Build level="90" mainSocketGroup="5">')
  })
  it('remembers a choice next to a file that goes on changing', () => {
    const kept = keep(GUIDE, { tree: 2, items: 7, gems: 1, options: 2 })!
    expect(kept).toEqual({ tree: { id: 2, title: 'Mappe & boss {2}' } })
    expect(keep(GUIDE, versionsOf(GUIDE).now)).toBeNull()
    // the tree has moved up, then it is gone
    const [first] = GUIDE.match(/<Spec title="\^2.*\n/)!
    expect(versionsOf(withKept(GUIDE.replace(first, ''), kept)).now.tree).toBe(1)
    expect(withKept(GUIDE.replace('^x33FF77Mappe', 'Altro'), kept)).toBe(GUIDE.replace('^x33FF77Mappe', 'Altro'))
  })
  it('takes out only the tree in use', () => {
    expect(treeText(using(GUIDE, { tree: 1 }))).toEqual({ value: GUIDE.match(/<Spec title="\^2.*<\/Spec>/)![0], name: 'Leveling', of: 3 })
    expect(treeText(GUIDE).value).toMatch(/^<Spec ascendClassId="1".*\/>$/)
    expect(treeText(severalTrees('poe2')).value).toMatch(/^<Spec[\s\S]*<\/Spec>$/)
  })
})

describe('links of the passive tree', () => {
  const link = writeTreeLink('passive-skill-tree', { class: 3, ascendancy: 1, nodes: [500, 60000, 7], picks: { 7: 40000 } })
  it('reads what it writes', () => {
    expect(link).toMatch(/^https:\/\/www\.pathofexile\.com\/passive-skill-tree\/[\w=-]+$/)
    expect(readTreeLink(link)).toMatchObject({ class: 3, ascendancy: 1, nodes: [500, 60000, 7], grown: [], picks: { 7: 40000 } })
    expect(readTreeLink(`${link}?accountName=x#y`)).toEqual(readTreeLink(link))
  })
  it('reads links from before cluster jewels', () => {
    expect(readTreeLink(`https://www.pathofexile.com/passive-skill-tree/3.6.0/${btoa(String.fromCharCode(0, 0, 0, 4, 2, 1, 0, 1, 0, 2, 0))}`)).toMatchObject({ class: 2, ascendancy: 1, nodes: [256, 512] })
  })
  it('tells a broken link from something else', () => {
    expect(readTreeLink('https://pobb.in/abcdefgh')).toBeNull()
    expect(readTreeLink('ciao')).toBeNull()
    expect(() => readTreeLink(link.slice(0, -8))).toThrow('incompleto')
  })
})

/** A guide with a tree for every moment, as many people publish them. */
const steps = (trees: [name: string, nodes: number][], items: string[] = [], gems: string[] = []) => `<PathOfBuilding><Build level="95"/>
<Items activeItemSet="1">${items.map((t, i) => `<ItemSet id="${i + 1}" title="${t}"><Slot itemId="1" name="Belt"/></ItemSet>`).join('')}</Items>
<Skills activeSkillSet="1">${gems.map((t, i) => `<SkillSet id="${i + 1}" title="${t}"><Skill><Gem level="1"/></Skill></SkillSet>`).join('')}</Skills>
<Tree activeSpec="${trees.length}">${trees.map(([t, n]) => `<Spec title="${t}" classId="1" ascendClassId="0" nodes="${Array.from({ length: n + 1 }, (_, i) => i + 1).join()}" treeVersion="0_3"><URL>x</URL></Spec>`).join('')}</Tree></PathOfBuilding>`

describe('the moments of a guide', () => {
  it('reads the levels a name is about', () => {
    expect(['Lv 30-50', 'Level 65+', '1 - 28', 'lvl 90', 'Livello 12', 'Early 70+'].map(levelsIn)).toEqual([[30, 50], [65, 100], [1, 28], [1, 90], [1, 12], [70, 100]])
    // acts, tiers of maps and leagues are other numbers
    expect(['Act 1-3', 'Maps T1-T10', 'Endgame', '3.25 - 3.28', 'Atto 2'].map(levelsIn)).toEqual([null, null, null, null, null])
  })
  it('picks the one that suits the character, by level or by points', () => {
    const named = steps([['1-30', 20], ['31-60', 50], ['61-90', 90], ['Boss', 110]], ['Lv 1-40', 'Lv 41-100'], ['Act 1', 'Endgame'])
    expect(stageFor(named, { level: 45, points: 10 })).toMatchObject({ by: 'level', stage: { tree: 2, items: 2, gems: 1 } })
    expect(stageFor(named, { level: 12, points: 10 })).toMatchObject({ by: 'level', stage: { tree: 1, items: 1 } })
    expect(stageFor(named, { level: 99, points: 10 }).stage.tree).toBe(3)
    const acts = steps([['Act 1', 20], ['Act 2', 45], ['Endgame', 120]], ['a', 'b', 'c'])
    // the next one that is not behind yet, with the gear in the same place of its list
    expect(stageFor(acts, { level: 40, points: 30 })).toMatchObject({ by: 'points', stage: { tree: 2, items: 2 } })
    expect(stageFor(acts, { level: 100, points: 125 }).stage.tree).toBe(3)
    expect(withTree(acts, 1)).toMatchObject({ tree: 1, items: 1 })
    expect(stageFor(steps([['Unico', 40]]), { level: 3, points: 3 })).toMatchObject({ by: null, stage: { tree: 1 } })
  })
  it('takes what is nearest when a moment has nothing of its own', () => {
    // saved while looking at the endgame: the first acts go with the earliest gear there is, not with that
    const guide = steps([['Lv 12', 13], ['Lv 30', 40], ['Early', 100], ['Endgame', 125], ['Endgame, corrotto', 130]], ['Endgame', 'Early'])
    expect([1, 2, 3, 4, 5].map(t => withTree(guide, t).items)).toEqual([2, 2, 2, 1, 1])
  })
  it('leaves only the tree looked at', () => {
    const acts = steps([['Act 1', 20], ['Act 2', 45], ['Endgame', 120]]), one = withOneTree(using(acts, { tree: 2 }))
    expect(versionsOf(one).tree).toEqual([{ id: 1, name: 'Act 2', nodes: 45, tree: '0.3' }])
    expect([one.match(/<Spec /g)!.length, one.includes('activeSpec="1"')]).toEqual([1, true])
    expect(withOneTree(one)).toBe(one)
  })
})
describe('the trees of a guide in order', () => {
  const trees = (n: number[]) => n.map((nodes, i) => ({ id: i + 1, name: `t${i + 1}`, nodes }))
  it('follows the author where the trees grow, also when the last one takes fewer points', () => {
    expect(inOrder(trees([23, 40, 62, 83, 113, 153, 146])).map(t => t.id)).toEqual([1, 2, 3, 4, 5, 6, 7])
  })
  it('goes by size when the list is in no order', () => {
    expect(inOrder(trees([153, 23, 113, 40])).map(t => t.nodes)).toEqual([23, 40, 113, 153])
  })
})
