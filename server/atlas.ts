import type { AtlasChoice, AtlasData, AtlasTree, Game, SavedAtlas, TreeNode } from '../shared/types.ts'
import { DAY, currentLeague } from './config.ts'
import { db } from './db.ts'
import { BadRequest, asGame } from './errors.ts'
import { gameData } from './gamedata.ts'
import { REPOE, get, kept } from './web.ts'

/** Raise when the shape of what is kept changes. */
const FORMAT = 4
const OFFICIAL = 'https://www.pathofexile.com/fullscreen-atlas-skill-tree', DATAMINED = `${REPOE}/poe2/passive_skill_trees/Atlas.json`
/** "[ContainsAbyss|Abysses]" is a link to a word of the game: only what is read stays. */
const plain = (s: string) => s.replace(/\[(?:[^\]|]*\|)?([^\]]*)\]/g, '$1')
/** The game also breaks a line in the middle of a sentence, to make it fit: only what starts anew stands by itself. */
export function sentences(stats: string[]) {
  const out: string[] = []
  for (const s of stats) {
    let first = true
    for (const l of plain(s).split('\n').map(l => l.trim()).filter(Boolean)) {
      const before = first ? '' : out.at(-1)!
      if (!first && (!/^[A-Z\d+-]/.test(l) || /\b(a|an|the|to|by|of|in|on|at|for|with|when|and|or|than|be|more|less|against|nearby)$/i.test(before))) out[out.length - 1] = `${before} ${l}`
      else out.push(l)
      first = false
    }
  }
  return out
}
/** Clockwise from the top, as the game draws the orbits. */
const place = (g: { x: number; y: number }, r: number, turn: number) => ({ x: Math.round(g.x + r * Math.sin(turn)), y: Math.round(g.y - r * Math.cos(turn)) })
const degrees = (l: number[]) => l.map(d => d * Math.PI / 180)
/** The orbits whose places are not evenly spaced. */
const UNEVEN: Record<number, number[]> = {
  16: degrees([0, 30, 45, 60, 90, 120, 135, 150, 180, 210, 225, 240, 270, 300, 315, 330]),
  40: degrees([0, 10, 20, 30, 40, 45, 50, 60, 70, 80, 90, 100, 110, 120, 130, 135, 140, 150, 160, 170, 180, 190, 200, 210, 220, 225, 230, 240, 250, 260, 270, 280, 290, 300, 310, 315, 320, 330, 340, 350]),
}

interface Official {
  groups: Record<string, { x: number; y: number }>; constants: { skillsPerOrbit: number[]; orbitRadii: number[] }; points: { totalPoints: number }
  nodes: Record<string, { skill?: number; name?: string; stats?: string[]; group: number; orbit: number; orbitIndex: number; out: string[]; isNotable?: boolean; isKeystone?: boolean; isMastery?: boolean; isWormhole?: boolean; variantEffects?: { effect: number; stats: string[] }[] }>
}
/** The page of the site hands the whole tree to its script as one JSON object. */
export function readOfficial(html: string): AtlasTree {
  const start = html.indexOf('passiveSkillTreeData = {') + 23, end = html.indexOf('};', start) + 1
  if (start < 23 || !end) throw new Error('la pagina non ha i dati dell\'albero')
  const d = JSON.parse(html.slice(start, end)) as Official, { skillsPerOrbit, orbitRadii } = d.constants
  const at = (n: Official['nodes'][string]) => place(d.groups[n.group], orbitRadii[n.orbit], UNEVEN[skillsPerOrbit[n.orbit]]?.[n.orbitIndex] ?? n.orbitIndex / skillsPerOrbit[n.orbit] * 2 * Math.PI)
  const all = Object.entries(d.nodes).filter(([id]) => id !== 'root'), real = all.filter(([, n]) => !n.isMastery), gate = new Set(real.filter(([, n]) => n.isWormhole).map(([id]) => id))
  const root = Number(d.nodes.root?.out[0]), ids = new Set(real.map(([id]) => id)), pairs = real.flatMap(([id, n]) => n.out.filter(o => ids.has(o)).map(o => [id, o]))
  if (!root || real.length < 100 || !d.points?.totalPoints) throw new Error('i dati dell\'albero non sono quelli attesi')
  const topics = new Map(all.filter(([, n]) => n.isMastery && n.name).map(([, n]) => [n.group, n.name!]))
  const numbers = (l: string[][]) => l.map(([a, b]): [number, number] => [Number(a), Number(b)])
  return {
    id: 'atlas', name: 'Atlas', start: root, points: d.points.totalPoints,
    nodes: real.map(([id, n]): TreeNode => ({
      id: Number(id), ...at(n), name: n.name || 'Atlas', type: Number(id) === root ? 'ClassStart' : n.isKeystone ? 'Keystone' : n.isNotable ? 'Notable' : n.isWormhole ? 'Socket' : 'Normal', lines: sentences(n.stats ?? []),
      ...(topics.has(n.group) ? { topic: topics.get(n.group) } : {}),
      ...(n.variantEffects?.length ? { options: n.variantEffects.map(v => ({ value: v.effect, name: '', lines: sentences(v.stats) })) } : {}),
    })),
    links: numbers(pairs.filter(([a, b]) => !(gate.has(a) && gate.has(b)))), jumps: numbers(pairs.filter(([a, b]) => gate.has(a) && gate.has(b))),
    // the masteries of the atlas do nothing: they tell what the nodes around are about
    regions: all.filter(([, n]) => n.isMastery && n.name).map(([, n]) => ({ ...at(n), name: n.name! })),
  }
}

