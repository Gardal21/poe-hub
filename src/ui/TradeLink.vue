<script lang="ts">
import { ref, watch } from 'vue'
import type { BuildItem, Game, TradeMod } from '../../shared/types.ts'
import { api } from '../lib.ts'
import { CLOSE, MISSING } from '../trade.ts'
// one taste for the whole hub: how close to the values proposed, how many modifiers may be missing, how good the rolls of a unique (as proposed when empty), how much to spend
const close = ref(Number(localStorage.getItem('trade:close')) || CLOSE * 100), missing = ref(Number(localStorage.getItem('trade:missing') ?? MISSING)), rolls = ref(localStorage.getItem('trade:unique') ?? ''), most = ref(localStorage.getItem('trade:most') ?? '')
watch(close, v => localStorage.setItem('trade:close', String(v)))
watch(missing, v => localStorage.setItem('trade:missing', String(v)))
watch(rolls, v => localStorage.setItem('trade:unique', v))
watch(most, v => localStorage.setItem('trade:most', v))

/** The modifiers of an item in the words of the trade site, asked once each. */
const asked = new Map<string, Promise<TradeMod[]>>()
function modsOf(game: Game, item: BuildItem) {
  const { rarity, lines, trade, gear } = item, key = JSON.stringify([game, rarity, gear, trade ?? lines])
  if (!asked.has(key)) asked.set(key, api<{ mods: TradeMod[] }>('/trade/mods', { game, item: { rarity, lines, trade, gear } }, { quiet: true }).then(r => r.mods, () => { asked.delete(key); return [] }))
  return asked.get(key)!
}
</script>
<script setup lang="ts">
import { computed } from 'vue'
import { askedOf, gemTradeUrl, uniqueTradeUrl, wantedOf, wishUrl, type Wish } from '../trade.ts'

/** Straight to GGG's trade page with the search written: a unique with its rolls, a gem by name, or a rare with the modifiers proposed, ranked by what it does for the build. */
const props = defineProps<{ game: Game; league: string; item?: BuildItem; gem?: { name: string; support: boolean }; wish?: Wish | null; small?: boolean; primary?: boolean }>()
const unique = computed(() => (props.item && ['UNIQUE', 'RELIC'].includes(props.item.rarity) ? props.item : null))
const mods = ref<TradeMod[]>([])
watch(() => props.item, async item => {
  const found = item ? await modsOf(props.game, item) : []
  if (props.item === item) mods.value = found
}, { immediate: true })
const max = computed(() => Number(most.value.replace(',', '.')) || undefined)
const roll = computed(() => (rolls.value === '' ? null : Number(rolls.value) / 100))
const url = computed(() => (unique.value ? uniqueTradeUrl(props.game, props.league, unique.value, mods.value, roll.value, max.value, close.value / 100) : props.gem ? gemTradeUrl(props.game, props.league, props.gem.name, props.gem.support) : props.wish ? wishUrl(props.game, props.league, props.wish, close.value / 100, missing.value, max.value, mods.value) : null))
const search = computed(() => askedOf(mods.value, roll.value, close.value / 100))
const on = computed(() => search.value.list.filter(x => x.on && !x.any)), any = computed(() => search.value.list.filter(x => x.any)), off = computed(() => search.value.list.filter(x => !x.on).length)
const wanted = computed(() => wantedOf(mods.value, close.value / 100, missing.value))
const price = computed(() => (max.value ? `, max ${most.value} div` : ''))
</script>

