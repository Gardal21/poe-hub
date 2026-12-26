import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Game } from '../shared/types.ts'
import { ROOT } from './config.ts'
import { db } from './db.ts'
import { engineInfo } from './engine.ts'
import { BadRequest } from './errors.ts'

// What the engine has already worked out, kept on disk: the same question about the same build is answered at once, also after a restart.
const KEEP = 600
const script = createHash('sha1').update(fs.readFileSync(path.join(ROOT, 'engine-src', 'engine.lua'))).digest('hex')
const keyOf = (g: Game, parts: string[]) => createHash('sha1').update(JSON.stringify([g, engineInfo(g)?.commit, script, ...parts])).digest('hex')

export function answered(g: Game, parts: string[]): unknown {
  const key = keyOf(g, parts), row = db.prepare('SELECT value FROM answers WHERE key = ?').get(key) as { value: string } | undefined
  if (!row) return null
  db.prepare('UPDATE answers SET used = ? WHERE key = ?').run(Date.now(), key)
  return JSON.parse(row.value)
}

let written = 0
export function remember<T>(g: Game, parts: string[], value: T): T {
  db.prepare('INSERT OR REPLACE INTO answers (key, used, value) VALUES (?, ?, ?)').run(keyOf(g, parts), Date.now(), JSON.stringify(value))
  if (++written % 50 === 0) db.prepare('DELETE FROM answers WHERE key NOT IN (SELECT key FROM answers ORDER BY used DESC LIMIT ?)').run(KEEP)
  return value
}
interface Going { answer: Promise<unknown>; waiting: number; stop: AbortController }
const going = new Map<string, Going>()
/** What is known already, or worked out now: once, also when two pages ask for it together. It is given up when nobody waits for it any more. */
export async function answer<T>(g: Game, parts: string[], signal: AbortSignal | undefined, make: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const known = answered(g, parts)
  if (known) return known as T
  const key = keyOf(g, parts)
  let now = going.get(key)
  if (!now) {
    const stop = new AbortController(), done = () => { if (going.get(key) === now) going.delete(key) }
    now = { stop, waiting: 0, answer: make(stop.signal).then(v => remember(g, parts, v)) }
    now.answer.then(done, done)
    going.set(key, now)
  }
  const mine = now
  mine.waiting++
  if (!signal) return mine.answer as Promise<T>
  return new Promise<T>((resolve, reject) => {
    const leave = () => { if (!--mine.waiting) { if (going.get(key) === mine) going.delete(key); mine.stop.abort() } reject(new BadRequest('richiesta superata')) }
    if (signal.aborted) return leave()
    signal.addEventListener('abort', leave, { once: true })
    ;(mine.answer as Promise<T>).then(resolve, reject).finally(() => signal.removeEventListener('abort', leave))
  })
}
export const forget = () => { db.exec('DELETE FROM answers') }
