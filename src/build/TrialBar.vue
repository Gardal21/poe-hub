<script setup lang="ts">
import { computed } from 'vue'
import { change, tone } from '../lib.ts'
import Roll from '../ui/Roll.vue'
import { useBuild } from './store.ts'

defineProps<{ here: boolean }>()
const b = useBuild(), t = b.trial
const total = computed(() => t.result.data.value?.total ?? null)
</script>

<template>
  <Transition name="lift">
    <aside v-if="t.size.value" class="trialbar" aria-label="Prova in corso">
      <p><b>In prova</b> <span class="muted small">{{ t.size.value }} {{ t.size.value === 1 ? 'cambio' : 'cambi' }}</span></p>
      <p v-if="t.result.error.value" class="down small">{{ t.result.error.value }}</p>
      <dl v-else :class="{ stale: t.result.loading.value }" aria-live="polite">
        <div v-for="[k, v] in ([['Danno', total?.dps ?? 0], ['Sopravvivenza', total?.ehp ?? 0]] as [string, number][])" :key="k"><dt class="muted small">{{ k }}</dt><dd :class="tone(v)"><Roll :value="v" :show="change" /></dd></div>
      </dl>
      <div class="row"><a v-if="!here" class="button primary" :href="`#${b.game}/build/prova`">Apri</a><button class="quiet" @click="t.clear()">Svuota</button></div>
    </aside>
  </Transition>
</template>

<style scoped>
.trialbar { position: fixed; z-index: 35; left: calc(50% + 42px); bottom: 18px; translate: -50% 0; display: flex; align-items: center; gap: .5rem 1.6rem; max-width: calc(100vw - 1.4rem); padding: .55rem .7rem .55rem 1.1rem; background: color-mix(in srgb, var(--raised) 88%, transparent); backdrop-filter: blur(14px); border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--line-strong)); border-radius: 14px; box-shadow: 0 16px 44px rgb(0 0 0 / .55); }
.trialbar > p { white-space: nowrap; } dl { display: flex; gap: 1.4rem; transition: opacity .15s; } dl.stale { opacity: .5; } dt { line-height: 1.1; } dd { margin: 0; font: 600 1.15rem/1.25 var(--display); } .row { flex-wrap: nowrap; gap: .2rem; }
.lift-enter-active, .lift-leave-active { transition: transform .28s cubic-bezier(.2, .9, .3, 1.15), opacity .2s; } .lift-enter-from, .lift-leave-to { transform: translateY(130%); opacity: 0; }
@media (max-width: 760px) { .trialbar { left: 50%; bottom: calc(66px + env(safe-area-inset-bottom)); width: calc(100vw - 1.2rem); justify-content: space-between; gap: .4rem; padding: .45rem .5rem .45rem .8rem; } .trialbar > p > span { display: block; } dl { gap: .9rem; } dt { font-size: .74rem; } dd { font-size: 1.05rem; } }
</style>
