// Installs or updates the Path of Building engines used by the Build page, unmodified, into engine/.
// usage: npm run engine [-- poe1|poe2 [folder of a Path of Building already installed]]    without a game it does both
import { execFile, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { readdir, rm, stat } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import { promisify } from 'node:util'
import path from 'node:path'
import { explain } from '../server/enginefail.ts'
import { asFolder, copyInstalled, findInstalled, lookInto, readList, released } from '../server/pobfolder.ts'

const windows = process.platform === 'win32'
// nobody is there to answer a question, and a dead connection has to end
Object.assign(process.env, { GIT_TERMINAL_PROMPT: '0', GIT_HTTP_LOW_SPEED_LIMIT: '1000', GIT_HTTP_LOW_SPEED_TIME: '120' })
const alive = new Set()
function run(...args) {
  const p = promisify(execFile)(...args)
  alive.add(p.child)
  return p.finally(() => alive.delete(p.child))
}
/** Ends with everything still running here, so that the next attempt finds nobody at work on the same files. */
function halt() {
  const wait = alive.size ? windows ? 1500 : 200 : 0
  for (const c of alive) { if (windows) execFile('taskkill', ['/pid', String(c.pid), '/T', '/F'], () => {}); else c.kill() }
  setTimeout(() => process.exit(1), wait)
}
// the hub that started it has closed
if (process.send) process.once('disconnect', halt)
const root = path.resolve(import.meta.dirname, '..')
const engine = path.join(root, 'engine')
mkdirSync(engine, { recursive: true })

const REPOS = { poe1: 'PathOfBuilding', poe2: 'PathOfBuilding-PoE2' }
const games = process.argv[2] ? [process.argv[2]] : Object.keys(REPOS), folder = process.argv[3]
if (!games.every(g => REPOS[g])) { console.error('Gioco sconosciuto: poe1 o poe2.'); process.exit(1) }
/** What is installed: a game is written here only once it is complete. */
const list = path.join(engine, 'versions.json')
const installed = existsSync(list) ? JSON.parse(readFileSync(list, 'utf8')) : {}
// images, installers and passive trees older than 3.25 are never read by the calculations
const WANTED = ['/src/**', '/runtime/**', '/LICENSE*', '/manifest.xml', '!*.png', '!*.jpg', '!*.webp', '!*.zst', '!*.dds', '!*.exe',
  '!/src/Export/**', '!/src/TreeData/2_*/**', '!/src/TreeData/3_?/**', '!/src/TreeData/3_1?/**', '!/src/TreeData/3_20/**', '!/src/TreeData/3_21/**',
  '!/src/TreeData/3_22*/**', '!/src/TreeData/3_23*/**', '!/src/TreeData/3_24*/**',
  '/src/TreeData/*/Assets.lua'] // newer trees borrow this file from older ones

/** Tells the hub how it is going: the MB arrived, or that the files come from this computer. */
const tell = x => { if (process.connected) process.send(x) }
async function watchSize(dir) {
  const pack = path.join(dir, '.git', 'objects', 'pack')
  const size = async () => (await Promise.all((await readdir(pack).catch(() => [])).map(f => stat(path.join(pack, f)).then(s => s.size, () => 0)))).reduce((a, b) => a + b, 0)
  const before = await size()
  const timer = setInterval(async () => { const now = await size(); tell({ mb: Math.max(0, now - before) / 1e6 }) }, 700)
  return () => clearInterval(timer)
}

const RAW = game => `https://raw.githubusercontent.com/PathOfBuildingCommunity/${REPOS[game]}/master`
const read = async url => { const r = await fetch(url, { signal: AbortSignal.timeout(15_000) }); if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.text() }
const later = (a, b) => a.localeCompare(b, 'en', { numeric: true }) > 0
const clear = dir => rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 400 })

/**
 * Takes a game from the Path of Building already on this computer when that is the current version, otherwise from GitHub.
 * The folder somebody has pointed at is used as it is; so is an old one when GitHub cannot be reached.
 */
