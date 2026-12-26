import { ref, watch } from 'vue'
import type { Game } from '../../shared/types.ts'
/**
 * An item to craft, handed to the crafting page: from the build with the modifiers it asks for, or as the text of one to make again.
 * `improve`: the slot of a worn item to make better.
 */
export const craftRequest = ref<{ game: Game; type: string; base: string; ilvl: number; wants: { key: string; tier: number }[]; slot: string } | { game: Game; text: string; /** to make it better instead of making it again */ improve?: boolean } | { game: Game; improve: string } | null>(null)
/** Counts the requests: each one opens the crafting page anew instead of the one left there. */
export const craftTimes = ref(0)
watch(craftRequest, r => { if (r) craftTimes.value++ }, { flush: 'sync' })

/** Something pasted on a page that has no use for it, on its way to the one that has. */
export const handed = ref<{ game: Game; kind: 'item' | 'build'; text: string } | null>(null)
/** A code of Path of Building or a link to one. */
export const looksLikeBuild = (t: string) => /^\s*(?:https:\/\/pobb\.in\/\S+|[\w-]{400,}={0,2})\s*$/.test(t)
/** The item to look at when the market opens. */
export const priceOf = ref<{ game: Game; id: string } | null>(null)
