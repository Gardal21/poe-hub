import fs from 'node:fs'
import { afterAll, describe, expect, it } from 'vitest'
import { askBuild, engineInfo, stopEngine } from '../server/engine.ts'
import { readItems } from '../server/readitem.ts'
import type { Compared } from '../shared/types.ts'

/** Items found on the trade site come without what is worn today: the anoint and the runes. */
describe.skipIf(!engineInfo('poe2'))('something found, on a build of PoE 2', () => {
  afterAll(() => stopEngine('poe2'))
  // the sample build, with runes in the bow and the anoint written the way Path of Building does
  const xml = fs.readFileSync(new URL('./fixtures/gas-arrow.xml', import.meta.url), 'utf8').replace('Rune: None\nRune: None', 'Rune: Greater Desert Rune\nRune: Greater Desert Rune')
    .replace('Implicits: 1\n+13 to Spirit\nAllocates', 'Implicits: 2\n{enchant}Allocates').replace(/(\{enchant\}Allocates [^\n]+\n)/, '$1+13 to Spirit\n')
  const build = { key: 'found', group: null, xml }
  const wear = async (slot: string, text: string) => {
    const [{ raw }] = readItems({ game: 'poe2', text }).items
    return ((await askBuild('poe2', build, { cmd: 'compare', weight: .6, explain: true, items: [{ raw, slot }] } as { cmd: string })) as { list: Compared[] }).list[0]
  }
  it('is judged with the anoint worn today, and says so', async () => {
    const s = (await wear('Amulet', 'Doom Charm\nAmber Amulet\nItem Level: 80\n+12 to Strength\n+90 to maximum Life')).slots![0]
    expect(s.kept).toEqual(['anoint'])
    expect(s.gives!.some(l => /^Allocates /.test(l.text))).toBe(true)
  }, 60_000)
  it('keeps the runes it has, and only takes those worn when it has none', async () => {
    const bow = (rune: string) => wear('Weapon 1', `Doom Thirst\nWarmonger Bow\nItem Level: 82\n${rune}150% increased Physical Damage\n12% increased Attack Speed`)
    const own = await bow('20% increased Physical Damage\n'), none = await bow('')
    expect(own.item!.runes).toHaveLength(1)
    expect(own.slots![0].kept).toBeUndefined()
    expect(none.item!.runes ?? []).toHaveLength(0)
    expect(none.slots![0].kept).toEqual(['rune'])
  }, 60_000)
  it('tells how strong it is apart from what is missing to wear it', async () => {
    const ring = (await wear('Ring 1', 'Doom Loop\nIron Ring\nItem Level: 80\nAdds 1 to 4 Physical Damage to Attacks\n+100 to maximum Life')).slots![0]
    const lack = ring.gaps!.reduce((n, g) => n + g.n, 0)
    if (lack) expect(ring.strength).toBeGreaterThan(ring.score)
    expect(ring.gaps!.every(g => g.n > 0 && g.text)).toBe(true)
  }, 60_000)
})
