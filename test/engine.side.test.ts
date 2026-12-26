import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import { code } from './engine-suite.ts'

// Read when the engine code is loaded: this file has two helper engines beside the first one, all the others have none.
vi.hoisted(() => { process.env.POE_HUB_HELPERS = '2' })
const { engineInfo, stopEngine } = await import('../server/engine.ts')
const { addBuild, buildSummary, getBuild, loaded, run } = await import('../server/builds.ts')
const { askBuild } = await import('../server/engine.ts')
const { answer, answered, forget } = await import('../server/answers.ts')

const g = 'poe2', GAS = fs.readFileSync(new URL('fixtures/gas-arrow.xml', import.meta.url), 'utf8')
type Any = any

describe.skipIf(!engineInfo(g))('questions shared among engines', () => {
  let id = 0
  beforeAll(async () => { id = (await addBuild({ game: g, code: code(GAS), name: 'Mia' })).id }, 60_000)
  afterAll(() => stopEngine(g))

  it('gives the answers one engine would give', async () => {
    const row = getBuild(id), l = loaded(row)
    for (const [cmd, q, pick] of [
      ['nodes', { distance: 3, weight: .6 }, (r: Any) => [r.add, r.drop].map(x => x.map((n: Any) => [n.name, n.points, Math.round(n.dps * 100), Math.round(n.ehp * 100)].join()).sort())],
      ['supports', { weight: .6 }, (r: Any) => r],
    ] as [string, object, (r: Any) => unknown][]) {
      forget()
      const shared = await run({ id, cmd, params: q }), alone = await askBuild(g, l, { cmd, ...q })
      expect(pick(shared), cmd).toEqual(pick(alone))
      expect(JSON.stringify(pick(shared)).length, cmd).toBeGreaterThan(100)
    }
  }, 120_000)
  it('does not take paying with life for a way out of a short mana', async () => {
    const { profile: p } = await buildSummary(id)
    expect([p.ManaPerSecondCost > p.ManaRegenRecovery, p.LifePerSecondCost]).toEqual([true, 0])
    const ring = (line: string) => ({ slot: 'Ring 1', raw: `Rarity: RARE\nProva\nIron Ring\nImplicits: 0\n+50 to maximum Life\n${line}` })
    const { list } = await run({ id, cmd: 'compare', params: { weight: .6, items: [ring('+1 to Strength'), ring('100% of Skill Mana costs Converted to Life Costs'), ring('100 Mana Regeneration per second')] } })
    const [plain, blood, mana] = (list as { slots: { score: number }[] }[]).map(x => x.slots[0])
    expect(blood.score).toBeLessThan(plain.score)
    expect(mana.score).toBeGreaterThan(plain.score)
  }, 60_000)
})

describe('the same question asked twice at once', () => {
  it('is worked out once, and given up when nobody waits any more', async () => {
    let made = 0
    const slow = (s: AbortSignal) => new Promise<{ n: number }>((r, no) => { const t = setTimeout(() => r({ n: ++made }), 60); s.addEventListener('abort', () => { clearTimeout(t); no(new Error('stopped')) }) })
    const both = await Promise.all([answer(g, ['twice'], undefined, slow), answer(g, ['twice'], new AbortController().signal, slow)])
    expect([both, made]).toEqual([[{ n: 1 }, { n: 1 }], 1])
    expect(await answer(g, ['twice'], undefined, slow)).toEqual({ n: 1 })
    const a = new AbortController(), b = new AbortController(), one = answer(g, ['left'], a.signal, slow), two = answer(g, ['left'], b.signal, slow)
    a.abort()
    await expect(one).rejects.toThrow('superata')
    b.abort()
    await expect(two).rejects.toThrow()
    await new Promise(r => setTimeout(r, 90))
    expect([made, answered(g, ['left'])]).toEqual([1, null])
  })
})
