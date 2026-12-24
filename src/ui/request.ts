import { ref, watch } from 'vue'
import type { Game } from '../../shared/types.ts'
/** An item to craft, handed from the build to the crafting page. */
export const craftRequest = ref<{ game: Game; type: string; base: string; ilvl: number; wants: { key: string; tier: number }[]; slot: string } | null>(null)
/** Counts the requests: each one opens the crafting page anew instead of the one left there. */
export const craftTimes = ref(0)
watch(craftRequest, r => { if (r) craftTimes.value++ }, { flush: 'sync' })
