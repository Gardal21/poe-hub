<script setup lang="ts">
import { computed } from 'vue'
import type { CraftBase, Game } from '../../shared/types.ts'

/** The base to work on: type, name, item level and, in PoE 1, its influences. */
const props = defineProps<{ game: Game; bases: CraftBase[] }>()
const type = defineModel<string>('type', { required: true }), base = defineModel<string>('base', { required: true }), ilvl = defineModel<number>('ilvl', { required: true })
const influence = defineModel<string>('influence', { required: true }), second = defineModel<string>('second', { required: true }), later = defineModel<boolean>('later', { required: true })
const INFLUENCES = [['', 'Nessuna'], ['shaper', 'Shaper'], ['elder', 'Elder'], ['crusader', 'Crusader'], ['basilisk', 'Hunter'], ['eyrie', 'Redeemer'], ['adjudicator', 'Warlord']]
const types = computed(() => [...new Set(props.bases.map(b => b.type))]), choices = computed(() => props.bases.filter(b => b.type === type.value))
</script>

<template>
  <div class="stack tight">
    <div class="row">
      <label>Tipo <select v-model="type"><option v-for="t in types" :key="t">{{ t }}</option></select></label>
      <label class="grow">Base <select v-model="base"><option v-for="b in choices" :key="b.name" :value="b.name">{{ b.name }} (liv. {{ b.level }})</option></select></label>
      <label>Livello item <input v-model.number="ilvl" type="number" min="1" max="100" class="short" /></label>
      <label v-if="game === 'poe1'">Influenza <select v-model="influence"><option v-for="[v, t] in INFLUENCES" :key="v" :value="v">{{ t }}</option></select></label>
      <label v-if="game === 'poe1' && influence">Seconda <select v-model="second"><option v-for="[v, t] in INFLUENCES.filter(x => x[0] !== influence)" :key="v" :value="v">{{ t }}</option></select></label>
    </div>
    <label v-if="game === 'poe1' && influence" class="inline small"><input v-model="later" type="checkbox" /> {{ second ? 'La base non le ha ancora: uniscile con Awakener\'s Orb' : 'La base non ce l\'ha ancora: aggiungila mentre crafti' }}</label>
  </div>
</template>

<style scoped>
.short { width: 5.5rem; }
</style>
