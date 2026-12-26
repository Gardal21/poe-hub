import { describe, expect, it } from 'vitest'
import { compareStates, titleOf } from '../server/diary.ts'
import { gameText } from '../src/gametext.ts'
import { ticks } from '../src/lib.ts'
import { looksLikeBuild } from '../src/ui/request.ts'
import { lineReason, mend, slotInText, verdict, weakThen, winner } from '../src/why.ts'
import type { BuildState, Target } from '../shared/types.ts'

const change = (dps: number, ehp: number, diff: { k: string; a: number; b: number }[] = []) => ({ dps, ehp, diff, problems: [] })

describe('reasons', () => {
  it('says what a change is for, what it brings and what it costs', () => {
    expect(verdict(change(12, 0))).toBe('È un aumento di danno: la sopravvivenza resta quasi uguale.')
    expect(verdict(change(-6, -15))).toMatch(/^Perdi sia danno sia sopravvivenza/)
    const t = verdict(change(2, 30, [{ k: 'FireResist', a: 31, b: 77 }, { k: 'LackDex', a: 9, b: 0 }, { k: 'Life', a: 2000, b: 1500 }]))
    expect(t).toContain('Più danno e più resistenza insieme.')
    expect(t).toContain('Porta al massimo la resistenza fuoco.')
    expect(t).toContain('Dà quello che manca per equipaggiare tutto: 9 Destrezza.')
    expect(t).toMatch(/Ci rimetti vita/)
    expect(verdict(change(5, 0, [{ k: 'LackStr', a: 0, b: 18 }]))).toContain('Dopo mancano 18 Forza')
  })
  it('explains a line, also when Path of Building cannot', () => {
    expect(lineReason({ text: 'x', unknown: true }).tone).toBe('unknown')
    expect(lineReason({ text: 'x', needed: ['resistenza fuoco a 44%'] }).text).toBe('serve: senza, resistenza fuoco a 44%')
    expect(lineReason({ text: 'x', dps: 5, ehp: 0, score: 3 })).toMatchObject({ tone: 'up' })
  })
  it('finds who mends a problem in the target gear', () => {
    const target = { items: [{ slot: 'Gloves', item: { name: 'BiS', base: 'Iron Gloves', rarity: 'RARE', lines: ['+38% to Cold Resistance'] } }] } as unknown as Target
    expect(mend(['resistenza freddo a 62%'], target, 'Ring 1')).toContain('nel BiS arriva da guanti')
    expect(mend(['resistenza freddo a 62%'], null, 'Ring 1')).toContain('da recuperare con un altro pezzo')
  })
})

describe('build diary', () => {
  const item = (name: string, base: string, lines: string[]) => ({ name, base, rarity: 'RARE', lines, level: 80 })
  const state = (over: Partial<BuildState>): BuildState => ({ level: 91, skill: 'Gas Arrow', tree: '1', passives: 114, profile: {}, items: {}, gems: [], nodes: {}, big: [], ...over }) as BuildState
  it('names a crafted piece by its base and a quiver by its place', () => {
    const c = compareStates(state({ items: { 'Weapon 2': item('Old', 'Penetrating Quiver', ['a', 'b']) } }), state({ items: { 'Weapon 2': item('Obiettivo', 'Primed Quiver', ['b', 'c (Not supported in PoB yet)']) } }))
    expect(c).toMatchObject([{ kind: 'item', from: 'Old', to: 'Primed Quiver', lost: ['a'], got: ['c'] }])
    expect(titleOf(c)).toBe('Faretra: Primed Quiver')
  })
  it('tells which gem and which notable changed', () => {
    const gems = (s: string) => [[{ name: 'Gas Arrow', level: 19, quality: 0 }, { name: s, level: 1, quality: 0 }]]
    expect(titleOf(compareStates(state({ gems: gems('Fire Mastery') }), state({ gems: gems('Deliberation') })))).toBe('Gas Arrow: Deliberation al posto di Fire Mastery')
    expect(titleOf(compareStates(state({ nodes: { 1: 'Small' } }), state({ nodes: { 2: 'Stand and Deliver', 3: 'Small' }, big: ['Stand and Deliver'] })))).toBe('Albero: Stand and Deliver')
    expect(compareStates(state({}), state({}))).toEqual([])
  })
})

describe('one item or the other', () => {
  it('names the better one and says when it is a trade-off', () => {
    expect(winner({ dps: 5, ehp: 3, score: 8 }, 'A', 'B')).toBe('Per questa build è meglio A.')
    expect(winner({ dps: -5, ehp: -3, score: -8 }, 'A', 'B')).toBe('Per questa build è meglio B.')
    expect(winner({ dps: 9, ehp: -4, score: 5 }, 'A', 'B')).toContain('scambio tra danno e sopravvivenza')
    expect(winner({ dps: .1, ehp: 0, score: .1 }, 'A', 'B')).toContain('si equivalgono')
    expect(winner({ dps: 5, ehp: 0, score: 5 }, 'Two-Stone Ring', 'Two-Stone Ring')).toContain('meglio il primo')
  })
})

describe('crafted item', () => {
  it('has the implicit and the quality of its base', () => {
    const t = gameText('poe2', { type: 'Quiver', base: 'Primed Quiver', ilvl: 82, mods: [], implicit: ['(8-10)% increased Attack Speed'], quality: true })
    expect(t).toContain('{ Implicit Modifier }\n9(8-10)% increased Attack Speed (implicit)')
    expect(t).toContain('Quality: +20%')
    expect(gameText('poe2', { type: 'Quiver', base: 'Primed Quiver', ilvl: 82, mods: [] })).not.toContain('Implicit')
  })
})

describe('words in a sentence', () => {
  it('writes the name of a slot small, but not that of a weapon set', () => {
    expect([slotInText('Ring 1'), slotInText('Weapon 1 Swap')]).toEqual(['anello 1', 'arma (set II)'])
  })
  it('says what the best gear does to a problem', () => {
    const chaos = { id: 'chaos', level: 'warn' as const, title: 'Resistenza caos a 17%', text: '' }
    expect(weakThen(chaos, [], 'il BiS').text).toBe('Il BiS lo risolve.')
    expect(weakThen(chaos, [{ ...chaos }], 'il BiS').text).toBe('Resta anche con il BiS.')
    expect(weakThen(chaos, [{ ...chaos, title: 'Resistenza caos a 25%' }], 'il BiS').text).toBe('Con il BiS: resistenza caos a 25%.')
  })
  it('tells a code of Path of Building from anything else that is pasted', () => {
    expect(['https://pobb.in/abc123', 'eN' + 'aZ09-_'.repeat(90)].map(looksLikeBuild)).toEqual([true, true])
    expect(['Rarity: RARE\nEagle Turn\nUnset Ring', 'https://www.pathofexile.com/trade2/search', 'ciao', ''].map(looksLikeBuild)).toEqual([false, false, false, false])
  })
})

describe('the scale of a chart', () => {
  it('keeps a line that does not move in the middle', () => {
    const t = ticks(201_700, 201_700, 4)
    expect([t[0] < 201_700, t.at(-1)! > 201_700, t.at(-1)! < 250_000]).toEqual([true, true, true])
    expect(ticks(0, 0)[0]).toBe(0)
  })
})