<template>
  <span v-if="url" class="trade" :class="{ small }">
    <a class="button" :class="{ primary }" :href="url" target="_blank" rel="noopener noreferrer" title="Si apre sul sito di GGG, con la ricerca già scritta">{{ small ? 'Trade' : 'Cerca sul trade' }}<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M6 3h7v7M13 3 4 12" fill="none" stroke="currentColor" stroke-width="1.7" /></svg></a>
    <details v-if="unique && search.list.length && !small" class="menu"><summary class="button" aria-label="Quanto alti i roll da cercare" title="Quanto alti i roll da cercare, e a che prezzo">{{ rolls === '' ? `valori ≥ ${close}%` : rolls === '0' ? 'ogni roll' : `roll ≥ ${rolls}%` }}{{ price }}</summary><div class="pop">
      <label>Valori da cercare<select v-model="rolls"><option value="">Quelli suggeriti</option><option value="0">Qualsiasi roll</option><option v-for="r in ['25', '50', '75', '90']" :key="r" :value="r">Roll almeno al {{ r }}% del possibile</option></select></label>
      <label v-if="rolls === ''">Almeno al {{ close }}% di quelli suggeriti<input v-model.number="close" type="range" min="50" max="100" step="5" /></label>
      <label>Prezzo massimo, in divine <input v-model="most" inputmode="decimal" placeholder="nessun limite" /></label>
      <div v-if="on.length" class="small"><b>Nella ricerca</b><ul class="asked"><li v-for="x in on" :key="x.mod.ids[0]">{{ x.mod.text }} <b v-if="x.min !== undefined">≥&nbsp;{{ x.min }}</b></li></ul></div>
      <div v-if="any.length" class="small"><b>Almeno {{ search.least }} di questi {{ any.length }}</b><ul class="asked"><li v-for="x in any" :key="x.mod.ids[0]">{{ x.mod.text }} <b v-if="x.min !== undefined">≥&nbsp;{{ x.min }}</b></li></ul></div>
      <p v-if="off" class="muted small">{{ off === 1 ? 'C\'è anche un altro mod, spento: è uguale' : `Ci sono anche gli altri ${off} mod, spenti: sono uguali` }} su ogni copia, o averne di più non è meglio. Sul sito li accendi con la spunta.</p>
    </div></details>
    <details v-else-if="wish && !unique && !small" class="menu"><summary class="button" aria-label="Quanto cercare vicino a quello suggerito" title="Quanto cercare vicino a quello suggerito, e a che prezzo">valori ≥ {{ close }}%{{ price }}</summary><div class="pop">
      <label>Valori almeno al {{ close }}% di quelli suggeriti<input v-model.number="close" type="range" min="50" max="100" step="5" /></label>
      <label v-if="wanted.list.length > 1">Quanti mod possono mancare<select v-model.number="missing"><option :value="0">Nessuno: li voglio tutti</option><option :value="1">1</option><option :value="2">2</option><option :value="3">3</option></select></label>
      <label>Prezzo massimo, in divine <input v-model="most" inputmode="decimal" placeholder="nessun limite" /></label>
      <div v-if="wanted.list.length" class="small"><b>{{ wanted.least < wanted.list.length ? `Almeno ${wanted.least} di questi ${wanted.list.length}` : 'Nella ricerca' }}</b><ul class="asked"><li v-for="x in wanted.list" :key="x.mod.ids[0]">{{ x.mod.text }} <b v-if="x.min !== undefined">≥&nbsp;{{ x.min }}</b></li></ul></div>
      <p class="muted small">Sul sito i risultati sono in ordine: prima gli item che fanno di più per la tua build, contando anche gli altri mod. I numeri piccoli in «Weighted Sum» sono i pesi di quest'ordine, non i valori cercati: quelli sono in «Count».</p>
    </div></details>
  </span>
</template>

<style scoped>
.trade { display: inline-flex; gap: 2px; } .trade a { display: inline-flex; align-items: center; gap: .4rem; } .trade a:not(:last-child) { border-radius: 7px 3px 3px 7px; } .trade .menu summary { border-radius: 3px 7px 7px 3px; }
.small a { padding: .18rem .6rem; font-size: .85rem; } .pop { width: 17rem; } .asked { margin: .2rem 0 0; padding-left: 1rem; display: grid; gap: .15rem; }
</style>
