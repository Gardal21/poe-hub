import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { BuildSummary, EngineInfo, Game, PlanWish } from '../shared/types.ts'
import { GAMES, ROOT } from './config.ts'
import { BadRequest } from './errors.ts'
import { get } from './web.ts'

const DIR = path.join(ROOT, 'engine')
const WINDOWS = process.platform === 'win32'
/** What runs engine.lua; scripts/engine.mjs builds it. */
const HOST = path.join(DIR, WINDOWS ? 'luahost.exe' : 'luajit/src/luajit')
const IDLE = 15 * 60_000, LIMIT = 120_000

type Answer = { ok?: any; error?: string; ready?: boolean; progress?: number; text?: string }
interface Running { proc: ChildProcess; waiting: ((a: Answer) => void)[]; loaded: string; summary: BuildSummary | null; idle?: NodeJS.Timeout; log: string; onProgress?: (a: Answer) => void }
const running: Partial<Record<Game, Running>> = {}
/** Requests waiting for their turn: first the quick ones somebody looks at, then a bit of the long ones, last those asked ahead of need. */
interface Job { after: number; signal?: AbortSignal; go: () => Promise<void>; drop: () => void }
const queue: Record<Game, Job[]> = { poe1: [], poe2: [] }
const busy: Partial<Record<Game, boolean>> = {}

export function engineInfo(g: Game): EngineInfo | null {
  const file = path.join(DIR, 'versions.json')
  if (!fs.existsSync(file) || !fs.existsSync(HOST)) return null
  return JSON.parse(fs.readFileSync(file, 'utf8'))[g] ?? null
}

const PUBLISHED = 'https://raw.githubusercontent.com/PathOfBuildingCommunity', REPOS = { poe1: 'PathOfBuilding', poe2: 'PathOfBuilding-PoE2' }, EVERY = 6 * 3600_000
const published: Partial<Record<Game, string>> = {}
let askedAt = 0
/** Reads which version Path of Building has published: a patch in the middle of a league changes nodes and modifiers, and only a new version brings them here. */
export async function checkEngine(now = false) {
  if (!now && Date.now() - askedAt < EVERY) return
  await Promise.all(GAMES.map(async g => { published[g] = (await (await get(`${PUBLISHED}/${REPOS[g]}/master/manifest.xml`)).text()).match(/<Version number="([\d.]+)"/)?.[1] ?? published[g] }))
  askedAt = Date.now()
}
/** The first is a later version than the second. */
export const later = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true }) > 0
export function newerEngine(g: Game): string | null {
  const mine = engineInfo(g)?.version, theirs = published[g]
  return mine && theirs && later(theirs, mine) ? theirs : null
}

function launch(g: Game, gone: (r: Running) => void): Promise<Running> {
  if (!engineInfo(g)) throw new BadRequest('Il motore di Path of Building non è installato. Installalo dalla pagina Lega.')
  const src = path.join(DIR, g, 'src')
  const runtime = path.join(DIR, g, 'runtime'), script = path.join(ROOT, 'engine-src', 'engine.lua')
  const proc = spawn(HOST, WINDOWS ? [runtime, script] : [script, runtime], { cwd: src, windowsHide: true })
  const r: Running = { proc, waiting: [], loaded: '', summary: null, log: '' }
  let rest = ''
  proc.stdout!.setEncoding('utf8').on('data', (d: string) => {
    rest += d
    for (let i; (i = rest.indexOf('\n')) >= 0; rest = rest.slice(i + 1)) {
      const a: Answer = JSON.parse(rest.slice(0, i))
      if (a.progress !== undefined) r.onProgress?.(a)
      else r.waiting.shift()?.(a)
    }
  })
  proc.stderr!.setEncoding('utf8').on('data', (d: string) => { r.log = (r.log + d).slice(-4000) })
  proc.stdin!.on('error', () => {}) // the exit handler reports it
  const ended = () => {
    gone(r)
    for (const w of r.waiting.splice(0)) w({ error: 'Il motore di calcolo si è fermato. Riprova.' })
  }
  proc.on('exit', code => { if (code) console.error(`motore ${g} terminato (${code})\n${r.log}`); ended() })
  proc.on('error', ended)
  return new Promise((resolve, reject) => r.waiting.push(a => (a.ready ? resolve(r) : reject(new Error(a.error)))))
}

async function start(g: Game): Promise<Running> {
  return running[g] = await launch(g, r => { if (running[g] === r) delete running[g] })
}

export function stopEngine(g: Game) {
  running[g]?.proc.kill()
  delete running[g]
}

async function send(g: Game, r: Running, q: object): Promise<any> {
  clearTimeout(r.idle)
  const limit = setTimeout(() => { console.error(`motore ${g}: tempo scaduto`); stopEngine(g) }, LIMIT)
  try {
    const a = await new Promise<Answer>(resolve => { r.waiting.push(resolve); r.proc.stdin!.write(JSON.stringify(q) + '\n') })
    if (a.error) throw new BadRequest(a.error)
    return a.ok
  } finally {
    clearTimeout(limit)
    // the engine holds several hundred MB: let it go when nobody uses it
    r.idle = setTimeout(() => stopEngine(g), IDLE).unref()
  }
}