async function install(game) {
  const dir = path.join(engine, game), have = installed[game], git = existsSync(path.join(dir, '.git'))
  if (folder) {
    const mine = lookInto(asFolder(folder))
    if (mine?.game !== game) throw new Error(`In quella cartella non c'è Path of Building per ${game === 'poe1' ? 'PoE 1' : 'PoE 2'}: serve quella con dentro «Launch.lua» e «manifest.xml».`)
    return copied(mine, dir, game).catch(e => { throw new Error(`Il Path of Building in quella cartella non si può usare: ${explain(e)}. Reinstallalo, oppure premi Riprova per scaricarlo.`) })
  }
  if (have && git) {
    // an update cut short leaves its locks behind
    for (const f of ['index.lock', 'shallow.lock']) await rm(path.join(dir, '.git', f), { force: true })
    return download(dir, game)
  }
  const [mine, latest] = await Promise.all([findInstalled(game, [have?.from]), read(`${RAW(game)}/manifest.xml`).then(x => readList(x)?.version, () => undefined)])
  if (have && latest && !later(latest, have.version)) return [game, have]
  if (mine && (!latest || !later(latest, mine.version)) && (!have || later(mine.version, have.version))) {
    try { return await copied(mine, dir, game) } catch (e) { console.log(`Il Path of Building in ${mine.dir} non va bene (${e.message}): lo scarico.`) }
  }
  try { return await place(dir, game, to => download(to, game)) } catch (e) {
    if (have || !mine) throw e
    return copied(mine, dir, game).catch(why => { console.log(`Neanche il Path of Building in ${mine.dir} va bene: ${why.message}.`); throw e })
  }
}

/** Makes the new one beside the one in use, which goes away only when the other is complete. */
async function place(dir, game, make) {
  if (!installed[game]) { await clear(dir); return make(dir) }
  const next = `${dir}.new`
  await clear(next)
  const done = await make(next).catch(async e => { await clear(next); throw e })
  await clear(dir)
  // an antivirus may still be reading what has just been written
  for (let i = 0; ; i++) try { renameSync(next, dir); return done } catch (e) { if (i > 20) throw e; await new Promise(r => setTimeout(r, 500)) }
}

async function copied(from, dir, game) {
  tell({ copying: true })
  try {
    return await place(dir, game, async to => {
      await copyInstalled(from, to)
      // what runs it without its window is only in the repository
      for (const f of ['HeadlessWrapper.lua', '_SimpleGraphic.def.lua']) writeFileSync(path.join(to, 'src', f), await read(`${RAW(game)}/src/${f}`))
      await (windows ? machine : (lua ??= buildLuajit()))
      await starts(to)
      const log = path.join(from.dir, 'changelog.txt')
      return [game, { version: from.version, commit: `v${from.version}`, date: (existsSync(log) && released(readFileSync(log, 'utf8'))) || statSync(path.join(from.dir, 'manifest.xml')).mtime.toISOString(), from: from.dir }]
    })
  } finally { tell({ copying: false }) }
}

/** A trial: the calculations have to load before that copy is trusted. */
const starts = dir => new Promise((resolve, reject) => {
  const script = path.join(root, 'engine-src', 'engine.lua'), runtime = path.join(dir, 'runtime')
  const p = spawn(windows ? host : LUAJIT, windows ? [runtime, script] : [script, runtime], { cwd: path.join(dir, 'src'), windowsHide: true, timeout: 90_000 })
  let ok = false, out = '', log = ''
  p.stderr.on('data', d => { log += d })
  p.stdout.on('data', d => { out += d; if (/"ready":\s*true/.test(out)) { ok = true; p.kill() } })
  p.on('error', reject)
  p.on('close', () => (ok ? resolve() : reject(new Error(`i calcoli non partono (${log.trim().split('\n')[0].slice(0, 200)})`))))
})

