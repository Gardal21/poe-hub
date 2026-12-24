import { describe, expect, it } from 'vitest'
import { listAtlases, readChoice, readDatamined, readOfficial, saveAtlas, sentences } from '../server/atlas.ts'
import { registry } from '../server/config.ts'
import { openDb } from '../server/db.ts'
import { listStrategies, remove, saveStrategy } from '../server/farming.ts'
import { atlasLink, bonuses, graphOf, readAtlasLink, told } from '../shared/atlas.ts'
import type { TreeNode } from '../shared/types.ts'

const node = (id: number, type = 'Normal', more: Partial<TreeNode> = {}): TreeNode => ({ id, x: 0, y: 0, type, name: `n${id}`, lines: [], ...more })
/** 1 is the start; 5 can be reached through 2-3 or through the notable 4, then come 6 and, past a gateway, 8. */
const small = {
  start: 1, nodes: [node(1, 'ClassStart'), node(2), node(3), node(4, 'Notable'), node(5), node(6, 'Keystone'), node(7, 'Socket'), node(8, 'Socket'), node(9, 'Notable', { free: true })],
  links: [[1, 2], [2, 3], [3, 5], [2, 4], [4, 5], [5, 6], [6, 7], [8, 9]] as [number, number][], jumps: [[7, 8]] as [number, number][],
}

describe('the way through an atlas tree', () => {
  const g = graphOf(small)
  it('is the shortest and prefers notables', () => expect(g.way([], 6)).toEqual([2, 4, 5, 6]))
  it('starts from what is taken', () => {
    expect(g.way([2, 3], 5)).toEqual([5])
    expect(g.way([2], 2)).toEqual([])
    expect(g.way([], 999)).toBeNull()
  })
  it('goes through gateways, and free nodes cost nothing', () => {
    const w = g.way([2, 3, 5, 6], 9)!
    expect(w).toEqual([7, 8, 9])
    expect(g.points(w)).toBe(2)
  })
  it('gives back what only hung from a node', () => {
    expect(g.falls([2, 3, 5, 6], 5)).toEqual([5, 6])
    expect(g.falls([2, 3, 4, 5, 6], 3)).toEqual([3])
    expect([...g.reached([5, 6])]).toEqual([])
  })
})

describe('bonuses', () => {
  it('adds up lines that only differ by their number', () => {
    expect(bonuses(['3% increased Maps found', '2% increased Maps found', '+15% chance to contain 1 Breach', '+15% chance to contain 1 Breach', '+15% chance to contain 2 Breach', 'Bosses are twins'])).toEqual([
      { text: '5% increased Maps found', times: 2 }, { text: '+30% chance to contain 1 Breach', times: 2 }, { text: '+15% chance to contain 2 Breach', times: 1 }, { text: 'Bosses are twins', times: 1 }])
  })
  it('adds the percentage and not another number, and never what multiplies', () => {
    expect(bonuses(['The last 3 waves have 10% increased Speed', 'The last 3 waves have 10% increased Speed'])).toEqual([{ text: 'The last 3 waves have 20% increased Speed', times: 2 }])
    expect(bonuses(['20% more Damage', '20% more Damage'])).toEqual([{ text: '20% more Damage', times: 2 }])
  })
  it('ends the last line of a node with what was chosen', () => {
    const n = node(1, 'Notable', { lines: ['Altars have one choice affecting'], options: [{ value: 7, name: '', lines: ['Players'] }] })
    expect(told(n, {})).toEqual(['Altars have one choice affecting'])
    expect(told(n, { 1: 7 })).toEqual(['Altars have one choice affecting Players'])
    expect(told(node(2, 'Keystone', { lines: ['Select a bonus'], asks: true }), { 2: '10% increased Pack Size' })).toEqual(['Select a bonus: 10% increased Pack Size'])
  })
})

describe('links of the official site', () => {
  it('reads one written by the site and writes the same', () => {
    const site = 'https://www.pathofexile.com/fullscreen-atlas-skill-tree/AAAABgAAAh_E-jAAAA=='
    expect(readAtlasLink(site)).toEqual({ taken: [8132, 64048], picks: {} })
    expect(atlasLink([8132, 64048], {})).toBe(site)
  })
  it('keeps the choices', () => expect(readAtlasLink(atlasLink([712, 5, 65000], { 712: 40579, 9: 1 }))).toEqual({ taken: [712, 5, 65000], picks: { 712: 40579 } }))
  it('refuses anything else', () => {
    for (const l of ['', 'ciao', 'https://example.com/a/b', 'https://www.pathofexile.com/fullscreen-atlas-skill-tree/']) expect(() => readAtlasLink(l)).toThrow('Non è il link')
    expect(() => readAtlasLink(atlasLink([1, 2, 3, 4, 5], {}).slice(0, -8))).toThrow('incompleto')
  })
})

