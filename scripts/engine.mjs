// Installs or updates the Path of Building engines used by the Build page, unmodified, into engine/.
// usage: npm run engine
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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

const csc = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
const [versions] = await Promise.all([
  Promise.all(Object.entries(REPOS).map(install)).then(Object.fromEntries),
  run(csc, ['/nologo', '/platform:x64', '/optimize', `/out:${path.join(engine, 'luahost.exe')}`, path.join(root, 'engine-src', 'luahost.cs')]),
])
writeFileSync(path.join(engine, 'versions.json'), JSON.stringify(versions, null, 2) + '\n')
console.log(versions)
