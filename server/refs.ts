import { family, isUnique, kindOf } from '../shared/slots.ts'
import type { BuildItem, Game, RefBuild, RefItem, RefsState, SlotHabits } from '../shared/types.ts'
import { type Row, buildSummary, checkXml, fromText, getBuild, loaded } from './builds.ts'
import { isCrowd, names, readCrowd } from './crowd.ts'
import { db } from './db.ts'
import { askBuild, study } from './engine.ts'
import { BadRequest } from './errors.ts'

/** What the engine tells about somebody else's build. */
export interface Study {
  class: string; ascendancy: string; level: number; skill?: string; profile: { DPS: number; TotalEHP: number }
  items: { slot: string; item: RefItem['item']; type: string; raw: string }[]
  gems: { name: string; support?: boolean; main?: boolean }[]
}
export interface Saved { id: number; build_id: number; name: string; link: string; source: string; added_at: string; study: string; xml: string | null }

const MOST = 40
export const refRows = (id: number) => db.prepare('SELECT * FROM refs WHERE build_id = ? ORDER BY id').all(id) as unknown as Saved[]

const plain = (skill?: string) => (skill ?? '').replace(/^Vaal | of .+$/g, '').toLowerCase()
/** Mutated versions of a unique count as the unique itself. */
const uniqueName = (n: string) => n.replace(/^Foulborn /, '')

/** A build says something about another one only if it plays the same skill. */
export const alike = (s: Study, skill?: string) => !skill || s.gems.some(g => !g.support && plain(g.name) === plain(skill)) || plain(s.skill) === plain(skill)

/** How often each thing is worn, slot by slot. */
export function habits(list: Study[]): Record<string, SlotHabits> {
  const out: Record<string, SlotHabits & { seen: number; rares: number }> = {}
  for (const s of list) {
    const once = new Set<string>()
    for (const i of s.items) {
      const h = out[kindOf(i.slot)] ??= { seen: 0, rares: 0, rare: 0, uniques: [], mods: [], types: [] }
      h.seen++
      const count = (l: { name: string; n: number }[], name: string) => {
        const key = `${kindOf(i.slot)}|${l === h.uniques ? 'u' : l === h.mods ? 'm' : 't'}|${name}`
        if (once.has(key)) return null
        once.add(key)
        let e = l.find(x => x.name === name)
        if (!e) l.push(e = { name, n: 0 })
        e.n++
        return e
      }
      count(h.types, i.type)
      if (isUnique(i.item)) {
        const e = count(h.uniques, uniqueName(i.item.name)) as SlotHabits['uniques'][number] | null
        if (e && !e.raw) Object.assign(e, { raw: i.raw, item: i.item })
      } else if (i.item.rarity === 'RARE') { h.rares++; for (const l of i.item.lines) count(h.mods, family(l)) }
    }
  }
  for (const h of Object.values(out)) {
    h.rare = h.rares / h.seen
    for (const l of [h.uniques, h.mods, h.types]) l.sort((a, b) => b.n - a.n || a.name.localeCompare(b.name))
  }
  return out
}

interface CrowdItem { name: string; share: number; slot: string; raw: string; item: BuildItem }
const crowdRow = (id: number) => db.prepare('SELECT * FROM crowds WHERE build_id = ?').get(id) as { added_at: string; n: number | null; uniques: string } | undefined
/** When the page does not say how many players it counts, its percentages are read as "out of a hundred". */
const HUNDRED = 100

/** Adds the crowd to what the single builds say: only of uniques, because the page says nothing about rares. */
export function withCrowd(slots: Record<string, SlotHabits>, codes: number, n: number, list: CrowdItem[]) {
  for (const k of new Set(list.map(u => kindOf(u.slot)))) {
    const h = slots[k] ??= { rare: 0, uniques: [], mods: [], types: [] }, here = list.filter(u => kindOf(u.slot) === k)
    for (const u of here) {
      const e = h.uniques.find(x => x.name === u.name) ?? h.uniques[h.uniques.push({ name: u.name, n: 0 }) - 1]
      e.n += Math.round(u.share * n)
      e.raw ??= u.raw
      e.item ??= u.item
    }
    h.uniques.sort((a, b) => b.n - a.n || a.name.localeCompare(b.name))
    // two fingers: who wears one unique ring still has a rare on the other
    const rare = Math.max(0, 1 - here.reduce((t, u) => t + u.share, 0) / (k === 'Ring' ? 2 : 1))
    h.rare = (h.rare * codes + rare * n) / (codes + n)
  }
  return slots
}

