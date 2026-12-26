import { family, isUnique, kindOf } from '../shared/slots.ts'
import type { Game, RefBuild, RefItem, RefsState, SlotHabits } from '../shared/types.ts'
import { type Row, buildSummary, checkXml, fromText, getBuild } from './builds.ts'
import { db } from './db.ts'
import { study } from './engine.ts'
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

export async function refsState(id: unknown): Promise<RefsState> {
  const row = getBuild(id), all = refRows(row.id).map(r => ({ ...r, study: JSON.parse(r.study) as Study }))
  if (!all.length) return { refs: [], n: 0, slots: {} }
  const { skill } = await buildSummary(row.id)
  const refs = all.map((r): RefBuild => ({ id: r.id, name: r.name, link: r.link, source: r.source, addedAt: r.added_at, alike: alike(r.study, skill), ascendancy: r.study.ascendancy, level: r.study.level, skill: r.study.skill, dps: r.study.profile.DPS, ehp: r.study.profile.TotalEHP,
    items: r.study.items.map(i => ({ slot: i.slot, item: i.item, raw: i.raw })), gems: r.study.gems }))
  const used = all.filter((_, i) => refs[i].alike).map(r => r.study)
  return { refs, n: used.length, slots: habits(used) }
}

/** The same habits, the way the search for the best gear reads them. */
export async function metaFor(row: Row) {
  const { n, slots } = await refsState(row.id)
  if (!n) return undefined
  const shares = (l: { name: string; n: number }[]) => Object.fromEntries(l.map(x => [x.name, x.n / n]))
  return { n, slots: Object.fromEntries(Object.entries(slots).map(([k, h]) => [k, { rare: h.rare, uniques: shares(h.uniques), mods: shares(h.mods), types: shares(h.types) }])) }
}

/** Changes when the builds to learn from do. */
export const refsKey = (id: number) => refRows(id).map(r => r.id).join()

export function saveStudies(row: Row, list: { name: string; link: string; source: string; study: Study; xml?: string }[]) {
  const put = db.prepare('INSERT INTO refs (build_id, name, link, source, added_at, study, xml) VALUES (?, ?, ?, ?, ?, ?, ?)')
  return list.map(r => Number(put.run(row.id, r.name, r.link, r.source, new Date().toISOString(), JSON.stringify(r.study), r.xml ?? null).lastInsertRowid))
}

/** Builds pasted by hand: pobb.in links or codes, one per line. */
export async function addRefs(b: any) {
  const row = getBuild(b.id)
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
  if (b.all) db.prepare('DELETE FROM refs WHERE build_id = ?').run(row.id)
  else db.prepare('DELETE FROM refs WHERE build_id = ? AND id = ?').run(row.id, Number(b.ref))
  return { ok: true }
}
