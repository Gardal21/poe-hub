<script setup lang="ts">
import { computed, ref } from 'vue'
import type { GearItem } from '../../shared/types.ts'
import { itemName, slotName } from '../why.ts'

/** Chooses an item among those of the build, or reads one copied from the game. `any`: a corrupted one is fine too. */
const props = defineProps<{ label: string; none: string; gear: GearItem[] | null; picked: string; error: string; any?: boolean }>()
const emit = defineEmits<{ pick: [key: string]; paste: [text: string] }>()
const text = ref('')
const groups = computed(() => [...Map.groupBy((props.gear ?? []).map((g, i) => ({ g, key: `${i}|${g.slot}` })), x => (x.g.kept ? 'Da valutare' : 'Addosso'))])
</script>

<template>
  <label>{{ label }}
    <select :value="picked" @change="emit('pick', ($event.target as HTMLSelectElement).value)">
      <option value="">{{ gear ? (gear.length ? none : 'Nella build non ci sono item da craftare') : 'Leggo gli item della build…' }}</option>
      <optgroup v-for="[name, list] in groups" :key="name" :label="name"><option v-for="x in list" :key="x.key" :value="x.key" :disabled="x.g.corrupted && !any">{{ slotName(x.g.slot, x.g.item) }}: {{ itemName(x.g.item) }}{{ itemName(x.g.item) === x.g.item.base ? '' : `, ${x.g.item.base}` }}{{ x.g.corrupted ? ' (corrotto)' : '' }}</option></optgroup>
    </select>
  </label>
  <details class="small"><summary>Oppure incollalo dal gioco</summary><div class="stack paste"><textarea v-model="text" rows="3" placeholder="Item Class: …" aria-label="Testo dell'item" /><div class="row"><button :disabled="!text.trim()" @click="emit('paste', text)">Leggi l'item</button><span class="muted">Copialo con Ctrl+Alt+C.</span></div></div></details>
  <p v-if="error" class="notice" role="alert">{{ error }}</p>
</template>

<style scoped>
.paste { gap: .6rem; } textarea { width: 100%; } summary { cursor: pointer; color: var(--muted); }
</style>