async function download(dir, game) {
  const quiet = process.send ? await watchSize(dir) : () => {}
  try { return await fetchInto(dir, game, REPOS[game]) } finally { quiet() }
}

async function fetchInto(dir, game, repo) {
  const git = (...args) => run('git', ['-C', dir, ...args], { maxBuffer: 1 << 26 })
  if (!existsSync(path.join(dir, '.git'))) {
    await run('git', ['clone', '-q', '--depth', '1', '--branch', 'master', '--filter=blob:none', '--no-checkout', `https://github.com/PathOfBuildingCommunity/${repo}`, dir])
    await git('sparse-checkout', 'set', '--no-cone', ...WANTED)
    await git('checkout', '-q', 'master')
  } else {
    await git('fetch', '-q', '--depth', '1', 'origin', 'master')
    await git('sparse-checkout', 'set', '--no-cone', ...WANTED)
    await git('reset', '-q', '--hard', 'FETCH_HEAD')
  }
  const { stdout } = await git('log', '-1', '--format=%h %cI')
  const [commit, date] = stdout.trim().split(' ')
  const version = readFileSync(path.join(dir, 'manifest.xml'), 'utf8').match(/<Version number="([^"]+)"/)?.[1] ?? commit
  return [game, { version, commit, date }]
}

/** Windows only: a small program around the LuaJIT library that ships with Path of Building. The other game may be using it: leave it alone when it is up to date. */
const host = path.join(engine, 'luahost.exe'), source = path.join(root, 'engine-src', 'luahost.cs')
const buildHost = async () => existsSync(host) && statSync(host).mtimeMs >= statSync(source).mtimeMs || run(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
  ['/nologo', '/platform:x64', '/optimize', `/out:${host}`, source])

const LUAJIT = path.join(engine, 'luajit', 'src', 'luajit')
let lua
/** Linux: the same LuaJIT, built from source. Packaged ones are too old for the syntax Path of Building uses. */
async function buildLuajit() {
  const dir = path.join(engine, 'luajit')
  const git = async (...args) => (await run('git', ['-C', dir, ...args])).stdout.trim()
  if (existsSync(path.join(dir, '.git'))) await git('fetch', '-q')
  else await run('git', ['clone', '-q', '--filter=blob:none', '--no-checkout', 'https://github.com/LuaJIT/LuaJIT', dir])
  // each project names the version it is tested with: take the newer of the two
  const wanted = await Promise.all([...new Set([...Object.keys(installed), ...games])].map(async g =>
    (await run('git', ['-C', path.join(engine, g), 'show', 'HEAD:Dockerfile']).then(r => r.stdout, () => read(`${RAW(g)}/Dockerfile`))).match(/LuaJIT && git checkout ([0-9a-f]{40})/)?.[1] ?? 'origin/v2.1'))
  const commit = await git('rev-list', '--no-walk', '-n', '1', ...wanted)
  if (existsSync(path.join(dir, 'src', 'luajit')) && await git('rev-parse', 'HEAD') === commit) return
  await git('checkout', '-q', '-f', commit)
  await git('clean', '-xfdq')
  await run('make', ['-C', dir, `-j${availableParallelism()}`], { maxBuffer: 1 << 26 })
}

if (!windows) for (const tool of ['make', 'cc']) await run(tool, ['--version']).catch(() => {
  console.error(`Serve ${tool} installato (su Ubuntu e Debian: apt install build-essential).`)
  process.exit(1)
})
const machine = windows && buildHost()
try {
  const [done] = await Promise.all([Promise.all(games.map(install)), machine])
  if (!windows) await buildLuajit()
  const versions = { ...installed, ...Object.fromEntries(done) }
  // in one go: the hub reads it at any moment
  writeFileSync(`${list}.new`, JSON.stringify(versions, null, 2) + '\n')
  renameSync(`${list}.new`, list)
  console.log(versions)
  process.exit(0)
} catch (e) {
  console.error(explain(e))
  halt()
}
