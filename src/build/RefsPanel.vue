<script setup lang="ts">
import { computed, ref } from 'vue'
import PasteBox from '../ui/PasteBox.vue'
import { num, short, when } from '../lib.ts'
import { useBuild } from './store.ts'

/** The builds to learn from: everybody who plays it, from a page of poe.ninja copied by hand, and single players, from their codes. */
const b = useBuild()
const failed = ref<string[]>([]), working = ref(false), last = ref(0), said = ref('')
const refs = computed(() => b.refs.value?.refs ?? []), n = computed(() => b.refs.value?.n ?? 0), crowd = computed(() => b.refs.value?.crowd ?? null)
const p = computed(() => b.summary.value!.profile), s = computed(() => b.summary.value!)
/** The site does not let programs read this page: it opens in the player's own browser, already filtered. */
const page = computed(() => `https://poe.ninja/${b.game}/builds/${b.state().config.current.toLowerCase().replace(/[^a-z]/g, '')}?${new URLSearchParams({ class: s.value.ascendancy || s.value.class, ...(s.value.skill ? { skills: s.value.skill } : {}) })}`)
async function add(text: string) {
  working.value = true; said.value = ''; failed.value = []
  const r = await b.addRefs(text)
  working.value = false
  if (!r) return
  failed.value = r.failed
  if (r.crowd) said.value = `Letti ${r.crowd} unici con la loro percentuale. Ora ricalcola il BiS.`
  else if (r.added) { last.value = r.ids.at(-1)!; said.value = `${r.added === 1 ? 'Aggiunta una build' : `Aggiunte ${r.added} build`}. Ora ricalcola il BiS.` }
  else if (!r.failed.length) said.value = 'Questa build c\'era già.'
}
const compare = (id: number) => { b.compareWith(`ref:${id}`); location.hash = `${b.game}/build/confronto` }
/** most worn uniques all over the body, to see at a glance what the build is made of */
const common = computed(() => Object.entries(b.refs.value?.slots ?? {}).flatMap(([kind, h]) => h.uniques.map(u => ({ kind, ...u }))).filter(u => u.n > 1 || n.value === 1).sort((x, y) => y.n - x.n).slice(0, 14))
/** without a head count the page only gives percentages */
const often = (k: number) => (crowd.value ? `${Math.round((k / n.value) * 100)}%` : `${k} su ${n.value}`)
const wears = (name: string) => b.summary.value!.slots.some(s => s.item?.name.replace(/^Foulborn /, '') === name)
</script>

<template>
  <div class="cols">
    <div class="stack">
      <p>Il BiS parte da cosa si mette davvero chi gioca la tua build, poi controlla con i calcoli che valga anche per la tua. Più persone conta, più il consiglio è affidabile.</p>
      <ol class="steps">
        <li><b>Tutti quelli che la giocano.</b> <a :href="page" target="_blank" rel="noopener noreferrer">Apri i personaggi {{ s.ascendancy || s.class }}{{ s.skill ? ` con ${s.skill}` : '' }} su poe.ninja</a>, controlla che i filtri siano quelli, seleziona tutto (Ctrl+A), copia (Ctrl+C) e incolla qui sotto. Così l'hub sa quanti usano ogni unico.</li>
        <li><b>I mod dei loro rari.</b> Apri tre o quattro personaggi forti, copia il codice per Path of Building e incollalo qui, uno alla volta. Vanno bene anche i link pobb.in.</li>
      </ol>
      <PasteBox :busy="working" label="Incolla la pagina di poe.ninja, un codice o un link pobb.in" @text="add" />
      <p v-if="working" class="muted small" role="status">Leggo…</p>
      <p v-else-if="said" class="up small" role="status">{{ said }}</p>
      <ul v-if="failed.length" class="list small down"><li v-for="f in failed" :key="f">{{ f }}</li></ul>
      <ul v-if="crowd" class="list refs"><li>
        <span><b>{{ crowd.n ? `${num(crowd.n)} personaggi di poe.ninja` : 'I personaggi di poe.ninja' }}</b><span class="muted small block">{{ crowd.uniques }} unici, copiati il {{ when(crowd.addedAt) }}. Per aggiornarli incolla di nuovo la pagina.</span></span>
        <button class="quiet x" aria-label="Togli i personaggi di poe.ninja" @click="b.dropCrowd()">✕</button>
      </li></ul>
      <TransitionGroup v-if="refs.length" tag="ul" name="rows" class="list refs"><li v-for="r in refs" :key="r.id" :class="{ off: !r.alike }">
        <span><a v-if="r.link" :href="r.link" target="_blank" rel="noopener noreferrer">{{ r.name }}</a><b v-else>{{ r.name }}</b><span class="muted small block">livello {{ r.level }}, {{ short(r.dps) }} danno, {{ short(r.ehp) }} EHP{{ r.alike ? '' : '. Gioca un\'altra abilità: non conta' }}</span></span>
        <button class="small" :class="{ primary: r.id === last }" @click="compare(r.id)">Confronta</button><button class="quiet x" :aria-label="`Togli ${r.name}`" @click="b.dropRef(r.id)">✕</button>
      </li></TransitionGroup>
    </div>
    <div v-if="common.length" class="stack tight">
      <h3>Gli unici che usano{{ n > 1 && !crowd ? ` in ${n}` : '' }}</h3>
      <ul class="list common"><li v-for="u in common" :key="u.kind + u.name"><span class="name r-UNIQUE">{{ u.name }}</span><span class="muted small">{{ often(u.n) }}</span><span class="small" :class="wears(u.name) ? 'up' : 'muted'">{{ wears(u.name) ? 'ce l\'hai' : 'ti manca' }}</span></li></ul>
      <p v-if="refs.length" class="muted small">La tua: {{ short(p.DPS) }} danno, {{ short(p.TotalEHP) }} EHP. Path of Building conta le condizioni accese in ogni build, quindi i numeri degli altri sono indicativi.</p>
    </div>
  </div>
</template>

<style scoped>
.cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr)); gap: 1.4rem 2.4rem; }
.steps { margin: 0; padding-left: 1.2rem; display: grid; gap: .5rem; }
.refs li > :first-child { flex: 1; min-width: 0; } .refs li { display: flex; justify-content: space-between; align-items: center; gap: .8rem; padding: .45rem 0; border-top: 1px solid var(--line); } .off { opacity: .6; } .x { padding: .1rem .4rem; }
.common li { display: grid; grid-template-columns: minmax(0, 1fr) auto 4.4rem; align-items: baseline; gap: .8rem; padding: .35rem 0; border-top: 1px solid var(--line); } .common li > :last-child { text-align: right; }
</style>
