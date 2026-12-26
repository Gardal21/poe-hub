import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import type { AnointResult, BuildEntry, BuildPrefs, BuildSummary, Change, Game, GearItem, NodeResult, PlanWish, PobFile, SupportResult, TwoWay, Upgrade } from '../shared/types.ts'
import { USER_AGENT } from './config.ts'
import { searchable } from './tradeids.ts'
import { db } from './db.ts'
import { answer, answered } from './answers.ts'
import { askBuild, hands, type Loaded, type Turn } from './engine.ts'
import { BadRequest, asGame } from './errors.ts'
import { record } from './diary.ts'
import { market } from './market.ts'
import { targetItems } from './targets.ts'
import { readTreeLink } from '../shared/treelink.ts'
import { goesWith, keep, KINDS, treeText, using, versionsOf, withGroup, withKept, withOthers, type Choice } from './versions.ts'

export interface Row { id: number; game: Game; name: string; file: string | null; xml: string | null; main_group: number | null; weight: number; active: number; prefs: string; versions: string | null }

/** Folders where Path of Building keeps its builds, including a custom one set in its options. */
function folders(g: Game) {
  const name = g === 'poe1' ? 'Path of Building' : 'Path of Building (PoE2)'
  const roots = [path.join(os.homedir(), 'Documents'), ...(process.env.OneDrive ? [path.join(process.env.OneDrive, 'Documents'), path.join(process.env.OneDrive, 'Documenti')] : [])]
  return [...new Set(roots.flatMap(root => {
    const dir = path.join(root, name), out = [path.join(dir, 'Builds')]
    try {
      // only the folder path is read: that file also holds the user's PoB logins
      const custom = fs.readFileSync(path.join(dir, 'Settings.xml'), 'utf8').match(/<Misc\b[^>]*\bbuildPath="([^"]+)"/)?.[1]
      if (custom) out.push(path.resolve(custom))
    } catch { /* PoB not installed */ }
    return out
  }))].filter(d => fs.existsSync(d))
}

export function pobFiles(g: Game): PobFile[] {
  return folders(g).flatMap(dir => fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(f => f.isFile() && f.name.endsWith('.xml'))
    .map(f => { const file = path.join(f.parentPath, f.name); return { file, name: path.relative(dir, file).slice(0, -4).replaceAll('\\', ' / '), modified: fs.statSync(file).mtime.toISOString() } }))
    .sort((a, b) => b.modified.localeCompare(a.modified))
}

export function checkXml(g: Game, xml: string) {
  const root = xml.match(/<(PathOfBuilding2?)[\s>]/)?.[1]
  if (!root) throw new BadRequest('Questo non è un codice di Path of Building.')
  if ((root === 'PathOfBuilding2') !== (g === 'poe2')) throw new BadRequest(`Questa è una build di PoE ${g === 'poe1' ? '2' : '1'}: cambia gioco in alto e importala lì.`)
  return xml
}

export function decode(code: string) {
  try { return zlib.inflateSync(Buffer.from(code.replace(/\s+/g, ''), 'base64url'), { maxOutputLength: 32 << 20 }).toString('utf8') }
  catch { throw new BadRequest('Codice non valido. In Path of Building apri Import/Export Build e copia tutto il codice.') }
}

export const encode = (xml: string) => zlib.deflateSync(xml).toString('base64').replaceAll('+', '-').replaceAll('/', '_')

export async function fromText(text: string) {
  // the same address Path of Building uses for pobb.in links
  const id = text.trim().match(/^https:\/\/pobb\.in\/(?:pob\/)?([\w-]+)\/?$/)?.[1]
  if (!id) return decode(text)
  const res = await fetch(`https://pobb.in/pob/${id}`, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(15_000) }).catch(() => null)
  if (!res?.ok) throw new BadRequest('pobb.in non ha restituito la build. Incolla il codice invece del link.')
  return decode(await res.text())
}

export const getBuild = (id: unknown) => {
  const row = db.prepare('SELECT * FROM builds WHERE id = ?').get(Number(id)) as Row | undefined
  if (!row) throw new BadRequest('build non trovata')
  return row
}

