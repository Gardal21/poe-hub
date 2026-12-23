<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Game } from '../shared/types.ts'
import { tradeUrl, type Item } from './parsers/index.ts'

const props = defineProps<{ game: Game; league: string; item: Item; category?: string; share?: number }>()
const picked = ref(new Set<string>())
const share = ref(props.share ?? 90)
const anyBase = ref(true)
watch(() => props.item, i => {
  // start from the mods the item is worth searching for: skip implicits on rares
  picked.value = new Set(i.rarity === 'Unique' ? [] : i.tradeStats.filter(s => !s.id.startsWith('implicit')).map(s => s.id))
}, { immediate: true })
const toggle = (id: string) => { const s = new Set(picked.value); if (!s.delete(id)) s.add(id); picked.value = s }
const url = computed(() => tradeUrl(props.game, props.league, props.item, picked.value, share.value / 100, anyBase.value ? props.category : undefined))
</script>

<template>
  <template v-if="item.tradeStats.length">
    <label v-for="s in item.tradeStats" :key="s.id" class="inline"><input type="checkbox" :checked="picked.has(s.id)" @change="toggle(s.id)" /> {{ s.text }}</label>
    <label class="slider">Valori {{ share === 100 ? 'uguali o migliori' : `almeno al ${share}%` }}<input v-model.number="share" type="range" min="50" max="100" step="5" /></label>
    <label v-if="category" class="inline"><input v-model="anyBase" type="checkbox" /> Accetta qualsiasi base</label>
  </template>
  <div class="row"><a class="button primary" :href="url" target="_blank" rel="noopener noreferrer">Apri sul trade ufficiale</a></div>
  <p class="muted small">La ricerca parte sul sito di GGG, nel tuo browser. L'hub non interroga il trade.</p>
</template>

<style scoped>
.slider { max-width: 22rem; } .slider input { padding: 0; accent-color: var(--accent); }
</style>
