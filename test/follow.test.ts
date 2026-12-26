import { describe, expect, it } from 'vitest'
import { gapsOf, pairGems, pairSlots } from '../server/follow.ts'
import type { BuildItem, BuildSummary } from '../shared/types.ts'

const item = (name: string, lines: string[] = [], rarity = 'RARE', base = 'Ruby Ring') => ({ name, base, rarity, level: 1, lines }) as BuildItem
const on = (slot: string, i: BuildItem) => ({ slot, item: i, type: '', raw: `${i.name} raw` })
const unique = (name: string, lines: string[] = []) => item(name, lines, 'UNIQUE')

describe('two builds slot by slot', () => {
  it('tells what one piece has over the other, whatever the roll', () => {
    const gaps = gapsOf(item('a', ['+20 to maximum Life', '30% increased Fire Damage', '+10% to Fire Resistance']), item('b', ['+90 to maximum Life', '+10% to Fire Resistance', 'Adds 10 to 20 Fire Damage']))
    expect(gaps).toEqual([{ text: 'Adds 10 to 20 Fire Damage', theirs: 15 }, { text: '+90 to maximum Life', mine: 20, theirs: 90 }, { text: '30% increased Fire Damage', mine: 30 }])
    expect(gapsOf(undefined, item('b', ['+5 to Strength']))).toEqual([{ text: '+5 to Strength', theirs: 5 }])
  })
  it('does not count the same ring as different because it is on the other hand', () => {
    const slots = pairSlots([on('Ring 1', unique('Kalandra')), on('Ring 2', item('mio'))], [on('Ring 1', item('loro')), on('Ring 2', unique('Kalandra'))])
    expect(slots.map(s => [s.slot, s.mine?.name, s.theirs?.name, s.same])).toEqual([['Ring 1', 'Kalandra', 'Kalandra', true], ['Ring 2', 'mio', 'loro', false]])
  })
  it('fills an empty slot before replacing anything, and lists what only this build wears', () => {
    const slots = pairSlots([on('Ring 1', item('mio')), on('Belt', item('cintura'))], [on('Ring 2', item('loro'))], { empty: ['Ring 2'] })
    expect(slots.map(s => [s.slot, s.mine?.name, s.theirs?.name])).toEqual([['Ring 2', undefined, 'loro'], ['Ring 1', 'mio', undefined], ['Belt', 'cintura', undefined]])
  })
  it('matches the weapons by what they are for, not by the number of the set', () => {
    const mine = [on('Weapon 1', unique('The Flame of Hope'))], theirs = [on('Weapon 1', item('arco')), on('Weapon 1 Swap', unique('The Flame of Hope'))]
    // the bow they shoot with goes where this build shoots from; theirs in the other set is already here, in the wrong place
    const [bow, spare] = pairSlots(mine, theirs)
    expect([bow.slot, bow.mine?.name, bow.theirs?.name, !!bow.other]).toEqual(['Weapon 1', 'The Flame of Hope', 'arco', false])
    expect([spare.slot, spare.theirs?.name, spare.from, spare.other]).toEqual(['Weapon 1 Swap', 'The Flame of Hope', 'Weapon 1', true])
    // they use the second set for the main skill, this build the first
    const turned = pairSlots([on('Weapon 1', item('mio'))], [on('Weapon 1 Swap', item('arco')), on('Weapon 1', unique('altro'))], { sets: [1, 2] })
    expect(turned.map(s => [s.slot, s.theirs?.name, !!s.other]).sort()).toEqual([['Weapon 1 Swap', 'altro', true], ['Weapon 1', 'arco', false]])
  })
  it('puts the same skills side by side and says what is missing', () => {
    const gem = (name: string, support = true, level = 20) => ({ name, support, level, quality: 0, on: true }), group = (index: number, ...gems: ReturnType<typeof gem>[]) => ({ index, on: true, gems })
    const mine = { mainGroup: 2, groups: [group(1, gem('Shroud', false)), group(2, gem('Gas Arrow', false, 19), gem('Close Combat'), gem('Fire Mastery'))] } as unknown as BuildSummary
    const theirs = { mainGroup: 1, groups: [group(1, gem('Gas Arrow', false), gem('Execute'), gem('Fire Mastery')), group(2, gem('Frost Bomb', false))] } as unknown as BuildSummary
    const { gems: [arrow, bomb], spare } = pairGems(mine, theirs)
    expect([arrow.index, arrow.main, arrow.missing.map(x => x.name), arrow.extra.map(x => x.name), arrow.levels]).toEqual([2, true, ['Execute'], ['Close Combat'], [{ name: 'Gas Arrow', mine: 19, theirs: 20 }]])
    expect([bomb.skill, bomb.index, spare]).toEqual(['Frost Bomb', undefined, ['Shroud']])
  })
})