export async function refsState(id: unknown): Promise<RefsState> {
  const row = getBuild(id), all = refRows(row.id).map(r => ({ ...r, study: JSON.parse(r.study) as Study })), c = crowdRow(row.id)
  const crowd = c ? { n: c.n, addedAt: c.added_at, uniques: JSON.parse(c.uniques).length } : null, people = c ? c.n ?? HUNDRED : 0
  const slots = (h: Record<string, SlotHabits>, codes: number) => (c ? withCrowd(h, codes, people, JSON.parse(c.uniques)) : h)
  if (!all.length) return { refs: [], n: people, codes: 0, crowd, slots: slots({}, 0) }
  const { skill } = await buildSummary(row.id)
  const refs = all.map((r): RefBuild => ({ id: r.id, name: r.name, link: r.link, source: r.source, addedAt: r.added_at, alike: alike(r.study, skill), ascendancy: r.study.ascendancy, level: r.study.level, skill: r.study.skill, dps: r.study.profile.DPS, ehp: r.study.profile.TotalEHP,
    items: r.study.items.map(i => ({ slot: i.slot, item: i.item, raw: i.raw })), gems: r.study.gems }))
  const used = all.filter((_, i) => refs[i].alike).map(r => r.study)
  return { refs, n: used.length + people, codes: used.length, crowd, slots: slots(habits(used), used.length) }
}

/** The same habits, the way the search for the best gear reads them. */
export async function metaFor(row: Row) {
  const { n, codes, slots } = await refsState(row.id)
  if (!n) return undefined
  const shares = (l: { name: string; n: number }[], of: number) => Object.fromEntries(l.map(x => [x.name, x.n / of]))
  return { n, codes, slots: Object.fromEntries(Object.entries(slots).map(([k, h]) => [k, { rare: h.rare, uniques: shares(h.uniques, n), mods: shares(h.mods, codes), types: shares(h.types, codes) }])) }
}

/** Changes when the builds to learn from do. */
export const refsKey = (id: number) => [...refRows(id).map(r => r.id), crowdRow(id)?.added_at ?? ''].join()

export function saveStudies(row: Row, list: { name: string; link: string; source: string; study: Study; xml?: string }[]) {
  const put = db.prepare('INSERT INTO refs (build_id, name, link, source, added_at, study, xml) VALUES (?, ?, ?, ?, ?, ?, ?)')
  return list.map(r => Number(put.run(row.id, r.name, r.link, r.source, new Date().toISOString(), JSON.stringify(r.study), r.xml ?? null).lastInsertRowid))
}

/** The page of poe.ninja with everybody who plays the build, copied whole. A new one takes the place of the old one. */
async function addCrowd(row: Row, text: string) {
  const some = names(text).slice(0, 5000)
  const { list } = await askBuild(row.game, loaded(row), { cmd: 'known', names: some } as { cmd: string }) as { list: { slot: string; item: BuildItem; raw: string }[] }
  const of = new Map(list.map(u => [u.item.name, u])), read = readCrowd(text, new Set(of.keys()))
  if (!read.list.length) throw new BadRequest('In questo testo non trovo unici con la loro percentuale. Apri la pagina di poe.ninja con i personaggi, aspetta che si carichi, seleziona tutto, copia e incolla qui.')
  const uniques = read.list.map(u => ({ ...u, ...of.get(u.name)! }))
  db.prepare('INSERT OR REPLACE INTO crowds (build_id, added_at, n, uniques) VALUES (?, ?, ?, ?)').run(row.id, new Date().toISOString(), read.n, JSON.stringify(uniques))
  return { added: 0, ids: [], failed: [], crowd: uniques.length }
}

/** Builds pasted by hand: pobb.in links or codes, one per line, or the page of poe.ninja that counts them. */
export async function addRefs(b: any) {
  const row = getBuild(b.id)
  if (isCrowd(String(b.text ?? ''))) return addCrowd(row, String(b.text).slice(0, 2_000_000))
  const texts = [...new Set(String(b.text ?? '').split(/\s+/).filter(Boolean))].slice(0, 20) as string[]
  if (!texts.length) throw new BadRequest('Incolla uno o più link pobb.in, uno per riga.')
  if (refRows(row.id).length + texts.length > MOST) throw new BadRequest(`Al massimo ${MOST} build di confronto: togline qualcuna.`)
  const known = new Set(refRows(row.id).map(r => r.link).filter(Boolean)), failed: string[] = [], xmls: { link: string; xml: string }[] = []
  for (const t of texts) {
    const link = /^https?:/.test(t) ? t : ''
    if (link && known.has(link)) continue
    try { xmls.push({ link, xml: checkXml(row.game as Game, await fromText(t)) }) } catch (e) { failed.push(`${link || 'codice'}: ${(e as Error).message}`) }
  }
  const { done, errors } = await study<Study>(row.game, xmls.map(x => x.xml))
  const ids = saveStudies(row, done.flatMap((s, i) => (s ? [{ name: `${s.skill ?? 'Build'} ${s.ascendancy}`, link: xmls[i].link, source: 'mano', study: s, xml: xmls[i].xml }] : [])))
  failed.push(...errors.map((e, i) => (e ? `${xmls[i].link || 'codice'}: ${e}` : '')).filter(Boolean))
  return { added: ids.length, ids, failed }
}

export function deleteRef(b: any) {
  const row = getBuild(b.id)
  if (b.crowd) db.prepare('DELETE FROM crowds WHERE build_id = ?').run(row.id)
  else if (b.all) db.prepare('DELETE FROM refs WHERE build_id = ?').run(row.id)
  else db.prepare('DELETE FROM refs WHERE build_id = ? AND id = ?').run(row.id, Number(b.ref))
  return { ok: true }
}