describe('the data of the two games', () => {
  it('joins the lines broken in the middle of a sentence', () => {
    expect(sentences(['Final [MapBoss|Map Bosses]\nare Empowered', 'Number of Explosives is one\n200% increased Radius', 'Released when\nMonsters die'])).toEqual(['Final Map Bosses are Empowered', 'Number of Explosives is one', '200% increased Radius', 'Released when Monsters die'])
  })
  it('reads the page of the official site', () => {
    const nodes: Record<string, object> = { root: { group: 0, orbit: 0, orbitIndex: 0, out: ['1'], in: [] }, 900: { skill: 900, name: 'Breach', isMastery: true, group: 1, orbit: 0, orbitIndex: 0, out: [], in: [] } }
    for (let i = 1; i <= 120; i++) nodes[i] = { skill: i, name: `N${i}`, stats: ['2% increased [Thread|Threads]'], group: i === 2 ? 1 : 2, orbit: i === 2 ? 1 : 0, orbitIndex: i === 2 ? 3 : 0, out: i < 120 ? [String(i + 1)] : [], in: [], ...(i > 118 ? { isWormhole: true } : {}) }
    const t = readOfficial(`<script>var passiveSkillTreeData = ${JSON.stringify({ groups: { 1: { x: 100, y: 0 }, 2: { x: 0, y: 0 } }, nodes, constants: { skillsPerOrbit: [1, 4], orbitRadii: [0, 80] }, points: { totalPoints: 150 } })};\nvar x = {};</script>`)
    expect(t).toMatchObject({ start: 1, points: 150, regions: [{ name: 'Breach', x: 100, y: 0 }], jumps: [[119, 120]] })
    expect(t.nodes).toHaveLength(120)
    expect(t.nodes.find(n => n.id === 2)).toMatchObject({ x: 20, y: 0, topic: 'Breach', lines: ['2% increased Threads'] })
    expect(() => readOfficial('<html>manutenzione</html>')).toThrow('non ha i dati')
  })
  it('splits the atlas of PoE 2 into its trees, with as many points as nodes', () => {
    const passives: Record<string, object> = {}, groups: object[] = []
    const add = (hash: number, more: object) => { passives[hash] = { hash, id: '', name: `N${hash}`, stat_text: [], stats: {}, is_keystone: false, is_notable: false, is_atlas_root: false, is_free: false, ...more }; groups.push({ x: hash, y: 0, passives: [{ hash, radius: 0, position_clockwise: 0, connections: hash % 100 ? [hash - 1] : [] }] }) }
    for (let i = 0; i < 8; i++) { add(100 + i, i === 7 ? { is_free: true } : i === 6 ? { is_keystone: true, stats: { dummy_choice: 1 } } : {}); add(200 + i, { atlas_subtree: { id: 'Ritual' } }) }
    const [main, ritual] = readDatamined({ orbit_radii: [0], skills_per_orbit: [1], roots: [200, 100], passives, groups } as unknown as Parameters<typeof readDatamined>[0])
    expect(main).toMatchObject({ id: 'atlas', start: 100, points: 6 })
    expect(main.nodes.filter(n => n.asks).map(n => n.id)).toEqual([106])
    expect(ritual).toMatchObject({ id: 'Ritual', start: 200, points: 7 })
  })
  it('finds the choices of a node among those with the same name', () => {
    const popup = (hash: number, items: string) => `<div class="newItemPopup"><div class="property">Applies to <span>Level 70+</span> Areas</div><div class="property">SubTree: Ritual</div><ul>${items}</ul><div class="name">PassiveSkillsHash</div> <div class="value">${hash}</div></div>`
    const html = popup(1, '<li>old</li>') + popup(2, '<li><span>10</span>% increased Pack Size</li><li>Tainted<br/><span class="secondary">ritual chance +% [20]</span></li><li><span class="secondary">item drop rarity +% [15]</span></li>')
    expect(readChoice(html, 2)).toEqual({ needs: ['Applies to Level 70+ Areas'], options: ['10% increased Pack Size', 'Tainted', '15% increased item drop rarity'].map(o => ({ value: o, name: '', lines: [o] })) })
    expect(() => readChoice(html, 3)).toThrow('non parla')
  })
})

describe('saved trees', () => {
  it('are kept per game, linked to a strategy and let go without taking it along', () => {
    const { id } = saveAtlas({ game: 'poe1', name: ' Ritual ', taken: [5, 3, 5], picks: { 3: 7, 99: 1 } })
    expect(listAtlases('poe1')).toMatchObject([{ id, name: 'Ritual', taken: [5, 3], picks: { 3: 7 }, league: registry.poe1.current }])
    expect(listAtlases('poe2')).toEqual([])
    saveAtlas({ id, name: 'Ritual 2', taken: [5], picks: {} })
    expect(listAtlases('poe1')[0]).toMatchObject({ name: 'Ritual 2', taken: [5] })
    const s = saveStrategy({ game: 'poe1', name: 'Altari', atlas: id })
    expect(listStrategies('poe1')[0].atlas).toBe(id)
    expect(() => saveStrategy({ game: 'poe2', name: 'x', atlas: id })).toThrow('non trovato')
    remove('atlases', id)
    expect(listStrategies('poe1')).toMatchObject([{ id: s.id, atlas: null }])
    remove('strategies', s.id)
  })
  it('refuses bad input', () => {
    expect(() => saveAtlas({ game: 'poe1', name: '', taken: [] })).toThrow('nome')
    expect(() => saveAtlas({ game: 'poe1', name: 'x', taken: ['1'] })).toThrow('nodi')
    expect(() => saveAtlas({ id: 12345, name: 'x', taken: [] })).toThrow('non trovato')
  })
  it('come to a database made before them', () => {
    const db = openDb(':memory:')
    expect((db.prepare('PRAGMA table_info(strategies)').all() as { name: string }[]).some(c => c.name === 'atlas_id')).toBe(true)
  })
})
