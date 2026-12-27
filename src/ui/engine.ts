import type { EngineUpdate, Game } from '../../shared/types.ts'

/** MB that arrive the first time, more or less, and what they take on the disk. */
export const SIZE: Record<Game, { load: number; disk: number }> = { poe1: { load: 190, disk: 500 }, poe2: { load: 20, disk: 110 } }

/** Where the download of a game's engine is: null when nothing is going on. */
export function stage(u: EngineUpdate, g: Game, first: boolean): { text: string; part?: number } | null {
  const at = u.queue.indexOf(g)
  if (at < 0) return null
  if (at) return { text: 'In coda: parte appena finisce quello dell\'altro gioco.' }
  if (u.copying) return { text: 'Uso il Path of Building che hai già su questo computer: copio i file e li controllo.' }
  if (u.mb < .1) return { text: 'Mi collego a GitHub…' }
  if (!first) return { text: `Scaricati ${Math.round(u.mb)} MB…` }
  const all = SIZE[g].load
  return { text: `Scaricati ${Math.min(Math.round(u.mb), all)} MB di circa ${all}. Alla fine preparo i file.`, part: Math.min(1, u.mb / all) }
}