export function listBuilds(g: Game): BuildEntry[] {
  return (db.prepare('SELECT * FROM builds WHERE game = ? ORDER BY active DESC, name').all(g) as unknown as Row[])
    .map(r => ({ id: r.id, name: r.name, fromPob: !!r.file, prefs: prefsOf(r), weight: r.weight, group: r.main_group, active: !!r.active }))
}

/** Choices about the target gear (slots to keep and uniques to leave out) and what the player says about how the build works. */
export function prefsOf(row: Row): BuildPrefs {
  const p = JSON.parse(row.prefs || '{}')
  return { locks: p.locks ?? {}, skip: p.skip ?? [], ...(p.plan ? { plan: p.plan } : {}) }
}

function setActive(g: Game, id: number) {
  db.prepare('UPDATE builds SET active = (id = ?) WHERE game = ?').run(id, g)
}

function insert(g: Game, name: string, file: string | null, xml: string | null) {
  const { lastInsertRowid } = db.prepare('INSERT INTO builds (game, name, file, xml) VALUES (?, ?, ?, ?)').run(g, name, file, xml)
  setActive(g, Number(lastInsertRowid))
  return { id: Number(lastInsertRowid) }
}

export async function addBuild(b: any) {
  const g = asGame(b.game)
  if (b.file) {
    const known = pobFiles(g).find(f => f.file === b.file) // never open a path that is not in PoB's own folders
    if (!known) throw new BadRequest('file non trovato tra le build di Path of Building')
    checkXml(g, fs.readFileSync(known.file, 'utf8'))
    const old = db.prepare('SELECT id FROM builds WHERE file = ?').get(known.file) as { id: number } | undefined
    if (old) { setActive(g, old.id); return old }
    return insert(g, known.name, known.file, null)
  }
  if (typeof b.code !== 'string' || !b.code.trim()) throw new BadRequest('Incolla un codice o un link.')
  return insert(g, String(b.name ?? '').trim() || 'Build importata', null, checkXml(g, await fromText(b.code)))
}

const STYLES = ['still', 'moving', 'melee']
function planOf(p: any): { plan?: PlanWish } {
  const plan: PlanWish = {
    ...(Number.isInteger(p?.part) && p.part > 0 && typeof p.skill === 'string' ? { part: p.part, skill: p.skill } : {}),
    ...(typeof p?.crit === 'boolean' ? { crit: p.crit } : {}), ...(STYLES.includes(p?.style) ? { style: p.style } : {}),
  }
  return Object.keys(plan).length ? { plan } : {}
}

export function editBuild(b: any) {
  const row = getBuild(b.id)
  if (b.active) setActive(row.game, row.id)
  if (typeof b.name === 'string' && b.name.trim()) db.prepare('UPDATE builds SET name = ? WHERE id = ?').run(b.name.trim(), row.id)
  if (typeof b.weight === 'number' && b.weight >= 0 && b.weight <= 1) db.prepare('UPDATE builds SET weight = ? WHERE id = ?').run(b.weight, row.id)
  if (b.prefs) {
    const locks = Object.fromEntries(Object.entries(b.prefs.locks ?? {}).filter(([, v]) => typeof v === 'boolean'))
    const skip = Array.isArray(b.prefs.skip) ? b.prefs.skip.filter((s: unknown) => typeof s === 'string').slice(0, 200) : []
    db.prepare('UPDATE builds SET prefs = ? WHERE id = ?').run(JSON.stringify({ locks, skip, ...planOf(b.prefs.plan) }), row.id)
  }
  // a new code for the same character: the diary shows what changed
  if (typeof b.code === 'string' && b.code.trim()) {
    if (row.file) throw new BadRequest('Questa build si aggiorna da sola quando la salvi in Path of Building.')
    return fromText(b.code).then(xml => { db.prepare('UPDATE builds SET xml = ? WHERE id = ?').run(checkXml(row.game, xml), row.id); return { ok: true } })
  }
  if (Number.isInteger(b.group)) db.prepare('UPDATE builds SET main_group = ? WHERE id = ?').run(b.group, row.id)
  return { ok: true }
}

