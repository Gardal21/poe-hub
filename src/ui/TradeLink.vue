<script lang="ts">
import { ref, watch } from 'vue'
// one taste for the whole hub: how close to the ideal, how much to spend
const share = ref(Number(localStorage.getItem('trade:share')) || 50), most = ref(localStorage.getItem('trade:most') ?? '')
watch(share, v => localStorage.setItem('trade:share', String(v)))
watch(most, v => localStorage.setItem('trade:most', v))
</script>
<script setup lang="ts">
import { computed } from 'vue'
import type { Game } from '../../shared/types.ts'
import { gemTradeUrl, uniqueTradeUrl, wishUrl, type Wish } from '../trade.ts'

/** Straight to GGG's trade page: a unique by name, a gem by name, or a rare ranked by what it does for the build. */
const props = defineProps<{ game: Game; league: string; unique?: { name: string; base: string }; gem?: { name: string; support: boolean }; wish?: Wish | null; small?: boolean; primary?: boolean }>()
const max = computed(() => Number(most.value.replace(',', '.')) || undefined)
const url = computed(() => (props.unique ? uniqueTradeUrl(props.game, props.league, props.unique.name, props.unique.base) : props.gem ? gemTradeUrl(props.game, props.league, props.gem.name, props.gem.support) : props.wish ? wishUrl(props.game, props.league, props.wish, share.value / 100, max.value) : null))
</script>

<template>
  <span v-if="url" class="trade" :class="{ small }">
    <a class="button" :class="{ primary }" :href="url" target="_blank" rel="noopener noreferrer" title="Si apre sul sito di GGG, con la ricerca già scritta">{{ small ? 'Trade' : 'Cerca sul trade' }}<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M6 3h7v7M13 3 4 12" fill="none" stroke="currentColor" stroke-width="1.7" /></svg></a>
    <details v-if="wish && !unique && !small" class="menu"><summary class="button" aria-label="Quanto cercare vicino all'ideale" title="Quanto cercare vicino all'ideale, e a che prezzo">≥ {{ share }}%{{ max ? `, max ${most} div` : '' }}</summary><div class="pop">
      <label>Vicino all'ideale almeno al {{ share }}%<input v-model.number="share" type="range" min="20" max="90" step="5" /></label>
      <label>Prezzo massimo, in divine <input v-model="most" inputmode="decimal" placeholder="nessun limite" /></label>
      <p class="muted small">Sul sito i risultati sono in ordine: prima gli item che fanno di più per la tua build, mod per mod.</p>
    </div></details>
  </span>
</template>

<style scoped>
.trade { display: inline-flex; gap: 2px; } .trade a { display: inline-flex; align-items: center; gap: .4rem; } .trade a:not(:last-child) { border-radius: 7px 3px 3px 7px; } .trade .menu summary { border-radius: 3px 7px 7px 3px; }
.small a { padding: .18rem .6rem; font-size: .85rem; } .pop { width: 16rem; }
</style>
