import { describe, expect, it } from 'vitest'
import { readTreeLink, writeTreeLink } from '../shared/treelink.ts'
import { goesWith, keep, treeText, using, versionsOf, withGroup, withKept, withOthers } from '../server/versions.ts'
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