interface Datamined {
  orbit_radii: number[]; skills_per_orbit: number[]; roots: number[]
  passives: Record<string, { hash: number; id: string; name: string; stat_text: string[]; stats: Record<string, number>; is_keystone: boolean; is_notable: boolean; is_atlas_root: boolean; is_free: boolean; atlas_subtree?: { id: string } }>
  groups: { x: number; y: number; passives: { hash: number; radius: number; position_clockwise: number; connections: number[] }[] }[]
}
export function readDatamined(d: Datamined): AtlasTree[] {
  const known = new Map(Object.values(d.passives).map(p => [p.hash, p])), of = (hash: number) => known.get(hash)!.atlas_subtree?.id ?? ''
  const placed = d.groups.flatMap(g => g.passives.filter(p => known.has(p.hash)).map(p => ({ ...p, ...place(g, d.orbit_radii[p.radius], p.position_clockwise / d.skills_per_orbit[p.radius] * 2 * Math.PI) })))
  const trees = d.roots.map((start): AtlasTree => {
    const id = of(start), mine = placed.filter(p => of(p.hash) === id)
    const nodes = mine.map((p): TreeNode => {
      const n = known.get(p.hash)!
      return {
        id: p.hash, x: p.x, y: p.y, name: n.name || id || 'Atlas', type: p.hash === start ? 'ClassStart' : n.is_keystone ? 'Keystone' : n.is_notable ? 'Notable' : 'Normal', lines: sentences(n.stat_text), ...(id ? { topic: id } : {}),
        ...(n.is_free ? { free: true } : {}),
        // a stat made only to be shown stands for a choice
        ...(Object.keys(n.stats).some(s => s.startsWith('dummy_') && n.is_keystone) ? { asks: true } : {}),
      }
    })
    // every node can be taken in the end: the points are as many as the nodes
    return { id: id || 'atlas', name: id || 'Atlas', start, points: nodes.filter(n => n.id !== start && !n.free).length, nodes, links: mine.flatMap(p => p.connections.filter(c => known.has(c)).map((c): [number, number] => [p.hash, c])), jumps: [], regions: [] }
  })
  if (trees.length < 2 || trees.some(t => t.points < 5)) throw new Error('i dati dell\'albero non sono quelli attesi')
  return trees.sort((a, b) => Number(b.id === 'atlas') - Number(a.id === 'atlas') || a.name.localeCompare(b.name))
}

/** Patches in the middle of a league change nodes and choices: read again at every version of the game, and the tree every week anyway. */
const patch = (g: Game) => `${currentLeague(g).id}/${FORMAT}/${gameData(g)?.version ?? ''}`
const version = (g: Game) => `${patch(g)}/${Math.floor(Date.now() / 1000 / (7 * DAY))}`
export async function atlasData(g: Game): Promise<AtlasData> {
  const d = await kept(`atlas-${g}`, version(g), async (): Promise<AtlasData> => ({
    trees: g === 'poe1' ? [readOfficial(await (await get(OFFICIAL, 40_000)).text())] : readDatamined(await (await get(DATAMINED, 40_000)).json() as Datamined),
    source: g === 'poe1' ? OFFICIAL : DATAMINED, readAt: new Date().toISOString(),
  }))
  if (!d) throw new BadRequest('Non riesco a leggere l\'albero dell\'atlas: il sito da cui arriva non risponde. Riprova tra dieci minuti.')
  return d
}

