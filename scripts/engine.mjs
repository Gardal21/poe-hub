// Installs or updates the Path of Building engines used by the Build page, unmodified, into engine/.
// usage: npm run engine
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { promisify } from 'node:util'
import path from 'node:path'

const run = promisify(execFile)
const root = path.resolve(import.meta.dirname, '..')
const engine = path.join(root, 'engine')
mkdirSync(engine, { recursive: true })

const REPOS = { poe1: 'PathOfBuilding', poe2: 'PathOfBuilding-PoE2' }
// images, installers and passive trees older than 3.25 are never read by the calculations
const WANTED = ['/src/**', '/runtime/**', '/LICENSE*', '/manifest.xml', '!*.png', '!*.jpg', '!*.webp', '!*.zst', '!*.dds', '!*.exe',
  '!/src/Export/**', '!/src/TreeData/2_*/**', '!/src/TreeData/3_?/**', '!/src/TreeData/3_1?/**', '!/src/TreeData/3_20/**', '!/src/TreeData/3_21/**',
  '!/src/TreeData/3_22*/**', '!/src/TreeData/3_23*/**', '!/src/TreeData/3_24*/**',
  '/src/TreeData/*/Assets.lua'] // newer trees borrow this file from older ones

async function install([game, repo]) {
  const dir = path.join(engine, game)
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

/** Windows only: a small program around the LuaJIT library that ships with Path of Building. */
const buildHost = () => run(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
  ['/nologo', '/platform:x64', '/optimize', `/out:${path.join(engine, 'luahost.exe')}`, path.join(root, 'engine-src', 'luahost.cs')])

/** Linux: the same LuaJIT, built from source. Packaged ones are too old for the syntax Path of Building uses. */
async function buildLuajit() {
  const dir = path.join(engine, 'luajit')
  const git = async (...args) => (await run('git', ['-C', dir, ...args])).stdout.trim()
  if (existsSync(path.join(dir, '.git'))) await git('fetch', '-q')
  else await run('git', ['clone', '-q', '--filter=blob:none', '--no-checkout', 'https://github.com/LuaJIT/LuaJIT', dir])
  // each project names the version it is tested with: take the newer of the two
  const wanted = await Promise.all(Object.keys(REPOS).map(async g =>
    (await run('git', ['-C', path.join(engine, g), 'show', 'HEAD:Dockerfile'])).stdout.match(/LuaJIT && git checkout ([0-9a-f]{40})/)?.[1] ?? 'origin/v2.1'))
  const commit = await git('rev-list', '--no-walk', '-n', '1', ...wanted)
  if (existsSync(path.join(dir, 'src', 'luajit')) && await git('rev-parse', 'HEAD') === commit) return
  await git('checkout', '-q', '-f', commit)
  await git('clean', '-xfdq')
  await run('make', ['-C', dir, `-j${availableParallelism()}`], { maxBuffer: 1 << 26 })
}

const windows = process.platform === 'win32'
if (!windows) for (const tool of ['make', 'cc']) await run(tool, ['--version']).catch(() => {
  console.error(`Serve ${tool} installato (su Ubuntu e Debian: apt install build-essential).`)
  process.exit(1)
})
const [versions] = await Promise.all([Promise.all(Object.entries(REPOS).map(install)).then(Object.fromEntries), windows && buildHost()])
if (!windows) await buildLuajit()
writeFileSync(path.join(engine, 'versions.json'), JSON.stringify(versions, null, 2) + '\n')
console.log(versions)
