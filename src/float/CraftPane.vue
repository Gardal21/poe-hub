<script setup lang="ts">
import { computed } from 'vue'
import type { Game } from '../../shared/types.ts'
import Art from '../ui/Art.vue'
import { followed } from './follow.ts'

/** The strategy being followed, one step at a time: what came out is the button to the next one. */
const props = defineProps<{ game: Game }>()
const f = computed(() => (followed.value?.game === props.game ? followed.value : null)), step = computed(() => f.value?.steps[f.value.at])
/** the other steps, by what the item looks like when they are due */
const others = computed(() => (f.value?.steps ?? []).map((s, i) => ({ i, when: s.when || 'l\'item com\'era all\'inizio', title: s.title })).filter(x => x.i !== f.value!.at))
const go = (to: number) => { const w = followed.value; if (w) followed.value = { ...w, at: to, again: to === w.at ? (w.again ?? 0) + 1 : 0 } }
</script>

<template>
  <p v-if="!f" class="small muted">Scegli una strategia nel <a :href="`#${game}/crafting`">Crafting</a> e premi «Seguila nell'overlay»: qui la segui un passo alla volta.</p>
  <div v-else class="stack tight">
    <p class="small"><b>{{ f.name }}</b><span class="muted">: {{ f.goal.join(', ') }}. In media {{ f.cost }}.</span></p>
    <template v-if="step">
      <div class="head">
        <span class="arts"><Art v-if="step.base" :game="game" :base="step.base" :size="34" /><Art v-for="n in step.icons" :key="n" :game="game" :name="n" :size="34" /></span>
        <div class="grow"><p class="small muted">Passo {{ f.at + 1 }} di {{ f.steps.length }}, {{ step.cost }}<b v-if="f.again">, tentativo {{ f.again + 1 }}</b></p><p><b>{{ step.title }}</b></p></div>
      </div>
      <p v-if="step.when" class="small muted">Quando hai: {{ step.when }}.</p>
      <p v-for="(w, i) in step.why" :key="i" class="small">{{ w.text }}</p>
      <h4>Cosa è uscito?</h4>
      <ul class="list"><li v-for="(o, i) in step.then" :key="i"><button class="out" :disabled="o.to === null" @click="go(o.to!)"><b class="num">{{ o.chance }}</b><span :class="o.tone">{{ o.text }}</span><span v-if="o.where" class="small muted">{{ o.where }}</span></button></li></ul>
      <details v-if="others.length" class="small"><summary>Hai un altro caso?</summary><ul class="list"><li v-for="o in others" :key="o.i"><button class="out case" @click="go(o.i)"><b class="num">{{ o.i + 1 }}</b><span>{{ o.when }}<span class="muted block">{{ o.title }}</span></span></button></li></ul></details>
    </template>
    <p v-else class="notice ok">Finito: l'item ha quello che volevi.</p>
    <div class="row"><button class="small" :disabled="f.at === 0" @click="go(step ? f.at - 1 : f.steps.length - 1)">Indietro</button><button v-if="step" class="small" :disabled="f.at >= f.steps.length - 1" @click="go(f.at + 1)">Avanti</button><button v-else class="small" @click="go(0)">Ricomincia</button><button class="quiet small" @click="followed = null">Smetti di seguirla</button></div>
  </div>
</template>

<style scoped>
.head { display: flex; gap: .6rem; align-items: center; } .head .grow { flex: 1; min-width: 0; } .arts { display: flex; } .arts > * + * { margin-left: -.8rem; }
li + li { margin-top: .25rem; }
.out { display: grid; grid-template-columns: 3.4rem minmax(0, 1fr) auto; gap: .5rem; align-items: baseline; width: 100%; padding: .3rem .5rem; text-align: left; white-space: normal; background: var(--sunk); border-color: var(--line); } .out:disabled { opacity: .75; } .case { grid-template-columns: 1.2rem minmax(0, 1fr); } details .list { padding-top: .35rem; }
</style>
