<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Change } from '../../shared/types.ts'
import { change, tone } from '../lib.ts'
import { effects, verdict } from '../why.ts'
import Roll from './Roll.vue'

/** What a change does to the whole build: the two headline numbers, one sentence, then what improves and what gets worse. */
const props = defineProps<{ c: Change; quiet?: boolean; limit?: number }>()
const all = ref(false)
const list = computed(() => effects(props.c.diff))
const max = computed(() => props.limit ?? 5)
const side = (good: boolean) => { const l = list.value.filter(e => e.good === good); return all.value ? l : l.filter(e => e.size > .03).slice(0, max.value) }
const more = computed(() => list.value.length - side(true).length - side(false).length)
const bar = (n: number) => Math.min(100, Math.abs(n) * 2)
</script>

<template>
  <div class="impact">
    <div class="heads">
      <div v-for="[t, v] in ([['Danno', c.dps], ['Sopravvivenza', c.ehp]] as [string, number][])" :key="t">
        <span class="muted small">{{ t }}</span><b :class="tone(v)"><Roll :value="v" :show="change" /></b>
        <span class="track" aria-hidden="true"><i :class="v < 0 ? 'neg' : 'pos'" :style="{ width: `${bar(v) / 2}%` }" /></span>
      </div>
    </div>
    <p v-if="!quiet" class="why">{{ verdict(c) }}</p>
    <div v-if="list.length" class="sides">
      <div v-for="good in [true, false]" :key="String(good)">
        <h4>{{ good ? 'Migliora' : 'Peggiora' }}</h4>
        <ul v-if="side(good).length" class="list"><li v-for="e in side(good)" :key="e.k"><span :class="good ? 'up' : 'down'" aria-hidden="true">{{ good ? '▲' : '▼' }}</span><span>{{ e.label }}</span><span class="num muted">{{ e.a }} → <b>{{ e.b }}</b></span></li></ul>
        <p v-else class="muted small">{{ good ? 'Niente altro.' : 'Niente.' }}</p>
      </div>
    </div>
    <button v-if="more > 0 || all" class="quiet small" @click="all = !all">{{ all ? 'Mostra meno' : more === 1 ? 'Un altro valore che si muove' : `Altri ${more} valori che si muovono` }}</button>
  </div>
</template>

<style scoped>
.impact { display: grid; gap: .7rem; min-width: 0; container-type: inline-size; }
.heads { display: grid; grid-template-columns: 1fr 1fr; gap: .8rem; }
.heads > div { display: grid; grid-template-columns: 1fr auto; align-items: baseline; gap: .1rem .5rem; }
.heads b { font: 600 1.15rem/1.2 var(--display); font-variant-numeric: tabular-nums; }
.track { grid-column: 1 / -1; position: relative; height: 5px; border-radius: 3px; background: linear-gradient(90deg, var(--line) calc(50% - 1px), var(--line-strong) calc(50% - 1px) calc(50% + 1px), var(--line) calc(50% + 1px)); }
.track i { transition: width .35s cubic-bezier(.2, .8, .3, 1); position: absolute; top: 0; height: 100%; } .pos { left: 50%; background: var(--up); border-radius: 0 3px 3px 0; } .neg { right: 50%; background: var(--down); border-radius: 3px 0 0 3px; }
.why { max-width: 68ch; }
.sides { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .6rem 1.4rem; }
li { display: grid; grid-template-columns: 1rem minmax(0, 1fr) auto; gap: .3rem; padding: .22rem 0; font-size: .88rem; border-top: 1px solid var(--line); }
li > span:first-child { font-size: .7rem; line-height: 1.9; } li b { color: var(--text); font-weight: 600; }
.impact > button { justify-self: start; }
@container (max-width: 460px) { .sides { grid-template-columns: minmax(0, 1fr); } }
</style>
