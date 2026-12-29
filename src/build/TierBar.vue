<script setup lang="ts">
import { computed } from 'vue'
import { num, when } from '../lib.ts'
import { TIERS, useBuild } from './store.ts'
const b = useBuild()
const job = computed(() => b.target.value?.job)
const n = computed(() => b.refs.value?.n ?? 0)
const crowd = computed(() => b.refs.value?.crowd ?? null), codes = computed(() => b.refs.value?.codes ?? 0)
const from = computed(() => [crowd.value && (crowd.value.n ? `${num(crowd.value.n)} personaggi di poe.ninja` : 'personaggi di poe.ninja'), codes.value && (codes.value === 1 ? 'una build di un altro giocatore' : `${codes.value} build di altri giocatori`)].filter(Boolean).join(' e '))
const others = () => document.querySelector('[data-panel=refs]')?.scrollIntoView({ behavior: 'smooth' })
const about = computed(() => TIERS.find(t => t.id === b.tier.value)!.about)
</script>

<template>
  <div class="stack tight">
    <div class="row spread">
      <div class="segmented" role="group" aria-label="Quanto vuoi spendere"><button v-for="t in TIERS" :key="t.id" :aria-pressed="b.tier.value === t.id" @click="b.tier.value = t.id">{{ t.t }}</button></div>
      <button v-if="!job?.running" :class="{ primary: !b.goal.value || b.goal.value.stale }" :disabled="b.busy.value" @click="b.search()">{{ b.goal.value ? 'Ricalcola il BiS' : 'Calcola il BiS' }}</button>
      <button v-else @click="b.search(true)">Ferma</button>
    </div>
    <div v-if="job?.running" role="status"><span class="meter"><i :style="{ width: `${job.progress * 100}%` }" /></span><p class="muted small">Provo migliaia di combinazioni sulla build, ai tre livelli di spesa: {{ Math.round(job.progress * 100) }}%. Ci vogliono {{ n ? 'da due a sei' : 'da uno a quattro' }} minuti e puoi continuare a usare l'hub.</p></div>
    <p v-else-if="job?.error" class="notice" role="alert">Ricerca interrotta: {{ job.error }}</p>
    <p v-if="b.goal.value?.stale && !job?.running" class="notice">Albero, gemme, scelte, build di confronto o il modo di calcolare dell'hub sono cambiati dopo questo calcolo ({{ when(b.goal.value.madeAt) }}). Ricalcola per avere il BiS giusto.</p>
    <p v-else-if="b.goal.value && b.goal.value.score < 0 && !job?.running" class="notice">Quello che indossi vale già più di questo livello di spesa. {{ b.tier.value === 'massimo' ? 'Puoi aggiungere altre build di confronto e ricalcolare.' : 'Guarda il livello successivo.' }}</p>
    <p v-else class="muted small">{{ about[0].toUpperCase() + about.slice(1) }}.{{ n ? ` Tiene conto di ${from}.` : '' }}</p>
    <p v-if="b.refs.value && !n && !job?.running" class="notice row spread"><span>Per ora il BiS viene dai soli calcoli. Se gli dici cosa indossa chi gioca la tua build, parte da lì.</span><button class="small" @click="others">Aggiungi chi la gioca</button></p>
  </div>
</template>
