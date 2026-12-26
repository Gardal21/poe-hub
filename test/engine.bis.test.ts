import { afterAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import { engineInfo, solve, stopEngine } from '../server/engine.ts'
import { TIERS } from '../server/targets.ts'
import type { Game, Target } from '../shared/types.ts'
import { xml } from './engine-suite.ts'

const GAS = fs.readFileSync(new URL('fixtures/gas-arrow.xml', import.meta.url), 'utf8')
const bis = (g: Game, key: string, text: string, weight: number) => solve(g, { key, xml: text, group: null },
  { cmd: 'bis', weight, tier: TIERS.economico.tier, mods: TIERS.economico.mods, ilvl: 82, locks: {}, skip: [] } as { cmd: string }, () => {}, new AbortController().signal) as Promise<Target>
/** Fire, cold and lightning are at the cap in any build that plays maps: the choice between damage and survival is about everything else. */
const capped = (r: Target) => { for (const e of ['Fire', 'Cold', 'Lightning']) expect([e, r.profile[`${e}Resist`] >= 75]).toEqual([e, true]) }

describe.skipIf(!engineInfo('poe1'))('the gear suggested in PoE 1', () => {
  afterAll(() => stopEngine('poe1'))
  it.concurrent.each([0, 1])('has the resistances at 75%% when what counts is %d', async weight => capped(await bis('poe1', 'poe1', xml('poe1'), weight)), 180_000)
})
describe.skipIf(!engineInfo('poe2'))('the gear suggested in PoE 2', () => {
  afterAll(() => stopEngine('poe2'))
  it.concurrent.each([0, 1])('has the resistances at 75%% when what counts is %d', async weight => capped(await bis('poe2', 'gas', GAS, weight)), 180_000)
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
})
