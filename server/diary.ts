import type { BuildState, BuildSummary, DiaryChange, DiaryEntry } from '../shared/types.ts'
import { type Row, encode, getBuild, loaded } from './builds.ts'
import { db } from './db.ts'
import { askBuild, type Loaded } from './engine.ts'
import { BadRequest } from './errors.ts'
import { versionsOf, withGroup, withOthers } from './versions.ts'

interface Saved { id: number; build_id: number; at: string; kind: DiaryEntry['kind']; title: string; note: string; state: string; changes: string; xml: string; key: string }

export function stateOf(s: BuildSummary): BuildState {
  return {
    level: s.level, skill: s.skill, tree: s.tree, passives: s.passives, profile: s.profile,
    items: Object.fromEntries(s.slots.filter(x => x.item).map(x => [x.slot, x.item!])),
    gems: s.groups.filter(g => g.on).map(g => g.gems.filter(x => x.on).map(x => ({ name: x.name, level: x.level, quality: x.quality }))),
    nodes: Object.fromEntries((s.nodes ?? []).map(n => [n.id, n.name])), big: (s.nodes ?? []).filter(n => n.kind === 'Notable' || n.kind === 'Keystone').map(n => n.name),
  }
}

/** Crafted and target pieces have no name of their own: the base says more. */
const nameOf = (i: { name: string; base: string }) => (i.name === 'BiS' || i.name === 'Obiettivo' ? i.base : i.name)
const clean = (l: string) => l.replace(/ \(Not supported in PoB yet\)$/, '')
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
/** What is different between two moments of a build. */
export function compareStates(a: BuildState, b: BuildState): DiaryChange[] {
  const out: DiaryChange[] = []
  if (a.level !== b.level) out.push({ kind: 'livello', from: String(a.level), to: String(b.level) })
  if (a.skill !== b.skill) out.push({ kind: 'abilità', from: a.skill, to: b.skill })
  for (const slot of new Set([...Object.keys(a.items), ...Object.keys(b.items)])) {
    const x = a.items[slot], y = b.items[slot]
    if (same(x, y)) continue
    const lost = (x?.lines ?? []).filter(l => !y?.lines.includes(l)), got = (y?.lines ?? []).filter(l => !x?.lines.includes(l))
    out.push({ kind: 'item', slot, from: x && nameOf(x), to: y && nameOf(y), base: (y ?? x)!.base, rarity: y?.rarity ?? x?.rarity, lost: lost.map(clean), got: got.map(clean) })
  }
  // gems: grouped by the skill they belong to
  const groups = (s: BuildState) => { const m = new Map<string, Map<string, string>>(); for (const g of s.gems) if (g[0]) m.set(g[0].name, new Map(g.map(x => [x.name, `${x.level}/${x.quality}`]))); return m }
  const ga = groups(a), gb = groups(b)
  for (const name of new Set([...ga.keys(), ...gb.keys()])) {
    const x = ga.get(name) ?? new Map<string, string>(), y = gb.get(name) ?? new Map<string, string>()
    const lost = [...x.keys()].filter(k => !y.has(k)), got = [...y.keys()].filter(k => !x.has(k))
    const levels = [...y.keys()].filter(k => x.has(k) && x.get(k) !== y.get(k)).map(k => `${k} ${x.get(k)} → ${y.get(k)}`)
    if (lost.length || got.length || levels.length) out.push({ kind: 'gemme', slot: name, lost, got: [...got, ...levels] })
  }
  const lost = Object.entries(a.nodes).filter(([id]) => !(id in b.nodes)).map(([, n]) => n), got = Object.entries(b.nodes).filter(([id]) => !(id in a.nodes)).map(([, n]) => n)
  if (lost.length || got.length) out.push({ kind: 'albero', from: String(a.passives), to: String(b.passives), lost, got, main: got.filter(n => b.big?.includes(n)) })
  return out
}

export const SLOTS: Record<string, string> = {
  'Weapon 1': 'Arma', 'Weapon 2': 'Seconda mano', Helmet: 'Elmo', 'Body Armour': 'Armatura', Gloves: 'Guanti', Boots: 'Stivali', Amulet: 'Amuleto', 'Ring 1': 'Anello 1', 'Ring 2': 'Anello 2', Belt: 'Cintura',
}
const slotName = (s: string, base?: string): string => {
  if (s.endsWith(' Swap')) return `${slotName(s.slice(0, -5), base)} (set II)`
  return (s === 'Weapon 2' && /Quiver/.test(base ?? '') ? 'Faretra' : null) ?? SLOTS[s] ?? (s.startsWith('Jewel') ? 'Gioiello' : s)
}
const gemTitle = (c: DiaryChange) => (c.got!.length === 1 && c.lost!.length < 2 ? `${c.slot}: ${c.got![0]}${c.lost![0] ? ` al posto di ${c.lost![0]}` : ''}` : `Gemme di ${c.slot}`)
export function titleOf(changes: DiaryChange[]) {
  const text = changes.map(c => c.kind === 'item' ? `${slotName(c.slot!, c.base)}: ${c.to ?? 'tolto'}` : c.kind === 'gemme' ? gemTitle(c) : c.kind === 'albero' ? (c.main?.length && c.main.length < 3 ? `Albero: ${c.main.join(', ')}` : `Albero ${[c.got!.length && `+${c.got!.length}`, c.lost!.length && `−${c.lost!.length}`].filter(Boolean).join(' ')}`)
    : c.kind === 'livello' ? `Livello ${c.to}` : `Abilità principale: ${c.to}`)
  return text.length > 3 ? `${text.slice(0, 2).join(', ')} e altri ${text.length - 2} cambi` : text.join(', ') || 'Ricalcolo'
}

