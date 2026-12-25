import { afterAll, describe, expect, it } from 'vitest'
import { askBuild, engineInfo, stopEngine } from '../server/engine.ts'
import type { BuildPlan, Game, SkippedSupport, SupportResult, UniqueResult } from '../shared/types.ts'

/** Small builds that deal damage in different ways: the advice has to follow the way, not the figures alone. */
const RING = 'Rarity: RARE\nA Ring\nAmethyst Ring\nImplicits: 0\n+100 to maximum Life\n+40% to Fire Resistance'
const make = (game: Game, tree: string, gems: string[], weapon: string) => {
  const two = game === 'poe2', root = two ? 'PathOfBuilding2' : 'PathOfBuilding'
  const gem = (n: string) => `<Gem enableGlobal1="true" enableGlobal2="true" enabled="true" count="1" level="${two && n !== gems[0] ? 1 : 20}" nameSpec="${n}" quality="0"/>`
  const [name, asc, ids] = tree.split('/')
  return { key: gems[0], group: null, xml: `<?xml version="1.0" encoding="UTF-8"?><${root}>
<Build ascendClassName="${asc}" className="${name}" level="92" characterLevelAutoMode="false" mainSocketGroup="1" targetVersion="${two ? '0_1' : '3_0'}" viewMode="TREE"/>
<Items activeItemSet="1"><Item id="1">${weapon}</Item><Item id="2">${RING}</Item><ItemSet id="1"><Slot itemId="1" name="Weapon 1"/><Slot itemId="2" name="Ring 1"/></ItemSet></Items>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" label="" mainActiveSkill="1" mainActiveSkillCalcs="1"${two ? ' set1="true" set2="true"' : ''}>${gems.map(gem).join('')}</Skill></SkillSet></Skills>
<Tree activeSpec="1"><Spec classId="${ids.split(',')[0]}" ascendClassId="${ids.split(',')[1]}" nodes="" treeVersion="${two ? '1_0' : '3_30'}"><Sockets/></Spec></Tree></${root}>` }
}
type Supports = { add: SupportResult[]; swap: SupportResult[]; skip: SkippedSupport[]; useful: SupportResult[] }
const advice = async (g: Game, b: ReturnType<typeof make>) => {
  const plan = (await askBuild(g, b, null)).plan as BuildPlan, r = await askBuild(g, b, { cmd: 'supports', weight: .6 } as { cmd: string }) as Supports
  return { plan, offered: [...r.add, ...r.swap, ...r.useful].map(x => x.name), refused: r.skip.map(x => x.name) }
}

describe.skipIf(!engineInfo('poe1'))('ways of dealing damage in PoE 1', () => {
  afterAll(() => stopEngine('poe1'))
  it('leaves alone what a skill that burns by itself never pays for', async () => {
    const r = await advice('poe1', make('poe1', 'Marauder/Chieftain/1,3', ['Righteous Fire', 'Burning Damage'], 'Rarity: RARE\nA Sceptre\nOpal Sceptre\nImplicits: 0\n60% increased Fire Damage'))
    expect(r.plan.damage.map(d => d.type)).toEqual(['Fire'])
    for (const n of ['Lifetap', 'Arcane Surge', 'Inspiration']) expect(r.offered).not.toContain(n)
  }, 60_000)
  it('knows who fights on the move', async () => {
    const r = await advice('poe1', make('poe1', 'Duelist/Slayer/4,1', ['Cyclone', 'Brutality'], 'Rarity: RARE\nA Axe\nVaal Axe\nImplicits: 0\n170% increased Physical Damage'))
    expect(r.plan.style).toBe('moving')
    expect(r.offered).not.toContain('Momentum')
    expect(r.refused).toContain('Momentum')
  }, 60_000)
})
describe.skipIf(!engineInfo('poe2'))('ways of dealing damage in PoE 2', () => {
  afterAll(() => stopEngine('poe2'))
  const drain = make('poe2', 'Witch/Blood Mage/1,2', ['Essence Drain'], 'Rarity: RARE\nA Wand\nWithered Wand\nImplicits: 0\n100% increased Chaos Damage')
  it('measures Essence Drain by what it leaves on the enemy', async () => {
    const { plan } = await advice('poe2', drain)
    expect(plan.damage).toMatchObject([{ type: 'Chaos' }])
    expect(plan.parts![plan.part! - 1].name).toMatch(/over Time/i)
  }, 60_000)
  it('says what a unique item asks for, and marks those made for other builds', async () => {
    const list = (await askBuild('poe2', drain, { cmd: 'uniques', slot: 'Gloves', limit: 60, weight: .6 } as { cmd: string }) as { list: UniqueResult[] }).list
    const of = (n: string) => list.find(u => u.item.name === n)!
    // its mana comes back only after critical hits, and what burns by itself has none
    expect(of('Nightscale')).toMatchObject({ others: true, item: { price: expect.stringMatching(/critici/) } })
    expect(of('Nightscale').score).toBeLessThanOrEqual(0)
    // a price to pay, not a reason to leave it out
    expect(of('Demon Stitcher').item.price).toMatch(/vita/)
    expect(of('Demon Stitcher').others).toBeFalsy()
  }, 60_000)
})
