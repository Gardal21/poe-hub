<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { CraftMethod, CraftMethods, Game } from '../../shared/types.ts'
import { stepsOfMethod, type Step } from '../float/follow.ts'
import Art from '../ui/Art.vue'
import Reasons from './Reasons.vue'
import { leads, odds, situation, times, title } from './words.ts'

/** The ways to change the item in hand without losing what is good on it: one line each, and the steps of the chosen one. */
const props = defineProps<{ game: Game; found: CraftMethods; names: string[]; sides: ('Prefix' | 'Suffix')[]; most: number; money: (n: number | null) => string }>()
const emit = defineEmits<{ follow: [steps: Step[], cost: string] }>()
const at = ref(0)
watch(() => props.found, () => { at.value = 0; all.value = false })
const m = computed<CraftMethod | undefined>(() => props.found.methods[at.value] ?? props.found.methods[0])
/** the ones worth looking at first; the others are one click away */
const main = computed(() => { const l = props.found.methods; return l.filter(x => x.tags.length || l.filter(y => y.tags.length).length + l.filter(y => !y.tags.length).indexOf(x) < 3) }), all = ref(false)
const TAG = { best: 'Miglior compromesso', sure: 'Più sicuro', cheap: 'Più economico' }
const icons = (parts: { name: string }[]) => [...parts].reverse().slice(0, 3)
const word = computed(() => {
  const top = Math.max(0, ...props.found.methods.map(x => x.chance))
  return top > .75 ? '' : top > .4 ? 'Nessun metodo è sicuro: qualche volta un mod buono va perso.' : `Rischio alto: anche il metodo più sicuro ci riesce ${top < .01 ? 'quasi mai' : `solo nel ${odds(top)} dei casi`}. Fallo su una copia, non sull'item che indossi.`
})
</script>

<template>
  <div class="stack">
    <p v-if="found.before" class="notice ok small">Prima di tutto togli al banco {{ found.before.join(' e ') }}, con un Orb of Scouring: il posto si libera senza rischi.</p>
    <p v-if="word" class="small warn">{{ word }}</p>
    <div class="methods" role="group" aria-label="Metodi">
      <button v-for="x in all ? found.methods : main" :key="x.id" :aria-pressed="x === m" @click="at = found.methods.indexOf(x)"><span class="grow"><b>{{ title(x) }}</b><span class="tags"><span v-for="t in x.tags" :key="t" class="tag">{{ TAG[t] }}</span></span></span><span class="num"><b class="big">{{ odds(x.chance) }}</b><span class="muted small block">{{ money(x.cost) }}</span></span></button>
    </div>
    <div v-if="found.methods.length > main.length" class="row"><button class="quiet" :aria-expanded="all" @click="all = !all">{{ all ? 'Mostra solo i principali' : `Mostra ${found.methods.length - main.length === 1 ? 'un altro metodo' : `altri ${found.methods.length - main.length} metodi`}` }}</button></div>
    <template v-if="m">
      <p class="small muted">Ci riesci nel {{ odds(m.chance) === 'sicuro' ? '100%' : odds(m.chance) }} dei casi senza perdere i mod che tieni, spendendo in media {{ money(m.cost) }}.</p>
      <div class="row"><button class="small" @click="emit('follow', stepsOfMethod(m, names, sides, most, money), money(m.cost))">Seguila nell'overlay</button></div>
      <ol class="list steps">
        <li v-for="(s, i) in m.steps" :key="s.id">
          <div class="body">
            <div class="top"><span class="n">{{ i + 1 }}</span><span class="arts"><Art v-for="p in icons(s.parts)" :key="p.name" :game="game" :name="p.name" :size="34" /></span><div class="grow"><b>{{ s.label }}</b><p v-if="i" class="small muted">Quando hai {{ situation(s.state, names, sides, most) || 'un item così' }}.</p></div><span class="num small"><b>{{ money(s.cost) }}</b><span v-if="Math.round(s.uses * 10) !== 10" class="muted block">{{ times(s.uses) }}</span></span></div>
            <Reasons :list="s.why" />
            <ul class="list then"><li v-for="(t, j) in s.then" :key="j" :class="leads(t, i).tone"><b class="num">{{ odds(t.chance) }}</b><span>{{ leads(t, i).text }}</span></li></ul>
          </div>
        </li>
      </ol>
      <details class="small"><summary>Cosa ti serve, in media</summary><ul class="list buy"><li v-for="b in m.buy" :key="b.name"><Art :game="game" :name="b.name" :size="26" /><span class="grow">{{ b.name }}</span><b class="num">{{ b.qty < .95 ? 'forse 1' : `${Math.ceil(b.qty - .05)}×` }}</b><span class="num muted">{{ money(b.price) }} l'uno</span></li></ul></details>
    </template>
  </div>
</template>

<style scoped>
.methods { display: grid; gap: .4rem; } .methods button { display: flex; gap: .8rem; align-items: center; width: 100%; padding: .55rem .8rem; text-align: left; white-space: normal; background: var(--sunk); border-color: var(--line); } .methods .grow { flex: 1; min-width: 0; } .methods button[aria-pressed='true'] { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 10%, var(--sunk)); }
.methods b { font-weight: 600; } .big { font-size: 1.15rem; } .tags { display: flex; flex-wrap: wrap; gap: .3rem; } .tags:not(:empty) { margin-top: .25rem; }
.steps { display: grid; gap: .6rem; } .steps > li { padding: .75rem; border-radius: 9px; background: var(--sunk); border: 1px solid var(--line); }
.n { flex: none; display: grid; place-items: center; width: 1.7rem; height: 1.7rem; border-radius: 50%; background: color-mix(in srgb, var(--accent) 22%, transparent); color: var(--accent); font-weight: 600; font-size: .85rem; }
.body { display: grid; gap: .6rem; min-width: 0; } .top { display: flex; gap: .6rem; align-items: center; } .top .grow { flex: 1; min-width: 0; } .top .num { flex: none; } .arts { display: flex; flex: none; } .arts > * + * { margin-left: -.6rem; }
.then { display: grid; gap: .2rem; padding-top: .5rem; border-top: 1px solid var(--line); } .then li { display: grid; grid-template-columns: 4.1rem minmax(0, 1fr); gap: .6rem; font-size: .9rem; } .then .num { text-align: right; } .then li:not(.up, .down) { color: var(--muted); }
.buy li { display: flex; gap: .6rem; align-items: center; padding: .3rem 0; border-top: 1px solid var(--line); } .buy .grow { flex: 1; } .buy li .muted { min-width: 6.5rem; text-align: right; } summary { color: var(--muted); }
@media (max-width: 560px) { .top { flex-wrap: wrap; } .top .grow { order: 1; flex-basis: 100%; } .top .num { margin-left: auto; } .then li { grid-template-columns: 3.7rem minmax(0, 1fr); } }
</style>