/** The page of a node, with the choices it gives. Nodes with the same name share a page. */
export function readChoice(html: string, node: number): Omit<AtlasChoice, 'source'> {
  const part = html.split('newItemPopup').slice(1).find(p => p.match(/PassiveSkillsHash<\/div>\s*<div class="value">(\d+)/)?.[1] === String(node))
  if (!part) throw new Error('la pagina non parla di questo nodo')
  const read = (s: string) => s.replace(/<br\s*\/?>/g, ' ').replace(/<[^>]+>/g, '').replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
  // "map item drop rarity +% [15]" is how the game calls what it has no words for: worth reading only when there is nothing else
  const options = [...part.slice(0, part.indexOf('PassiveSkillsHash')).matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)]
    .map(m => read(m[1].replace(/<span class="secondary">[\s\S]*?<\/span>/g, '')) || read(m[1]).replace(/^(.*?)\s*\+%\s*\[(-?\d+)\]$/, '$2% increased $1')).filter(Boolean)
  return { needs: [...part.matchAll(/<div class="property">([\s\S]*?)<\/div>/g)].map(m => read(m[1])).filter(n => n && !n.startsWith('SubTree')), options: options.map(o => ({ value: o, name: '', lines: [o] })) }
}
/** The data of PoE 2 says that a node asks for a choice, not which: poe2db does. One page, only for the node being looked at. */
export async function atlasChoice(g: Game, node: number): Promise<AtlasChoice> {
  const n = (await atlasData(g)).trees.flatMap(t => t.nodes).find(n => n.id === node)
  if (g !== 'poe2' || !n?.asks) throw new BadRequest('questo nodo non chiede di scegliere')
  const source = `https://poe2db.tw/us/${encodeURIComponent(n.name.replace(/['’]/g, '').replace(/ /g, '_'))}`
  const c = await kept(`atlas-choice-${node}`, patch(g), async () => readChoice(await (await get(source)).text(), node))
  return { needs: c?.needs ?? [], options: c?.options ?? [], source }
}

// ---------------------------------------------------------------- the trees kept by the user

export const listAtlases = (g: Game): SavedAtlas[] => (db.prepare('SELECT * FROM atlases WHERE game = ? ORDER BY name COLLATE NOCASE, id').all(g) as Record<string, any>[])
  .map(a => ({ id: a.id, name: a.name, league: a.league, taken: JSON.parse(a.taken), picks: JSON.parse(a.picks), changedAt: a.changed_at }))

export function saveAtlas(b: any) {
  const name = typeof b.name === 'string' ? b.name.trim().slice(0, 80) : ''
  if (!name) throw new BadRequest('Dai un nome all\'albero.')
  if (!Array.isArray(b.taken) || b.taken.length > 1000 || !b.taken.every(Number.isInteger)) throw new BadRequest('nodi non validi')
  const taken: number[] = [...new Set<number>(b.taken)], picks = Object.fromEntries(Object.entries(b.picks ?? {}).filter(([id, v]) => taken.includes(Number(id)) && (typeof v === 'number' || (typeof v === 'string' && v.length < 500))))
  const row = [name, JSON.stringify(taken), JSON.stringify(picks), new Date().toISOString()] as const
  if (b.id) {
    const cur = db.prepare('SELECT game FROM atlases WHERE id = ?').get(Number(b.id)) as { game: Game } | undefined
    if (!cur) throw new BadRequest('albero non trovato')
    db.prepare('UPDATE atlases SET name = ?, taken = ?, picks = ?, changed_at = ?, league = ? WHERE id = ?').run(...row, currentLeague(cur.game).id, Number(b.id))
    return { id: Number(b.id) }
  }
  const g = asGame(b.game)
  return { id: Number(db.prepare('INSERT INTO atlases (name, taken, picks, changed_at, league, game) VALUES (?, ?, ?, ?, ?, ?)').run(...row, currentLeague(g).id, g).lastInsertRowid) }
}
