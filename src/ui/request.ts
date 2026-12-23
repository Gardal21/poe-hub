import { ref } from 'vue'
import type { Game } from '../../shared/types.ts'
/** An item to craft, handed from the build to the crafting page. */
export const craftRequest = ref<{ game: Game; type: string; base: string; ilvl: number; wants: { key: string; tier: number }[]; slot: string } | null>(null)
