// The Path of Building somebody has already installed: finds it and takes from it what the calculations need, checking every
// file against the fingerprints of its own list. That folder is only read; the hub works on its copy in engine/.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import type { Game } from '../shared/types.ts'

interface Part { name: string; part: string; sha1: string }
export interface Installed { dir: string; game: Game; version: string; files: Part[] }

const TEXT: Record<string, string> = { quot: '"', apos: '\'', lt: '<', gt: '>', amp: '&' }
/** Path of Building rewrites its list at every update, with the attributes in any order. */
const attributes = (tag: string) => Object.fromEntries([...tag.matchAll(/(\w+)="([^"]*)"/g)].map(m => [m[1], m[2].replace(/&(\w+);/g, (all, k) => TEXT[k] ?? all)]))

export function readList(xml: string): Omit<Installed, 'dir'> | null {
  const version = attributes(xml.match(/<Version\b[^>]*>/)?.[0] ?? '').number, urls = [...xml.matchAll(/<Source\b[^>]*>/g)].map(m => attributes(m[0]).url ?? '')
  if (!version || !urls.length) return null
  return { version, game: urls.some(u => u.includes('/PathOfBuilding-PoE2/')) ? 'poe2' : 'poe1', files: [...xml.matchAll(/<File\b[^>]*>/g)].map(m => attributes(m[0])).filter(f => f.name && f.sha1).map(f => ({ name: f.name.replaceAll('{space}', ' '), part: f.part, sha1: f.sha1 })) }
}

/** What Path of Building is in a folder, if any. */
export function lookInto(dir: string): Installed | null {
  try {
    const list = readList(readFileSync(path.join(dir, 'manifest.xml'), 'utf8'))
    return list && existsSync(path.join(dir, 'Launch.lua')) && existsSync(path.join(dir, 'lua51.dll')) ? { ...list, dir } : null
  } catch { return null }
}

/** A folder as somebody may paste it: with quotes around it, or the program inside it. */
export function asFolder(text: string) {
  const p = path.resolve(text.trim().replace(/^"(.*)"$/, '$1'))
  return /\.exe$/i.test(p) || statSync(p, { throwIfNoEntry: false })?.isFile() ? path.dirname(p) : p
}

/** Folders of the programs called Path of Building, out of what Windows knows about those installed. */
export const fromRegistry = (text: string) => text.split(/\r?\n(?=HKEY_)/).filter(k => /DisplayName\s+REG_SZ\s+Path ?of ?Building/i.test(k)).flatMap(k => {
  const value = (name: string) => k.match(new RegExp(`^\\s+${name}\\s+REG_(?:EXPAND_)?SZ\\s+(.+?)\\s*$`, 'mi'))?.[1].replace(/^"([^"]*)".*$/, '$1')
  return [value('InstallLocation'), ...['UninstallString', 'DisplayIcon'].map(n => value(n)?.match(/^(.*)\\[^\\]*$/)?.[1])].filter(x => x !== undefined)
})

const registry = (key: string) => new Promise<string>(done => execFile('reg', ['query', `${key}\\Microsoft\\Windows\\CurrentVersion\\Uninstall`, '/s'], { maxBuffer: 1 << 26, timeout: 15_000, windowsHide: true }, (_, out) => done(String(out ?? ''))))

/** Where it may be: the folder its installer proposes, those people unpack it in, and what Windows says. */
async function places(env: NodeJS.ProcessEnv, windows: boolean) {
  const home = env.USERPROFILE ?? env.HOME, roots = [env.APPDATA, env.LOCALAPPDATA, env.ProgramData, env.ProgramFiles, env['ProgramFiles(x86)'], ...(home ? ['Downloads', 'Desktop', 'Documents'].map(d => path.join(home, d)) : [])]
  const near = await Promise.all(roots.filter(r => r !== undefined).map(async r => (await readdir(r).catch(() => [])).filter(d => /path ?of ?building/i.test(d)).map(d => path.join(r, d))))
  return [...near.flat(), ...(windows ? (await Promise.all(['HKCU\\Software', 'HKLM\\Software', 'HKLM\\Software\\WOW6432Node'].map(registry))).flatMap(fromRegistry) : [])]
}

const newer = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true })
/** The latest Path of Building of a game on this computer. */
export async function findInstalled(g: Game, more: (string | undefined)[] = [], env = process.env, windows = process.platform === 'win32'): Promise<Installed | null> {
  const dirs = new Set([...more.filter(d => d !== undefined), ...await places(env, windows)].map(d => path.resolve(d)))
  return [...dirs].map(lookInto).filter(x => x?.game === g).sort((a, b) => newer(b!.version, a!.version))[0] ?? null
}

// images, programs and old passive trees are never read by the calculations
const SKIP = /\.(png|jpe?g|webp|zst|dds|exe)$|^TreeData\/(2_[^/]*|3_[^/]|3_1[^/]|3_2[01]|3_2[2-4][^/]*)\/(?!Assets\.lua$)/i
const PLACE: Record<string, string> = { program: 'src', tree: 'src', runtime: 'runtime' }
const sha1 = (b: Buffer | string) => createHash('sha1').update(b).digest('hex')
/** The list was made on Windows: a text may have come down with the other line ends. */
const same = (b: Buffer, want: string) => sha1(b) === want || sha1(Buffer.from(b.toString('latin1').replace(/\r?\n/g, '\r\n'), 'latin1')) === want

/** Copies what is needed, laid out as in the repository. Stops at the first file that is missing or is not the original. */
export async function copyInstalled(from: Installed, to: string) {
  const wanted = from.files.filter(f => (PLACE[f.part] || f.name === 'LICENSE.md') && !SKIP.test(f.name))
  if (wanted.length < 100) throw new Error('l\'elenco dei file è incompleto')
  const next = wanted.values()
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (const f of next) {
      const file = path.join(from.dir, f.name), out = path.join(to, PLACE[f.part] ?? '', f.name)
      if (!out.startsWith(to + path.sep)) throw new Error(`${f.name} è fuori dalla cartella`)
      const b = await readFile(file).catch(() => { throw new Error(`manca ${f.name}`) })
      if (!same(b, f.sha1)) throw new Error(`${f.name} non è quello originale`)
      await mkdir(path.dirname(out), { recursive: true })
      await copyFile(file, out)
    }
  }))
  await copyFile(path.join(from.dir, 'manifest.xml'), path.join(to, 'manifest.xml'))
}

/** When a version came out, as its list of changes says. */
export const released = (changelog: string) => { const m = changelog.match(/^VERSION\[[^\]]*\]\[(\d{4})\/(\d\d)\/(\d\d)\]/m); return m ? `${m[1]}-${m[2]}-${m[3]}T00:00:00Z` : null }
