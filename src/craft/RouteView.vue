<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { CraftRoute, CraftStep, Game } from '../../shared/types.ts'
import { short } from '../lib.ts'
import { stepsOfRoute, type Step } from '../float/follow.ts'
import Art from '../ui/Art.vue'
import Reasons from './Reasons.vue'
import { describe, odds, times } from './words.ts'

/** A strategy step by step: what to use, on what, and where each outcome leads. */
const props = defineProps<{ game: Game; route: CraftRoute; names: string[]; money: (n: number | null) => string; base: string }>()
const emit = defineEmits<{ follow: [steps: Step[], cost: string] }>()
const label = (name: string) => (name === 'base' ? `Base nuova (${props.base})` : name)
const icon = (s: CraftStep) => (s.id === 'base' ? { base: props.base } : { name: s.parts[0].name })
/** the first steps are the ones done most: the others are one click away */
const FIRST = 6, all = ref(false), shown = computed(() => (all.value || props.route.steps.length <= FIRST + 2 ? props.route.steps : props.route.steps.slice(0, FIRST)))
watch(() => props.route.id, () => { all.value = false })
const repairAt = () => props.route.steps.findIndex(s => s.repair)
const where = (n: number) => (n < 0 ? 'finito' : `passo ${n + 1}`)
</script>

<template>
  <div class="stack">
    <dl class="stats">
      <div><dt>Costo medio</dt><dd>{{ money(route.cost) }}</dd></div>
      <div><dt>9 volte su 10 meno di</dt><dd>{{ money(route.unlucky) }}</dd></div>
      <div v-if="route.safe !== undefined"><dt>Senza perdere i mod buoni</dt><dd>{{ odds(route.safe) }}</dd></div>
      <div><dt>Usi in tutto</dt><dd>{{ short(Math.max(1, Math.round(route.actions))) }}</dd></div>
    </dl>
    <div class="row"><button class="small" @click="emit('follow', stepsOfRoute(route, names, game, base, money), money(route.cost))">Seguila nell'overlay</button></div>
    <ol class="list steps">
      <template v-for="(s, i) in shown" :key="s.id">
        <li v-if="i === repairAt()" class="divide muted small">Se va storto</li>
        <li class="step" :class="{ repair: s.repair }">
          <span class="n">{{ i + 1 }}</span>
          <div class="body">
            <div class="top"><Art :game="game" v-bind="icon(s)" :size="34" /><div class="grow"><b>{{ label(s.name === 'Base nuova' ? 'base' : s.name) }}</b><p v-if="s.note" class="muted small">{{ s.note }}</p></div><div class="num small"><b>{{ times(s.uses) }}</b><p class="muted">{{ money(s.cost) }} l'una</p></div></div>
            <details v-for="x in s.prepare" :key="x.name" class="small prepare"><summary>Ogni volta serve: {{ x.name }} (circa {{ money(x.cost) }})</summary><ul class="list"><li v-for="w in x.ways" :key="w.name">{{ label(w.name === 'Base nuova' ? 'base' : w.name) }}, {{ times(w.uses) }}</li></ul></details>
            <Reasons v-if="s.why" :list="s.why" />
            <p class="small"><span class="muted">Quando:</span> {{ describe(s.when[0].state, names, game) }}<template v-if="s.when.length === 1 && !s.others">.</template></p>
            <details class="small"><summary>{{ s.when.length > 1 ? 'Altri casi e cosa può uscire' : 'Cosa può uscire' }}</summary>
              <template v-if="s.when.length > 1"><p class="muted">Si usa anche quando hai:</p><ul class="list"><li v-for="(w, j) in s.when.slice(1)" :key="j">{{ describe(w.state, names, game) }}</li><li v-if="s.others" class="muted">e altri {{ s.others }} casi più rari: il banco di prova ti dice cosa fare in ognuno.</li></ul></template>
              <ul class="list then"><li v-for="(t, j) in s.then.slice(0, 5)" :key="j"><b class="num">{{ odds(t.chance) }}</b><span>{{ describe(t.state, names, game) }}<span v-if="t.similar" class="muted"> o simile</span></span><span class="to" :class="{ up: t.step < 0 }">{{ where(t.step) }}</span></li></ul></details>
          </div>
        </li>
      </template>
    </ol>
    <div v-if="route.steps.length > FIRST + 2" class="row"><button class="quiet" :aria-expanded="all" @click="all = !all">{{ all ? 'Mostra solo i primi passi' : `Mostra altri ${route.steps.length - FIRST} passi` }}</button></div>
    <details class="buy"><summary>Cosa ti serve, in media</summary><ul class="list"><li v-for="b in route.buy" :key="b.name"><Art v-if="b.name !== 'base'" :game="game" :name="b.name" :size="26" /><Art v-else :game="game" :base="base" :size="26" /><span class="grow">{{ label(b.name) }}</span><b class="num">{{ b.qty < 1 ? 'forse 1' : `${short(Math.ceil(b.qty))}×` }}</b><span class="num muted small">{{ b.price === null ? '' : money(b.price * b.qty) }}</span></li></ul></details>
  </div>
</template>

<style scoped>
.steps { display: grid; gap: .6rem; } .step { display: grid; grid-template-columns: 1.7rem minmax(0, 1fr); gap: .6rem; padding: .7rem; border-radius: 9px; background: var(--sunk); border: 1px solid var(--line); } .repair { background: none; }
.n { display: grid; place-items: center; width: 1.7rem; height: 1.7rem; border-radius: 50%; background: color-mix(in srgb, var(--accent) 22%, transparent); color: var(--accent); font-weight: 600; font-size: .85rem; } .repair .n { background: var(--raised); color: var(--muted); }
.body { display: grid; gap: .4rem; min-width: 0; } .top { display: flex; gap: .6rem; align-items: center; } .top .grow { min-width: 0; } .top .num { text-align: right; flex: none; }
.step .then li { display: grid; grid-template-columns: 4.6rem minmax(0, 1fr) auto; gap: .5rem; padding: .28rem 0; border-top: 1px solid var(--line); } .then .num { text-align: right; } .to { color: var(--muted); white-space: nowrap; } .to.up { color: var(--up); }

.prepare { padding: .35rem .6rem; border-radius: 7px; background: var(--raised); } .prepare summary { color: inherit; padding: 0; }
.divide { padding-top: .3rem; } summary { cursor: pointer; color: var(--muted); padding: .2rem 0; } .step details .list li { padding: .15rem 0; }
.buy li { display: flex; gap: .6rem; align-items: center; padding: .3rem 0; border-top: 1px solid var(--line); } .buy li .muted { min-width: 5.5rem; text-align: right; }
</style>
