import { ref } from 'vue'
import type { Game } from '../shared/types.ts'

// The items whose price somebody wants to keep an eye on, for each game.
const KEY = (g: Game) => `stars:${g}`
const read = (g: Game) => { try { return new Set<string>(JSON.parse(localStorage.getItem(KEY(g)) ?? '[]')) } catch { return new Set<string>() } }
const kept = ref({ poe1: read('poe1'), poe2: read('poe2') })
export const stars = (g: Game): Set<string> => kept.value[g]
export function star(g: Game, id: string) {
  const s = new Set(kept.value[g])
  if (!s.delete(id)) s.add(id)
  kept.value = { ...kept.value, [g]: s }
  localStorage.setItem(KEY(g), JSON.stringify([...s]))
}