export function deleteBuild(id: unknown) {
  const row = getBuild(id)
  db.prepare('DELETE FROM builds WHERE id = ?').run(row.id)
  const next = db.prepare('SELECT id FROM builds WHERE game = ? LIMIT 1').get(row.game) as { id: number } | undefined
  if (row.active && next) setActive(row.game, next.id)
  return { ok: true }
}

export function loaded(row: Row): Loaded {
  let xml = row.xml
  if (row.file) {
    // read again every time: changes saved in Path of Building show up here
    try { xml = fs.readFileSync(row.file, 'utf8') } catch { throw new BadRequest(`Il file di "${row.name}" non c'è più. Elimina la build e importala di nuovo.`) }
  }
  if (row.file && row.versions) xml = withKept(xml!, JSON.parse(row.versions))
  return asLoaded(xml!, row.main_group, prefsOf(row).plan)
}
export const asLoaded = (xml: string, group: number | null, plan?: PlanWish): Loaded => ({ key: createHash('sha1').update(`${group}\n${plan ? JSON.stringify(plan) : ''}${xml}`).digest('hex'), xml, group, plan })

/** What a build is, also one that is not kept in the hub. */
export const summaryOf = (g: Game, l: Loaded, turn?: Turn): Promise<BuildSummary> => answer(g, [l.key], turn?.signal, signal => askBuild(g, l, null, { ...turn, signal }))
/** The main skill is a place in the list of the gems: with another set of them, the same skill there or the one that hits hardest. */
export async function groupFor(g: Game, xml: string, skill?: string, turn?: Turn): Promise<number> {
  const s = await summaryOf(g, asLoaded(xml, null), turn)
  return s.groups.find(x => x.on && x.gems.some(y => !y.support && y.on && y.name === skill))?.index ?? (await askBuild(g, asLoaded(xml, null), { cmd: 'strongest' }, turn) as { group: number }).group
}

export async function buildSummary(id: unknown): Promise<BuildSummary> {
  const row = getBuild(id), l = loaded(row)
  const known = answered(row.game, [l.key]) as BuildSummary | null
  const s = known ?? await summaryOf(row.game, l)
  record(row, l, s)
  // the next questions will need the build loaded: do it now, while the page is being looked at; the long ones have an engine of their own
  if (known) void askBuild(row.game, l, null, { quiet: true, first: true }).catch(() => {})
  if (hands(row.game) > 1) void askBuild(row.game, l, null, { quiet: true, long: true }).catch(() => {})
  const versions = versionsOf(l.xml)
  return { ...s, key: l.key, ...(KINDS.some(k => versions[k].length > 1) ? { versions } : {}) }
}

/** Looks at another tree of the same build, with the gear and gems that go with it, or at another set of either. */
export async function chooseVersion(b: any) {
  const row = getBuild(b.id), was = loaded(row), before = await buildSummary(row.id), { now, apart: _, ...lists } = versionsOf(was.xml)
  const asked = Object.fromEntries(KINDS.filter(k => Number.isInteger(b[k])).map(k => [k, b[k]])) as Partial<Choice>
  const want: Choice = { ...now, ...(asked.tree ? goesWith(was.xml, asked.tree) : {}), ...asked }, moved = KINDS.filter(k => want[k] !== now[k])
  if (!moved.length) return { followed: [] }
  const xml = using(was.xml, want)
  let group = row.main_group
  if (moved.includes('gems')) group = await groupFor(row.game, xml, before.skill)
  if (row.file) {
    const kept = keep(fs.readFileSync(row.file, 'utf8'), want)
    db.prepare('UPDATE builds SET versions = ?, main_group = ? WHERE id = ?').run(kept && JSON.stringify(kept), group, row.id)
  } else if (moved.includes('gems')) db.prepare('UPDATE builds SET xml = ?, main_group = NULL WHERE id = ?').run(withGroup(xml, group!), row.id)
  else db.prepare('UPDATE builds SET xml = ? WHERE id = ?').run(xml, row.id)
  const after = getBuild(row.id), l = loaded(after), what = asked.tree ? 'tree' : moved[0]
  const name = lists[what].find(x => x.id === want[what])!.name
  record(after, l, await askBuild(after.game, l, null) as BuildSummary, 'versione', { tree: moved.includes('tree') ? `Passaggio all'albero «${name}»` : `Set dell'albero «${name}»`, items: `Passaggio all'equipaggiamento «${name}»`, gems: `Passaggio alle gemme «${name}»`, options: `Passaggio alla configurazione «${name}»` }[what])
  return { followed: moved.filter(k => k !== what) }
}

