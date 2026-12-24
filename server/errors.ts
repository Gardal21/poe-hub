import type { Game } from '../shared/types.ts'
import { GAMES } from './config.ts'

/** Something the user can put right: the page shows its message. */
export class BadRequest extends Error {}
export const asGame = (v: unknown): Game => {
  if (!GAMES.includes(v as Game)) throw new BadRequest('gioco non valido')
  return v as Game
}
