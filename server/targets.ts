import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { BuildPath, Target, TargetState, Tier } from '../shared/types.ts'
import { type Row, getBuild, loaded, prefsOf } from './builds.ts'
import { ROOT } from './config.ts'
import { db } from './db.ts'
import { answer } from './answers.ts'
import { askBuild, solve } from './engine.ts'
import { BadRequest } from './errors.ts'
import { market } from './market.ts'
import { metaFor, refsKey } from './refs.ts'
import { searchable } from './tradeids.ts'

/** How much can be spent: tier of the modifiers, how many useful ones on an item, dearest rune in divine orbs. */
export const TIERS: Record<Tier, { tier: number; mods: number; rune: number; chase: boolean }> = {
  economico: { tier: 3, mods: 4, rune: 0.1, chase: false },
  buono: { tier: 2, mods: 5, rune: 1.5, chase: false },
  massimo: { tier: 1, mods: 6, rune: 10, chase: true },
}
export const asTier = (t: unknown) => { if (typeof t !== 'string' || !(t in TIERS)) throw new BadRequest('livello di spesa sconosciuto'); return t as Tier }

/** What can go in a socket at a spending level; without prices, anything. */
export const affordable = (rows: { name: string; priceDiv: number }[], tier: Tier) => (rows.length ? rows.filter(r => r.priceDiv <= TIERS[tier].rune).map(r => r.name) : undefined)

/** Uniques that usually cost a fortune: a list kept by hand, to look at again every league. */
const chase = (g: 'poe1' | 'poe2'): string[] => JSON.parse(fs.readFileSync(path.join(ROOT, 'chase.json'), 'utf8'))[g]

/** Grows when the search changes so much that the sets found before are worth looking for again. */
const SEARCH = 8
/** What the target depends on: tree, gems, options, choices and the builds to learn from, but not the gear worn. */
export function core(row: Row, xml: string) {
  const parts = ['Build', 'Tree', 'Skills', 'Config'].map(tag => xml.match(new RegExp(`<${tag}[ >][\\s\\S]*?</${tag}>`))?.[0] ?? '')
  // the first section also holds the results, which change with the gear
  parts[0] = parts[0].match(/\b(?:level|className|ascendClassName|mainSocketGroup)="[^"]*"/g)?.sort().join() ?? ''
  return createHash('sha1').update(JSON.stringify([SEARCH, parts, row.main_group, row.weight, row.prefs, refsKey(row.id)])).digest('hex')
}

interface Job { progress: Record<string, number>; text: string; error: string | null; stop: AbortController }
const jobs = new Map<number, Job>()

const saved = (id: number) => db.prepare('SELECT * FROM targets WHERE build_id = ?').all(id) as { tier: Tier; made_at: string; core: string; result: string }[]

export function targetState(id: unknown): TargetState {
  const row = getBuild(id), job = jobs.get(row.id), now = core(row, loaded(row).xml)
  const tiers: TargetState['tiers'] = {}
  for (const s of saved(row.id)) {
    const t = JSON.parse(s.result) as Target
    for (const i of t.items) searchable(row.game, i.valuable?.mods)
    tiers[s.tier] = { ...t, madeAt: s.made_at, stale: s.core !== now }
  }
  const all = job && Object.values(job.progress)
  return { tiers, chase: chase(row.game), job: job ? { progress: all!.reduce((a, b) => a + b, 0) / all!.length, text: job.text, error: job.error, running: Object.values(job.progress).some(p => p < 1) && !job.error } : null }
}

/** Starts the search for every spending level; a few at a time, each in its own process. */
export async function findTarget(b: any) {
  const row = getBuild(b.id), old = jobs.get(row.id)
  if (b.stop) { old?.stop.abort(); jobs.delete(row.id); return { ok: true } }
  if (old && !old.error && Object.values(old.progress).some(p => p < 1)) return { ok: true }
  const l = loaded(row), key = core(row, l.xml), prefs = prefsOf(row)
  const names = (b.tiers ? [b.tiers].flat().map(asTier) : Object.keys(TIERS)) as Tier[]
  const job: Job = { progress: Object.fromEntries(names.map(n => [n, 0])), text: '', error: null, stop: new AbortController() }
  jobs.set(row.id, job)
  const rows = market(row.game).rows, meta = await metaFor(row)
  // with other builds to learn from there are two ways in, from what they wear and from the calculations alone: the better one wins
  const ways = meta ? [false, true] : [false], found: Partial<Record<Tier, (Target & { value: number })[]>> = {}
  const one = async ({ name, plain }: { name: Tier; plain: boolean }) => {
    const t = TIERS[name], share = (done: number) => { parts[`${name}${plain}`] = done; job.progress[name] = ways.reduce((a, w) => a + (parts[`${name}${w}`] ?? 0), 0) / ways.length }
    const result = await solve(row.game, l, {
      cmd: 'bis', meta, plain, weight: row.weight, tier: t.tier, mods: t.mods, ilvl: 82, locks: prefs.locks,
      skip: [...prefs.skip, ...(t.chase ? [] : chase(row.game))],
      runes: affordable(rows, name),
    } as { cmd: string }, (done, text) => { share(Math.min(done, 0.99)); job.text = text }, job.stop.signal)
    if (job.stop.signal.aborted) return
    const all = found[name] = [...found[name] ?? [], result]
    if (all.length < ways.length) return share(1)
    const best = all.reduce((a, b) => (b.value > a.value ? b : a))
    db.prepare('INSERT OR REPLACE INTO targets (build_id, tier, made_at, core, result) VALUES (?, ?, ?, ?, ?)').run(row.id, name, new Date().toISOString(), key, JSON.stringify(best))
    share(1)
    // the order of the changes is the first thing the page shows
    void targetPath(row.id, name).catch(() => {})
  }
  // half the processor at most, and only what fits in the free memory: each takes some 700 MB
  const queue = names.flatMap(name => ways.map(plain => ({ name, plain }))), parts: Record<string, number> = {}, lanes = Math.max(1, Math.min(3, Math.floor(os.availableParallelism() / 2), Math.floor(os.freemem() / 1e9) - 1))
  const lane = async () => { for (let n; (n = queue.shift());) await one(n) }
  Promise.all(Array.from({ length: lanes }, lane)).then(() => jobs.delete(row.id), e => {
    if (job.stop.signal.aborted) return
    console.error('ricerca BiS:', e.message)
    job.error = e.message
    job.stop.abort()
  })
  return { ok: true }
}

const wanted = (t: Target) => t.items.filter(i => !i.own).map(i => ({ slot: i.slot, raw: i.raw, moved: i.moved?.from }))
export function targetItems(id: number, tier: unknown) {
  const s = saved(id).find(x => x.tier === asTier(tier))
  if (!s) throw new BadRequest('Calcola prima il BiS della build.')
  return wanted(JSON.parse(s.result))
}

/** What to change first, from the gear worn today to the target. */
export async function targetPath(id: unknown, tier: unknown, signal?: AbortSignal): Promise<BuildPath> {
  const row = getBuild(id), l = loaded(row), items = targetItems(row.id, tier)
  return answer(row.game, [l.key, 'path', String(row.weight), JSON.stringify(items)], signal, signal => askBuild(row.game, l, { cmd: 'path', weight: row.weight, items } as { cmd: string }, { signal, long: true }))
}
