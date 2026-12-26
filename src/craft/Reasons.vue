<script setup lang="ts">
import type { CraftReason } from '../../shared/types.ts'

/** Why a step is done that way: what it blocks, what it aims at, what is left to luck. */
defineProps<{ list: CraftReason[] }>()
const KIND = { block: 'Blocco', aim: 'Mira', order: 'Ordine', risk: 'Caso', sure: 'Sicuro' }
</script>

<template>
  <ul v-if="list.length" class="list why"><li v-for="(w, i) in list" :key="i"><span class="kind" :class="w.kind">{{ KIND[w.kind] }}</span><span>{{ w.text }}</span></li></ul>
</template>

<style scoped>
.why { display: grid; gap: .35rem; } .why li { display: grid; grid-template-columns: 4.1rem minmax(0, 1fr); gap: .6rem; align-items: baseline; font-size: .92rem; }
.kind { justify-self: start; padding: .05rem .45rem; border-radius: 5px; font-size: .76rem; font-weight: 600; background: var(--raised); color: var(--muted); } .kind.block, .kind.aim, .kind.order { background: color-mix(in srgb, var(--accent) 20%, transparent); color: var(--accent); } .kind.sure { background: color-mix(in srgb, var(--up) 18%, transparent); color: var(--up); } .kind.risk { background: color-mix(in srgb, var(--warn) 16%, transparent); color: var(--warn); }
@media (max-width: 560px) { .why li { grid-template-columns: 3.7rem minmax(0, 1fr); } }
</style>
