<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Game, Market } from '../../shared/types.ts'
import { num, pct, tone } from '../lib.ts'
import { star, stars } from '../stars.ts'
import Art from '../ui/Art.vue'

/** What somebody keeps an eye on, or whatever they type the name of. */
const props = defineProps<{ game: Game; market: Market | null; unit: string }>()
const find = ref(''), FIRST = 6
const rows = computed(() => {
  const all = props.market?.rows ?? [], words = find.value.toLowerCase().split(/\s+/).filter(Boolean)
  return words.length ? all.filter(r => words.every(w => r.name.toLowerCase().includes(w))).sort((a, b) => b.flow - a.flow).slice(0, FIRST) : all.filter(r => stars(props.game).has(r.id))
})
</script>

<template>
  <div class="stack tight">
    <input v-model="find" type="search" aria-label="Cerca un prezzo" placeholder="Cerca un prezzo" />
    <ul v-if="rows.length" class="list"><li v-for="r in rows" :key="r.id">
      <button class="quiet star" :aria-pressed="stars(game).has(r.id)" :aria-label="stars(game).has(r.id) ? `Togli ${r.name} dai preferiti` : `Aggiungi ${r.name} ai preferiti`" @click="star(game, r.id)">{{ stars(game).has(r.id) ? '★' : '☆' }}</button>
      <Art :game="game" :name="r.name" :size="24" /><span class="small">{{ r.name }}</span>
      <span class="num small"><b>{{ num(r.priceDiv >= 1 ? r.priceDiv : r.price) }}</b> {{ r.priceDiv >= 1 ? 'div' : unit }} <span v-if="r.ch1Div !== null" :class="tone(r.ch1Div)">{{ pct(r.ch1Div) }}</span></span>
    </li></ul>
    <p v-else class="small muted">{{ find ? 'Il currency exchange non lo scambia.' : 'Cerca un item e segnalo con la stella: resta qui.' }}</p>
  </div>
</template>

<style scoped>
input { width: 100%; padding: .25rem .6rem; }
li { display: grid; grid-template-columns: auto auto minmax(0, 1fr) auto; gap: .4rem; align-items: center; padding: .2rem 0; border-top: 1px solid var(--line); } li:first-child { border: 0; }
.star { padding: 0 .2rem; } .star[aria-pressed='true'] { color: var(--unique); }
</style>