/** A long search in a process of its own, so that the rest of the hub keeps answering. */
export async function solve(g: Game, b: Loaded, q: { cmd: string }, onProgress: (done: number, text: string) => void, stop: AbortSignal): Promise<any> {
  const r = await launch(g, () => {})
  const kill = () => { r.proc.kill() }
  stop.addEventListener('abort', kill)
  if (stop.aborted) kill()
  let limit: NodeJS.Timeout | undefined
  // no sign of life for a minute means something is stuck
  const alive = () => { clearTimeout(limit); limit = setTimeout(kill, 60_000) }
  const say = (m: object) => new Promise<any>((resolve, reject) => {
    alive()
    r.waiting.push(a => (a.error ? reject(new BadRequest(a.error)) : resolve(a.ok)))
    r.proc.stdin!.write(JSON.stringify(m) + '\n')
  })
  r.onProgress = a => { alive(); onProgress(a.progress!, a.text ?? '') }
  try {
    await say({ cmd: 'load', xml: b.xml, group: b.group ?? undefined, plan: b.plan })
    return await say(q)
  } finally { clearTimeout(limit); stop.removeEventListener('abort', kill); kill() }
}

export interface Turn { quiet?: boolean; long?: boolean; signal?: AbortSignal }
/** One request at a time per game: the engine holds a single build. Those nobody waits for any more are dropped. */
function inTurn<T>(g: Game, job: () => Promise<T>, t: Turn = {}): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    queue[g].push({ after: t.quiet ? 2 : t.long ? 1 : 0, signal: t.signal, go: () => job().then(resolve, reject), drop: () => reject(new BadRequest('richiesta superata')) })
    void work(g)
  })
}
async function work(g: Game) {
  if (busy[g]) return
  busy[g] = true
  for (;;) {
    for (const j of queue[g].filter(j => j.signal?.aborted)) j.drop()
    queue[g] = queue[g].filter(j => !j.signal?.aborted)
    const next = [0, 1, 2].map(n => queue[g].find(j => j.after === n)).find(Boolean)
    if (!next) break
    queue[g].splice(queue[g].indexOf(next), 1)
    await next.go()
  }
  busy[g] = false
}

/** Reads builds in a process of their own: the one in use stays loaded. */
export async function study<T>(g: Game, xmls: string[], onEach?: (n: number) => void): Promise<{ done: (T | null)[]; errors: string[] }> {
  const done: (T | null)[] = [], errors: string[] = []
  if (!xmls.length) return { done, errors }
  let gone = false
  const r = await launch(g, () => { gone = true })
  try {
    for (const [i, xml] of xmls.entries()) {
      if (gone) throw new Error('Il motore di calcolo si è fermato.')
      const limit = setTimeout(() => r.proc.kill(), LIMIT)
      const a = await new Promise<Answer>(resolve => { r.waiting.push(resolve); r.proc.stdin!.write(JSON.stringify({ cmd: 'study', xml }) + '\n') })
      clearTimeout(limit)
      done[i] = a.ok ?? null; errors[i] = a.error ? a.error.split('\n')[0] : ''
      onEach?.(i + 1)
    }
  } finally { r.proc.kill() }
  return { done, errors }
}

export interface Loaded { key: string; xml: string; group: number | null; plan?: PlanWish }

export const ask = (g: Game, q: { cmd: string }) => inTurn(g, async () => send(g, running[g] ?? await start(g), q))

export const askBuild = (g: Game, b: Loaded, q: { cmd: string } | null, t?: Turn): Promise<any> => inTurn(g, async () => {
  const r = running[g] ?? await start(g)
  if (r.loaded !== b.key) {
    r.loaded = ''
    r.summary = await send(g, r, { cmd: 'load', xml: b.xml, group: b.group ?? undefined, plan: b.plan })
    r.loaded = b.key
  }
  if (!q) return r.summary
  // these change the build in memory: the next request has to load it again
  if (q.cmd === 'convert' || q.cmd === 'apply' || q.cmd === 'strongest') r.loaded = ''
  return send(g, r, q)
}, t)

export const update = { running: false, error: null as string | null }
export function updateEngine() {
  if (update.running) return
  Object.assign(update, { running: true, error: null })
  stopEngine('poe1'); stopEngine('poe2')
  const p = spawn(process.execPath, [path.join(ROOT, 'scripts', 'engine.mjs')], { cwd: ROOT, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
  let log = ''
  p.stderr!.on('data', d => { log = (log + d).slice(-2000) })
  const done = (error: string | null) => { if (error) console.error('aggiornamento motore:', error); Object.assign(update, { running: false, error }) }
  p.on('error', e => done(e.message))
  p.on('exit', code => done(code ? `Aggiornamento non riuscito. ${/ENOENT/.test(log) ? 'Serve Git installato.' : log.trim().split('\n').pop()}` : null))
}
