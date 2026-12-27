<script setup lang="ts">
import { computed } from 'vue'
import type { BuildItem, Game, LineValue } from '../../shared/types.ts'
import { isGoal, itemName, lineReason, requires } from '../why.ts'
import Art from './Art.vue'

/** An item as the game shows it; with `values` every line also says what it is there for. */
const props = defineProps<{ game: Game; item: BuildItem; values?: LineValue[]; label?: string; small?: boolean }>()
const rows = computed(() => props.values ? props.values.map(v => ({ text: v.text, why: lineReason(v) })) : props.item.lines.map(text => ({ text: text.replace(/ \(Not supported in PoB yet\)$/, ''), why: null })))
</script>

<template>
  <article class="item" :class="[`b-${item.rarity}`, { small }]">
    <header>
      <Art :game="game" :name="item.name" :base="item.base" :rarity="item.rarity" :size="small ? 40 : 56" />
      <div><p v-if="label" class="muted small">{{ label }}</p><p class="name" :class="`r-${item.rarity}`">{{ itemName(item) }}</p><p class="muted small">{{ isGoal(item) ? 'Raro da cercare o craftare' : item.base === item.name ? '' : item.base }}</p><p v-if="item.asks" class="muted small">Richiede {{ requires(item) }}</p></div>
    </header>
    <div v-if="item.always?.length" class="small always"><b>Con l'armatura che indossi, sempre attivo:</b> <span v-for="l in item.always" :key="l" class="block">{{ l }}</span></div>
    <p v-if="item.price" class="small price"><b>Da sapere:</b> {{ item.price }}.</p>
    <ul class="list"><li v-for="(r, i) in rows" :key="i"><span class="mod">{{ r.text.replace(/ \(Not supported in PoB yet\)$/, '') }}</span><span v-if="r.why" class="why" :class="r.why.tone">{{ r.why.text }}</span></li></ul>
    <slot />
  </article>
</template>

<style scoped>
.item { --edge: var(--normal); min-width: 0; background: var(--sunk); border: 1px solid color-mix(in srgb, var(--edge) 38%, var(--line)); border-radius: 9px; overflow: hidden; }
header { display: flex; align-items: center; gap: .7rem; padding: .55rem .8rem; background: linear-gradient(90deg, color-mix(in srgb, var(--edge) 16%, transparent), transparent 85%); border-bottom: 1px solid color-mix(in srgb, var(--edge) 26%, var(--line)); }
header > div { min-width: 0; } .name { font-size: 1.15rem; overflow-wrap: anywhere; }
ul { padding: .35rem .8rem .55rem; } li { display: grid; gap: 0 1rem; padding: .28rem 0; } li + li { border-top: 1px solid var(--line); }
.mod { color: #a9b4f5; font-size: .92rem; } .why { font-size: .82rem; color: var(--muted); }
.why.up { color: var(--up); } .why.down { color: var(--down); } .why.need { color: var(--warn); } .why.unknown { font-style: italic; }
.always { padding: .5rem .8rem; color: var(--up); border-bottom: 1px solid var(--line); } .price { padding: .5rem .8rem; color: var(--warn); border-bottom: 1px solid var(--line); }
.small .name { font-size: 1.02rem; } .small .mod { font-size: .86rem; }
</style>
