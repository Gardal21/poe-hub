<script setup lang="ts">
import { computed, ref } from 'vue'
import { short } from '../lib.ts'
import { useBuild } from './store.ts'

/** The builds to learn from: pasted by hand, one pobb.in link per line. */
const b = useBuild()
const text = ref(''), failed = ref<string[]>([]), working = ref(false), last = ref(0)
const refs = computed(() => b.refs.value?.refs ?? []), n = computed(() => b.refs.value?.n ?? 0)
const p = computed(() => b.summary.value!.profile)
async function add() {
  working.value = true
  const r = await b.addRefs(text.value)
  working.value = false
  if (!r) return
  failed.value = r.failed
  if (r.added) { text.value = ''; last.value = r.ids.at(-1)! }
}
const compare = (id: number) => { b.compareWith(`ref:${id}`); location.hash = `${b.game}/build/confronto` }
/** most worn uniques all over the body, to see at a glance what the build is made of */
const common = computed(() => Object.entries(b.refs.value?.slots ?? {}).flatMap(([kind, h]) => h.uniques.map(u => ({ kind, ...u }))).filter(u => u.n > 1 || n.value === 1).sort((x, y) => y.n - x.n).slice(0, 10))
const wears = (name: string) => b.summary.value!.slots.some(s => s.item?.name.replace(/^Foulborn /, '') === name)
</script>

<template>
  <div class="cols">
    <div class="stack">
      <p>Il BiS parte da cosa si mette davvero chi gioca la tua build, poi controlla con i calcoli che valga anche per la tua. Più build aggiungi, più il consiglio è affidabile. Con «Confronta» metti la tua accanto a una di loro: item, gemme, albero, numeri e cosa cambiare per primo.</p>
      <form class="stack tight" @submit.prevent="add">
        <label>Link pobb.in o codici, uno per riga<textarea v-model="text" rows="3" spellcheck="false" placeholder="https://pobb.in/…" /></label>
        <div class="row"><button class="primary" :disabled="working || !text.trim()">{{ working ? 'Leggo le build…' : 'Aggiungi' }}</button><span class="muted small">Li trovi nelle guide, sui video e nei profili di poe.ninja.</span></div>
      </form>
      <ul v-if="failed.length" class="list small down"><li v-for="f in failed" :key="f">{{ f }}</li></ul>
      <TransitionGroup v-if="refs.length" tag="ul" name="rows" class="list refs"><li v-for="r in refs" :key="r.id" :class="{ off: !r.alike }">
        <span><a v-if="r.link" :href="r.link" target="_blank" rel="noopener noreferrer">{{ r.name }}</a><b v-else>{{ r.name }}</b><span class="muted small block">livello {{ r.level }}, {{ short(r.dps) }} danno, {{ short(r.ehp) }} EHP{{ r.alike ? '' : '. Gioca un\'altra abilità: non conta' }}</span></span>
        <button class="small" :class="{ primary: r.id === last }" @click="compare(r.id)">Confronta</button><button class="quiet x" :aria-label="`Togli ${r.name}`" @click="b.dropRef(r.id)">✕</button>
      </li></TransitionGroup>
    </div>
    <div v-if="common.length" class="stack tight">
      <h3>Gli unici che usano{{ n > 1 ? ` in ${n}` : '' }}</h3>
      <ul class="list common"><li v-for="u in common" :key="u.kind + u.name"><span class="name r-UNIQUE">{{ u.name }}</span><span class="muted small">{{ u.n }} su {{ n }}</span><span class="small" :class="wears(u.name) ? 'up' : 'muted'">{{ wears(u.name) ? 'ce l\'hai' : 'ti manca' }}</span></li></ul>
      <p class="muted small">La tua: {{ short(p.DPS) }} danno, {{ short(p.TotalEHP) }} EHP. Path of Building conta le condizioni accese in ogni build, quindi i numeri degli altri sono indicativi.</p>
    </div>
  </div>
</template>

<style scoped>
.cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr)); gap: 1.4rem 2.4rem; }
.refs li > :first-child { flex: 1; min-width: 0; } .refs li { display: flex; justify-content: space-between; align-items: center; gap: .8rem; padding: .45rem 0; border-top: 1px solid var(--line); } .off { opacity: .6; } .x { padding: .1rem .4rem; }
.common li { display: grid; grid-template-columns: minmax(0, 1fr) auto 4.4rem; align-items: baseline; gap: .8rem; padding: .35rem 0; border-top: 1px solid var(--line); } .common li > :last-child { text-align: right; }
</style>
