import fs from 'node:fs'
import path from 'node:path'
import type { Game, ModWorth } from '../shared/types.ts'
import { ROOT } from './config.ts'

/** Modifiers that Path of Building and the trade site call by different numbers: physical damage on the weapon itself. */
const SAME: Record<number, number> = { 1805374733: 1509134228 }

const lists = new Map<Game, Set<string>>()
function known(g: Game) {
  let ids = lists.get(g)
  if (!ids) {
    const text = fs.readFileSync(path.join(ROOT, 'public', 'vendor-data', g === 'poe1' ? 'apt' : 'ee2', 'data', 'en', 'stats.ndjson'), 'utf8')
    lists.set(g, ids = new Set(text.match(/\b(?:explicit|implicit)\.stat_\d+/g)))
  }
  return ids
}

/** Leaves a number only on the modifiers the site can look for: one it does not know spoils the whole search. */
export function searchable(g: Game, mods: ModWorth[] = []) {
  for (const m of mods) {
    if (!m.hash) continue
    const hash = SAME[m.hash] ?? m.hash
    m.hash = known(g).has(`${/Exarch|Eater/.test(m.type) ? 'implicit' : 'explicit'}.stat_${hash}`) ? hash : undefined
  }
}
