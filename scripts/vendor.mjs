// Refreshes the item-text parsers and their data tables from the two upstream projects (both MIT).
// Vendored files are copied unmodified: never edit vendor/ by hand, adapt in src/parsers instead.
// Only text parsing is taken. No trade-API code is copied.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import fnv1a from '@sindresorhus/fnv1a'

const ROOT = path.resolve(import.meta.dirname, '..')
const SOURCES = {
  apt: { repo: 'https://github.com/SnosMe/awakened-poe-trade', src: ['parser', 'assets/data'] },
  ee2: {
    repo: 'https://github.com/Kvan7/Exiled-Exchange-2',
    src: ['parser', 'assets/data', 'assets/client-string-loader.ts', 'web/price-check/item-editor/augment.ts'],
  },
}

const hash = s => Number(fnv1a(s, { size: 32 }))

/** Sorted (hash, offset) pairs, the lookup format the parsers read. */
function writeIndex(file, rows) {
  rows.sort((a, b) => a[0] - b[0])
  fs.writeFileSync(file, Uint32Array.from(rows.flat()))
}

function* lines(file) {
  const text = fs.readFileSync(file, 'utf8')
  for (let start = 0; start < text.length;) {
    const end = text.indexOf('\n', start)
    yield [start, JSON.parse(text.slice(start, end))]
    start = end + 1
  }
}

function buildIndexes(dir) {
  const refs = [], matchers = []
  for (const [start, row] of lines(path.join(dir, 'stats.ndjson'))) {
    for (const stat of row.stats ?? [row]) {
      refs.push([hash(stat.ref), start])
      for (const m of stat.matchers) matchers.push([hash(m.advanced || m.string), start])
    }
  }
  writeIndex(path.join(dir, 'stats-ref.index.bin'), refs)
  writeIndex(path.join(dir, 'stats-matcher.index.bin'), matchers)

  const items = new Map()
  for (const [start, i] of lines(path.join(dir, 'items.ndjson'))) {
    const key = `${i.namespace}::${i.refName}`
    if (!items.has(key)) items.set(key, { name: hash(`${i.namespace}::${i.name}`), ref: hash(key), start })
  }
  writeIndex(path.join(dir, 'items-name.index.bin'), [...items.values()].map(i => [i.name, i.start]))
  writeIndex(path.join(dir, 'items-ref.index.bin'), [...items.values()].map(i => [i.ref, i.start]))
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'poe-hub-vendor-'))
const versions = {}
try {
  for (const [key, { repo, src }] of Object.entries(SOURCES)) {
    const clone = path.join(tmp, key)
    execFileSync('git', ['clone', '--depth', '1', '--quiet', repo, clone], { stdio: 'inherit' })
    const git = (...a) => execFileSync('git', ['-C', clone, ...a], { encoding: 'utf8' }).trim()
    versions[key] = { repo, commit: git('rev-parse', 'HEAD'), date: git('log', '-1', '--format=%cI') }

    const code = path.join(ROOT, 'vendor', key)
    const data = path.join(ROOT, 'public/vendor-data', key, 'data')
    fs.rmSync(code, { recursive: true, force: true })
    fs.rmSync(data, { recursive: true, force: true })
    for (const p of src) fs.cpSync(path.join(clone, 'renderer/src', p), path.join(code, p), { recursive: true })
    fs.copyFileSync(path.join(clone, 'LICENSE'), path.join(code, 'LICENSE'))

    const from = path.join(clone, 'renderer/public/data')
    fs.mkdirSync(path.join(data, 'en'), { recursive: true })
    for (const f of ['items.ndjson', 'stats.ndjson', 'client_strings.js']) fs.copyFileSync(path.join(from, 'en', f), path.join(data, 'en', f))
    fs.copyFileSync(path.join(from, 'item-drop.json'), path.join(data, 'item-drop.json'))
    fs.writeFileSync(path.join(data, 'patrons.json'), '[]') // loader expects the file; donor names are not ours to copy
    buildIndexes(path.join(data, 'en'))
    console.log(`${key}: ${versions[key].commit.slice(0, 8)} (${versions[key].date})`)
  }
  fs.writeFileSync(path.join(ROOT, 'vendor/versions.json'), JSON.stringify(versions, null, 2) + '\n')
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}
