import fs from 'node:fs'
import path from 'node:path'
import { DATA, USER_AGENT } from './config.ts'

const RETRY = 10 * 60_000
const held = new Map<string, { version: string; value: unknown }>(), failed = new Map<string, number>()
/** A table from the web, kept in data/. An old copy is better than none when the site does not answer. */
export async function kept<T>(name: string, version: string, load: () => Promise<T>): Promise<T | null> {
  const h = held.get(name)
  if (h?.version === version) return h.value as T
  const file = path.join(DATA, `${name}.json`)
  const saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) as { version: string; value: T } : null
  if (saved?.version === version && saved.value) { held.set(name, saved); return saved.value }
  if (Date.now() - (failed.get(name) ?? 0) > RETRY) try {
    const value = await load()
    fs.writeFileSync(file, JSON.stringify({ version, value }))
    held.set(name, { version, value })
    return value
  } catch (e) { failed.set(name, Date.now()); console.warn(`${name}: ${(e as Error).message}`) }
  return saved?.value ?? null
}
export async function get(url: string, wait = 20_000) {
  const res = await fetch(url, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(wait) })
  if (!res.ok) throw new Error(`${url} risponde ${res.status}`)
  return res
}
export const REPOE = 'https://repoe-fork.github.io'
