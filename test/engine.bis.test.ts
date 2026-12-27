import { afterAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import { askBuild, engineInfo, solve, stopEngine } from '../server/engine.ts'
import { TIERS } from '../server/targets.ts'
import type { Asks, Game, Target, UniqueResult } from '../shared/types.ts'
import { xml } from './engine-suite.ts'

const GAS = fs.readFileSync(new URL('fixtures/gas-arrow.xml', import.meta.url), 'utf8')
const bis = (g: Game, key: string, text: string, weight: number, more: object = {}) => solve(g, { key, xml: text, group: null },
  { cmd: 'bis', weight, tier: TIERS.economico.tier, mods: TIERS.economico.mods, ilvl: 82, locks: {}, skip: [], ...more } as { cmd: string }, () => {}, new AbortController().signal) as Promise<Target>
/** Fire, cold and lightning are at the cap in any build that plays maps: the choice between damage and survival is about everything else. */
const capped = (r: Target) => { for (const e of ['Fire', 'Cold', 'Lightning']) expect([e, r.profile[`${e}Resist`] >= 75]).toEqual([e, true]) }
/** Everything can be worn: the set gives the attributes asked for, and no piece asks for much more than the build has or needs anyway. */
const worn = (r: Target) => {
  for (const [k, a] of Object.entries(r.attributes!)) expect([k, a.total >= a.asked]).toEqual([k, true])
  // 30 is about what one modifier brings
  for (const i of r.items.filter(i => !i.moved)) for (const [k, n] of Object.entries(i.item.asks ?? {})) expect([i.item.base, k, n <= r.attributes![k as keyof Asks]!.needed + 30]).toEqual([i.item.base, k, true])
}

describe.skipIf(!engineInfo('poe1'))('the gear suggested in PoE 1', () => {
  afterAll(() => stopEngine('poe1'))
  it.concurrent.each([0, 1])('has the resistances at 75%% when what counts is %d', async weight => { const r = await bis('poe1', 'poe1', xml('poe1'), weight); capped(r); worn(r) }, 180_000)
})
describe.skipIf(!engineInfo('poe2'))('the gear suggested in PoE 2', () => {
  afterAll(() => stopEngine('poe2'))
  it.concurrent.each([0, 1])('has the resistances at 75%% when what counts is %d', async weight => { const r = await bis('poe2', 'gas', GAS, weight); capped(r); worn(r) }, 180_000)
  it.concurrent('leaves in the other set the weapon worn there for its skill, and looks for one that deals damage', async () => {
    const bow = '<Item id="900">Rarity: RARE\nArco\nFanatic Bow\nImplicits: 0\nAdds 10 to 20 Fire Damage</Item>'
    const split = GAS.replace('<ItemSet ', `${bow}<ItemSet `).replace(/<Slot itemId="1"([^>]*)name="Weapon 1"\/>/, '<Slot itemId="900"$1name="Weapon 1"/><Slot itemId="1"$1name="Weapon 1 Swap"/>')
    const r = await bis('poe2', 'split', split, .6)
    expect(r.kept.map(k => [k.slot, k.item?.name])).toContainEqual(['Weapon 1 Swap', 'The Flame of Hope'])
    expect(r.items.filter(i => i.moved)).toEqual([])
    expect(r.items.find(i => i.slot === 'Weapon 1')!.item.name).not.toBe('The Flame of Hope')
    // without counting the mana it was 181K, with attacks that emptied it in three seconds
    const p = r.profile
    expect(p.DPS).toBeGreaterThan(140_000)
    expect(p.Mana / (p.ManaPerSecondCost - p.ManaRegenRecovery)).toBeGreaterThan(5)
    capped(r)
  }, 180_000)
  it.concurrent('goes against the figures only when many other builds agree', async () => {
    // a quiver a little worse than a good rare
    const locks = Object.fromEntries(['Weapon 1', 'Helmet', 'Body Armour', 'Gloves', 'Boots', 'Amulet', 'Ring 1', 'Ring 2', 'Belt'].map(s => [s, true]))
    const seen = async (n: number) => (await bis('poe2', `worn by ${n}`, GAS, .6, { locks, meta: { n, slots: { 'Weapon 2': { rare: 0, uniques: { Blackgleam: 1 }, mods: {}, types: { Quiver: 1 } } } } })).items.find(i => i.slot === 'Weapon 2')!.item
    expect((await seen(1)).rarity).toBe('RARE')
    expect((await seen(12)).name).toBe('Blackgleam')
  }, 180_000)
  it.concurrent('tells what a unique takes away, and counts it against it', async () => {
    const { list } = await askBuild('poe2', { key: 'gas', xml: GAS, group: null }, { cmd: 'uniques', slot: 'Ring 1', limit: 200, weight: .6 } as { cmd: string }) as { list: UniqueResult[] }
    const heart = list.find(u => u.item.name === "Ming's Heart")!, plain = list.find(u => !u.takes)!
    expect(heart.takes!.map(t => t.k)).toEqual(expect.arrayContaining(['Life', 'EnergyShield']))
    for (const t of heart.takes!) expect(t.b).toBeLessThan(t.a)
    expect(plain.takes).toBeUndefined()
  }, 120_000)
})
