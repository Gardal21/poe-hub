import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { BuildSummary, EngineInfo, EngineUpdate, Game, PlanWish } from '../shared/types.ts'
import { GAMES, ROOT } from './config.ts'
import { BadRequest } from './errors.ts'
import { say } from './lang.ts'
import { get } from './web.ts'

const DIR = path.join(ROOT, 'engine')
const WINDOWS = process.platform === 'win32'
/** What runs engine.lua; scripts/engine.mjs builds it. */
const HOST = path.join(DIR, WINDOWS ? 'luahost.exe' : 'luajit/src/luajit')
const IDLE = 15 * 60_000, IDLE_ASIDE = 4 * 60_000, LIMIT = 120_000

type Answer = { ok?: any; error?: string; ready?: boolean; progress?: number; text?: string }
interface Running { proc: ChildProcess; waiting: ((a: Answer) => void)[]; loaded: string; summary: BuildSummary | null; idle?: NodeJS.Timeout; log: string; onProgress?: (a: Answer) => void }
/**
 * Engines that work side by side: the first answers whoever is looking at the page, the others take the long searches and what
 * is asked ahead of need. Each holds several hundred MB: on a small computer, or with little memory left, the first does it all.
 */
interface Lane { running?: Running; busy: boolean }
const ASIDE = process.env.POE_HUB_HELPERS ? Number(process.env.POE_HUB_HELPERS) : os.availableParallelism() >= 4 && os.totalmem() > 11e9 ? 2 : 0
const ROOM = 2.5e9
const lanes = Object.fromEntries(GAMES.map(g => [g, Array.from({ length: 1 + ASIDE }, (): Lane => ({ busy: false }))])) as Record<Game, Lane[]>
/** how many can share a long search right now */
export const hands = (g: Game) => lanes[g].filter((l, i) => !i || able(l)).length
const able = (l: Lane) => !!l.running || os.freemem() > ROOM

/** Requests waiting for their turn: first the quick ones somebody looks at, then a bit of the long ones, last those asked ahead of need. */
interface Job { after: number; key?: string; whole?: boolean; first?: boolean; signal?: AbortSignal; go: (l: Lane) => Promise<void>; drop: () => void }
const queue: Record<Game, Job[]> = { poe1: [], poe2: [] }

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
  if (!engineInfo(g)) throw new BadRequest('Path of Building per questo gioco non è ancora pronto: nella pagina Build vedi a che punto è.')
  if (update.queue[0] === g) throw new BadRequest('Sto aggiornando Path of Building: riprova tra poco.')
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

async function start(g: Game, l: Lane): Promise<Running> {
  return l.running = await launch(g, r => { if (l.running === r) delete l.running })
}

const stop = (l: Lane) => { l.running?.proc.kill(); delete l.running }
export const stopEngine = (g: Game) => lanes[g].forEach(stop)

async function send(g: Game, l: Lane, r: Running, q: object): Promise<any> {
  clearTimeout(r.idle)
  const limit = setTimeout(() => { console.error(`motore ${g}: tempo scaduto`); stop(l) }, LIMIT)
  try {
    const a = await new Promise<Answer>(resolve => { r.waiting.push(resolve); r.proc.stdin!.write(JSON.stringify(q) + '\n') })
    if (a.error) throw new BadRequest(a.error)
    return a.ok
  } finally {
    clearTimeout(limit)
    // the engine holds several hundred MB: let it go when nobody uses it
    r.idle = setTimeout(() => stop(l), l === lanes[g][0] ? IDLE : IDLE_ASIDE).unref()
  }
}

/** A long search in a process of its own, so that the rest of the hub keeps answering. */
export async function solve(g: Game, b: Loaded, q: { cmd: string }, onProgress: (done: number, text: string) => void, halt: AbortSignal): Promise<any> {
  const r = await launch(g, () => {})
  const kill = () => { r.proc.kill() }
  halt.addEventListener('abort', kill)
  if (halt.aborted) kill()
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
  } finally { clearTimeout(limit); halt.removeEventListener('abort', kill); kill() }
}