const lastOf = (id: number, n = 0) => db.prepare('SELECT * FROM diary WHERE build_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?').get(id, n) as Saved | undefined
function insert(row: Row, l: Loaded, state: BuildState, kind: DiaryEntry['kind'], title: string, changes: DiaryChange[]) {
  db.prepare('INSERT INTO diary (build_id, at, kind, title, state, changes, xml, key) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(row.id, new Date().toISOString(), kind, title, JSON.stringify(state), JSON.stringify(changes), withMain(l), l.key)
}

/** The main skill is kept apart from the build: written into the text, going back to it finds the same numbers. */
const withMain = (l: Loaded) => (l.group ? withGroup(l.xml, l.group) : l.xml)
const SESSION = 30 * 60_000
/** Writes a line in the diary when the build is no longer the one of the last line. */
export function record(row: Row, l: Loaded, s: BuildSummary, kind: DiaryEntry['kind'] = 'modifica', title?: string) {
  const last = lastOf(row.id)
  if (last?.key === l.key) return
  const state = stateOf(s)
  if (!last) return insert(row, l, state, 'inizio', 'Inizio del diario', [])
  const changes = compareStates(JSON.parse(last.state), state)
  if (!changes.length && (kind === 'modifica' || kind === 'versione')) { // an option or a note changed: not worth a line, but remember it was seen
    db.prepare('UPDATE diary SET key = ?, xml = ?, state = ? WHERE id = ?').run(l.key, withMain(l), JSON.stringify(state), last.id)
    return
  }
  // several saves in Path of Building in a row are one change
  const before = lastOf(row.id, 1)
  if ((kind === 'modifica' || kind === 'versione') && last.kind === kind && !last.note && before && Date.now() - Date.parse(last.at) < SESSION) {
    const all = compareStates(JSON.parse(before.state), state)
    // gone to another tree and come back: nothing to tell
    if (!all.length && kind === 'versione') {
      db.prepare('DELETE FROM diary WHERE id = ?').run(last.id)
      db.prepare('UPDATE diary SET key = ?, xml = ?, state = ? WHERE id = ?').run(l.key, withMain(l), JSON.stringify(state), before.id)
      return
    }
    db.prepare('UPDATE diary SET at = ?, title = ?, state = ?, changes = ?, xml = ?, key = ? WHERE id = ?').run(new Date().toISOString(), title ?? titleOf(all), JSON.stringify(state), JSON.stringify(all), withMain(l), l.key, last.id)
    return
  }
  insert(row, l, state, kind, title ?? titleOf(changes), changes)
}

export function listDiary(id: unknown): DiaryEntry[] {
  return (db.prepare('SELECT * FROM diary WHERE build_id = ? ORDER BY id DESC').all(getBuild(id).id) as unknown as Saved[])
    .map(r => ({ id: r.id, at: r.at, kind: r.kind, title: r.title, note: r.note, changes: JSON.parse(r.changes), profile: JSON.parse(r.state).profile, level: JSON.parse(r.state).level }))
}

const entry = (id: unknown) => {
  const r = db.prepare('SELECT * FROM diary WHERE id = ?').get(Number(id)) as Saved | undefined
  if (!r) throw new BadRequest('voce del diario non trovata')
  return r
}

export function editDiary(b: any) {
  const r = entry(b.id)
  if (typeof b.note === 'string') db.prepare('UPDATE diary SET note = ? WHERE id = ?').run(b.note.slice(0, 2000), r.id)
  return { ok: true }
}

/** Makes a change to the build kept by the hub and writes it down. Builds that live in Path of Building are changed there. */
export async function change(b: any) {
  const row = getBuild(b.id)
  if (row.file) throw new BadRequest('Questa build è un file di Path of Building: fai lì il cambio e salva, il diario lo registra da solo.')
  await askBuild(row.game, loaded(row), null).then(s => record(row, loaded(row), s))
  const { items, gem, groups, alloc, dealloc, anoint, edits } = b, l = loaded(row)
  const after = await askBuild(row.game, l, { cmd: 'apply', items, gem, groups, alloc, dealloc, anoint, edits } as { cmd: string })
  return replace(row, withOthers(l.xml, after.xml), items?.length ? 'item' : gem || groups?.length ? 'gemme' : 'albero')
}

/** The build with some changes made, as a code for Path of Building; the one in the hub stays as it is. */
export async function changedCode(b: any) {
  const row = getBuild(b.id), l = loaded(row), { items, groups, edits } = b
  const after = await askBuild(row.game, l, { cmd: 'apply', items, groups, edits } as { cmd: string })
  return { code: encode(withOthers(l.xml, after.xml)) }
}

/** Goes back to an earlier line; that too is written in the diary. */
export async function restore(b: any) {
  const old = entry(b.id), row = getBuild(old.build_id)
  if (row.file) throw new BadRequest('Questa build è un file di Path of Building: puoi copiarne la versione, non ripristinarla da qui.')
  // the main skill is a place in a list of gems: in another list it means something else
  if (versionsOf(old.xml).now.gems !== versionsOf(row.xml!).now.gems) db.prepare('UPDATE builds SET main_group = NULL WHERE id = ?').run(row.id)
  return replace(row, old.xml, 'ripristino', `Ritorno a «${old.title.replace(/^Ritorno a «(.*)»$/, '$1')}»`)
}

async function replace(row: Row, xml: string, kind: DiaryEntry['kind'], title?: string) {
  db.prepare('UPDATE builds SET xml = ? WHERE id = ?').run(xml, row.id)
  const now = getBuild(row.id), l = loaded(now)
  record(now, l, await askBuild(now.game, l, null), kind, title)
  return { ok: true }
}

export const diaryXml = (id: unknown) => entry(id).xml
