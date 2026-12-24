import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Game } from '../shared/types.ts'
import { ROOT } from './config.ts'
import { db } from './db.ts'
import { engineInfo } from './engine.ts'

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
export const forget = () => { db.exec('DELETE FROM answers') }