/** `long`: takes seconds. `part`: a slice of something long, so short that also the first engine can take it. `first`: for that one only. */
export interface Turn { quiet?: boolean; long?: boolean; part?: boolean; first?: boolean; signal?: AbortSignal }
/** One request at a time per engine: each holds a single build. Those nobody waits for any more are dropped. */
function inTurn<T>(g: Game, key: string | undefined, job: (l: Lane) => Promise<T>, t: Turn = {}): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    queue[g].push({ after: t.quiet ? 2 : t.long ? 1 : 0, key, whole: !t.part, first: t.first, signal: t.signal, go: l => job(l).then(resolve, reject), drop: () => reject(new BadRequest('richiesta superata')) })
    for (const l of lanes[g]) void work(g, l)
  })
}
/** What an engine does next: a build it has loaded already comes before one it would have to read. */
function next(g: Game, l: Lane): Job | undefined {
  const [first, ...others] = lanes[g], alone = !others.some(able)
  if (l !== first && !able(l)) return
  const mine = queue[g].filter(j => (l === first ? alone || j.first || !j.after || (j.after === 1 && !j.whole) : !j.first && (j.after || (first.busy && j.key === l.running?.loaded))))
  return mine.sort((a, b) => a.after - b.after || Number(b.key === l.running?.loaded) - Number(a.key === l.running?.loaded))[0]
}
async function work(g: Game, l: Lane) {
  if (l.busy) return
  l.busy = true
  for (;;) {
    for (const j of queue[g].filter(j => j.signal?.aborted)) j.drop()
    queue[g] = queue[g].filter(j => !j.signal?.aborted)
    const j = next(g, l)
    if (!j) break
    queue[g].splice(queue[g].indexOf(j), 1)
    await j.go(l)
  }
  l.busy = false
  // no memory left to start another engine: the first one does the rest
  if (l !== lanes[g][0] && queue[g].length) void work(g, lanes[g][0])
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

export const ask = (g: Game, q: { cmd: string }) => inTurn(g, undefined, async l => send(g, l, l.running ?? await start(g, l), q))

export const askBuild = (g: Game, b: Loaded, q: { cmd: string } | null, t?: Turn): Promise<any> => inTurn(g, b.key, async l => {
  const r = l.running ?? await start(g, l)
  if (r.loaded !== b.key) {
    r.loaded = ''
    r.summary = await send(g, l, r, { cmd: 'load', xml: b.xml, group: b.group ?? undefined, plan: b.plan })
    r.loaded = b.key
  }
  if (!q) return r.summary
  // these change the build in memory: the next request has to load it again
  if (q.cmd === 'convert' || q.cmd === 'apply' || q.cmd === 'strongest') r.loaded = ''
  return send(g, l, r, q)
}, t)

export const update: EngineUpdate = { queue: [], mb: 0, copying: false, errors: {} }
/** where somebody says their Path of Building is */
const folders: Partial<Record<Game, string>> = {}
/** Installs or updates the engine of a game. One at a time: the other waits for its turn. */
export function updateEngine(g: Game, folder?: string) {
  if (update.queue.includes(g)) return
  folders[g] = folder
  delete update.errors[g]
  if (update.queue.push(g) === 1) download()
}
function download() {
  const g = update.queue[0]
  if (!g) return
  const name = `Path of Building per ${g === 'poe1' ? 'PoE 1' : 'PoE 2'}`
  Object.assign(update, { mb: 0, copying: false })
  stopEngine(g)
  console.log(say(`Preparo ${name}...`))
  const p = spawn(process.execPath, [path.join(ROOT, 'scripts', 'engine.mjs'), g, ...(folders[g] ? [folders[g]] : [])], { cwd: ROOT, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] })
  let log = '', over = false
  p.on('message', m => { Object.assign(update, m) })
  p.stderr!.on('data', d => { log = (log + d).slice(-2000) })
  const done = (error: string | null) => {
    if (over) return
    over = true
    if (error) update.errors[g] = error
    console[error ? 'error' : 'log'](error ? `${name}: ${error}` : `${name}: pronto.`)
    update.queue.shift()
    download()
  }
  p.on('error', e => done(e.message))
  p.on('close', code => done(code ? log.trim().split('\n').pop() || 'Download interrotto.'
    : engineInfo(g) ? null : 'Scaricato, ma il programma che fa i calcoli non c\'è più: di solito lo toglie l\'antivirus. Aggiungi la cartella dell\'hub alle eccezioni, poi riprova.'))
}