/** Only the tree out of a link or of another build, ready to be tried on this one. */
export async function treeFrom(b: any) {
  const row = getBuild(b.id), text = String(b.text ?? '').trim()
  // its own, to close the gaps it has
  if (b.own) return treeText(loaded(row).xml)
  if (!text) throw new BadRequest('Incolla un link o un codice.')
  if (/atlas-skill-tree/.test(text)) throw new BadRequest('Questo è un albero dell\'atlas: importalo in Farming, nella scheda Albero dell\'atlas.')
  let link: ReturnType<typeof readTreeLink>
  try { link = readTreeLink(text) } catch (e) { throw new BadRequest((e as Error).message) }
  const empty = () => new BadRequest('Questo albero è vuoto: non c\'è nemmeno un punto da importare.')
  if (link) { if (!link.nodes.length) throw empty(); return { value: link.code, name: '', of: 1 } }
  if (/^https?:/.test(text) && !/^https:\/\/pobb\.in\//.test(text)) throw new BadRequest('Non riconosco questo link. Vanno bene quelli dell\'albero del sito ufficiale e di pobb.in, oppure un codice di Path of Building.')
  const tree = treeText(checkXml(row.game, await fromText(text)))
  if (!/^<Spec[^>]*\snodes="\d/.test(tree.value)) throw empty()
  return tree
}

const COMMANDS = ['measure', 'draft', 'uniques', 'bases', 'rare', 'nodes', 'anoints', 'supports', 'compare', 'trial', 'gems', 'fits', 'catalog', 'gear']
/** Questions that take long are asked a bit at a time, in seconds: whoever asks something quick meanwhile gets a turn in between. */
const SLICE = .25
async function inParts(row: Row, l: Loaded, q: { cmd: string }, turn: Turn) {
  // each engine free to help goes through one candidate out of `step`
  const step = hands(row.game)
  return (await Promise.all(Array.from({ length: step }, async (_, i) => {
    const parts: any[] = []
    for (let from: number | undefined = i + 1; from; from = parts.at(-1).next) parts.push(await askBuild(row.game, l, { ...q, from, step, budget: SLICE } as { cmd: string }, { ...turn, part: true }))
    return parts
  }))).flat()
}
// an empty list comes out of Lua as an empty object
const best = <T,>(lists: T[][], worth: (x: T) => number, n: number) => lists.flatMap(listed).sort((a, b) => worth(b) - worth(a)).slice(0, n)
const listed = <T,>(x: T[]) => (Array.isArray(x) ? x : [])
/** The questions that take seconds: everybody who is free helps, and the pieces of the answer are put together. */
const LONG: Record<string, (row: Row, l: Loaded, q: any, turn: Turn) => Promise<any>> = {
  async nodes(row, l, q, turn) {
    const parts = await inParts(row, l, q, turn), perPoint = (n: NodeResult) => n.score / n.points, all = !!q.only
    return { add: best<NodeResult>(parts.map(p => p.add), perPoint, all ? 40 : 25), drop: best<NodeResult>(parts.map(p => p.drop), perPoint, all ? 40 : 15) }
  },
  async anoints(row, l, q, turn) {
    const parts = await inParts(row, l, q, turn)
    return { list: best<AnointResult>(parts.map(p => p.list), a => a.score, 40), current: parts[0].current }
  },
  async supports(row, l, q, turn) {
    const known = (await inParts(row, l, { ...q, scan: true }, turn)).flatMap(p => listed(p.found))
    return askBuild(row.game, l, { ...q, known }, { ...turn, long: true })
  },
}
export const askLong = (row: Row, l: Loaded, q: { cmd: string }, turn: Turn) => LONG[q.cmd](row, l, q, turn)

/** `quiet` asks ahead of need: it gives way to everything else. */
export async function run(b: any, signal?: AbortSignal) {
  const row = getBuild(b.id)
  if (!COMMANDS.includes(b.cmd)) throw new BadRequest('comando sconosciuto')
  // the rest of the gear is the target set, unless asked to look at what is worn today
  const wear = b.params?.with ? targetItems(row.id, b.params.with) : undefined
  const l = loaded(row), q = { weight: row.weight, ...b.params, wear, cmd: b.cmd }
  const work = async (signal?: AbortSignal) => {
    const turn: Turn = { quiet: !!b.quiet, long: !!LONG[b.cmd], signal }
    const r = LONG[b.cmd] ? await askLong(row, l, q, turn) : await askBuild(row.game, l, q, turn)
    if (wear && b.cmd === 'draft') {
      const plain = await askBuild(row.game, l, { ...q, wear: undefined }, turn)
      if (r.list) r.list.forEach((c: TwoWay | false, i: number) => { if (c) c.now = plain.list[i] || null })
      else if (r.total) { r.total.now = plain.total; r.step.now = plain.step }
    } else if (wear) await seenToday(row, r, b, turn)
    return r
  }
  // one for every node the mouse goes over: quick to work out again, and they would push out the answers that took long
  const r = b.cmd === 'draft' && q.edits?.length ? await work(signal) : await answer(row.game, [l.key, JSON.stringify(q)], signal, work)
  if (b.cmd === 'anoints') priceAnoints(row.game, r.list)
  if (b.cmd === 'rare') searchable(row.game, r.valuable)
  return r
}

/** Measured as it is: with a condition to meet, the plain figures on today's gear would say something else. */
const plainly = (s: SupportResult) => s.share === undefined && !s.far && s.last === undefined

/** Tree, gems and anoints are ranked with the target gear on; this adds what the same change does on the build as it is today. */
async function seenToday(row: Row, r: any, b: any, turn: Turn) {
  const todo: [TwoWay, object][] =
    b.cmd === 'nodes' ? [...r.add.map((n: NodeResult) => [n, { alloc: n.id }]), ...r.drop.map((n: NodeResult) => [n, { dealloc: [n.id] }])]
      : b.cmd === 'supports' ? [...[...r.add, ...r.swap, ...r.useful].filter(plainly).map((s: SupportResult) => [s, { gem: { name: s.name, replaces: s.replaces } }]), ...r.present.filter(plainly).map((s: SupportResult) => [s, { gem: { replaces: s.name } }])]
        : b.cmd === 'anoints' ? r.list.slice(0, 20).map((a: AnointResult) => [a, { anoint: a.name }])
          : b.cmd === 'measure' ? r.list.map((c: Change, i: number) => [c, b.params.list[i]]) : []
  if (!todo.length) return
  const EACH = 12, l = loaded(row)
  await Promise.all(Array.from({ length: Math.ceil(todo.length / EACH) }, async (_, at) => {
    const some = todo.slice(at * EACH, (at + 1) * EACH)
    const { list } = await askBuild(row.game, l, { cmd: 'measure', weight: row.weight, edits: b.params.edits, list: some.map(t => t[1]) } as { cmd: string }, { ...turn, part: true }) as unknown as { list: (Change | false)[] }
    some.forEach(([c], i) => { if (c) c.now = list[i] || null })
  }))
}

export function pricesByName(g: Game) {
  return new Map(market(g).rows.map(r => [r.name, r]))
}

/** Name on the exchange: "BlackOil" is "Black Oil", the emotion "Fear" is "Concentrated Liquid Fear". */
export function anointName(s: string, traded: Iterable<string>) {
  if (s.endsWith('Oil')) return s.replace(/([a-z])([A-Z])/g, '$1 $2')
  for (const n of traded) if (n.endsWith(`Liquid ${s}`) && !n.startsWith('Ancient')) return n
  return s
}
function priceAnoints(g: Game, list: AnointResult[]) {
  const prices = pricesByName(g)
  for (const a of list) {
    a.recipe = a.recipe.map(n => anointName(n, prices.keys()))
    const each = a.recipe.map(n => prices.get(n)?.priceDiv)
    a.costDiv = each.every(p => p !== undefined) ? each.reduce((t, p) => t! + p!, 0)! : null
  }
}

/** Saves a copy on the newest passive tree; the original build is left alone. */
export async function convert(id: unknown) {
  const row = getBuild(id)
  const r = await askBuild(row.game, loaded(row), { cmd: 'convert' })
  const made = insert(row.game, `${row.name} (${r.tree.replace('_', '.')})`, null, r.xml)
  db.prepare('UPDATE builds SET weight = ?, main_group = ? WHERE id = ?').run(row.weight, row.main_group, made.id)
  return { ...made, lost: r.lost as number, of: versionsOf(r.xml).tree.length, added: r.added as number, addedElsewhere: r.addedElsewhere as number }
}

/** Saves a copy with some changes of the tree; the original build is left alone. */
export async function copyWith(b: any) {
  const row = getBuild(b.id)
  const l = loaded(row), r = await askBuild(row.game, l, { cmd: 'apply', edits: b.edits } as { cmd: string })
  const made = insert(row.game, String(b.name ?? '').trim() || `${row.name.replace(/( \(albero modificato\))+$/, '')} (albero modificato)`, null, withOthers(l.xml, r.xml))
  db.prepare('UPDATE builds SET weight = ?, main_group = ? WHERE id = ?').run(row.weight, row.main_group, made.id)
  return made
}

export async function listUpgrades(buildId: unknown): Promise<Upgrade[]> {
  const row = getBuild(buildId)
  const rows = db.prepare('SELECT * FROM upgrades WHERE build_id = ? ORDER BY id').all(row.id) as { id: number; slot: string; name: string; raw: string; price: number | null }[]
  if (!rows.length) return []
  const { list } = await run({ id: row.id, cmd: 'compare', params: { items: rows.map(u => ({ raw: u.raw, slot: u.slot })) } })
  return rows.map((u, i) => ({ id: u.id, slot: u.slot, name: u.name, raw: u.raw, price: u.price, item: list[i].item, change: list[i].slots?.[0] ?? null }))
}

/** What can be the start of a craft: the gear worn and the items kept to be judged. */
export async function listGear(buildId: unknown): Promise<GearItem[]> {
  const row = getBuild(buildId), kept = db.prepare('SELECT slot, raw FROM upgrades WHERE build_id = ? ORDER BY id').all(row.id) as { slot: string; raw: string }[]
  const { worn, list } = await run({ id: row.id, cmd: 'gear', params: { list: kept.map(u => u.raw) } }) as { worn: GearItem[]; list: (GearItem | false)[] }
  return [...worn, ...list.flatMap((x, i) => (x ? [{ ...x, slot: kept[i].slot, kept: true }] : []))].map(whole)
}
/** Lua has one empty table for lists and for objects. */
const whole = (x: GearItem): GearItem => ({ ...x, mods: Array.isArray(x.mods) ? x.mods : [], influences: Array.isArray(x.influences) ? x.influences : [] })
/** An item copied without the names of its modifiers, read the way the gear of the build is. */
export async function readGear(b: any): Promise<GearItem> {
  const { list } = await run({ id: b.build, cmd: 'gear', params: { list: [String(b.raw ?? '').slice(0, 20_000)] } }) as { list: (GearItem | false)[] }
  if (!list[0]) throw new BadRequest('Non riconosco la base di questo item. Copialo dal gioco, in inglese, con Ctrl+Alt+C.')
  return whole(list[0])
}

export function saveUpgrade(b: any) {
  const price = b.price === null || b.price === '' || b.price === undefined ? null : Number(b.price)
  if (price !== null && !(price >= 0 && Number.isFinite(price))) throw new BadRequest('prezzo non valido')
  if (b.id) {
    db.prepare('UPDATE upgrades SET price = ? WHERE id = ?').run(price, Number(b.id))
    return { ok: true }
  }
  const row = getBuild(b.buildId)
  if (typeof b.raw !== 'string' || !b.raw.trim() || typeof b.slot !== 'string') throw new BadRequest('item non valido')
  db.prepare('INSERT INTO upgrades (build_id, slot, name, raw, price) VALUES (?, ?, ?, ?, ?)').run(row.id, b.slot, String(b.name || 'Item'), b.raw, price)
  return { ok: true }
}

export function deleteUpgrade(id: unknown) {
  db.prepare('DELETE FROM upgrades WHERE id = ?').run(Number(id))
  return { ok: true }
}
