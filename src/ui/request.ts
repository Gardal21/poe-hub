import { ref, watch } from 'vue'
import type { Game } from '../../shared/types.ts'
/** An item to craft, handed to the crafting page: from the build with the modifiers it asks for, or as the text of one to make again. */
export const craftRequest = ref<{ game: Game; type: string; base: string; ilvl: number; wants: { key: string; tier: number }[]; slot: string } | { game: Game; text: string } | null>(null)
/** Counts the requests: each one opens the crafting page anew instead of the one left there. */
export const craftTimes = ref(0)
watch(craftRequest, r => { if (r) craftTimes.value++ }, { flush: 'sync' })
