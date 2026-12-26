<script setup lang="ts">
import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, watch } from 'vue'
import type { AppState, BuildSummary, Game, GameState, PobFile } from '../../shared/types.ts'
import DiaryTab from '../build/DiaryTab.vue'
import FollowTab from '../build/FollowTab.vue'
import GearTab from '../build/GearTab.vue'
import GemsTab from '../build/GemsTab.vue'
import Hero from '../build/Hero.vue'
import NumbersTab from '../build/NumbersTab.vue'
import PathTab from '../build/PathTab.vue'
import PlanCard from '../build/PlanCard.vue'
import TreeTab from '../build/TreeTab.vue'
import TrialBar from '../build/TrialBar.vue'
import TrialTab from '../build/TrialTab.vue'
import Versions from '../build/Versions.vue'
import EngineWait from '../ui/EngineWait.vue'
import Wait from '../ui/Wait.vue'
import { createBuild, provideBuild } from '../build/store.ts'
import { handed } from '../ui/request.ts'
import { api, when } from '../lib.ts'

const props = defineProps<{ game: Game; state: GameState; app: AppState; sub: string }>()
const emit = defineEmits<{ changed: [] }>()
const b = createBuild(props.game, () => props.state)
provideBuild(b)
const { builds, entry, summary, busy, error, said } = b
const TABS = [{ id: 'equip', t: 'Equipaggiamento', c: GearTab }, { id: 'prova', t: 'Prova', c: TrialTab }, { id: 'upgrade', t: 'Upgrade', c: PathTab }, { id: 'confronto', t: 'Confronto', c: FollowTab }, { id: 'albero', t: 'Albero', c: TreeTab }, { id: 'gemme', t: 'Gemme', c: GemsTab }, { id: 'diario', t: 'Diario', c: DiaryTab }, { id: 'numeri', t: 'Numeri', c: NumbersTab }]
const tab = computed(() => TABS.find(t => t.id === props.sub) ?? TABS[0])
const files = ref<PobFile[]>([])
const form = ref<'' | 'new' | 'update'>('')
const code = ref(''), name = ref('')
const live = ref(true)
let first = true
/** The page stays alive while another one is open: coming back only checks whether the build has changed. */
onActivated(() => { live.value = true; if (!first) void b.reload().catch(() => {}); first = false })
onDeactivated(() => { live.value = false })
onMounted(() => b.run(async () => { files.value = await api<PobFile[]>(`/pob-files?game=${props.game}`); await b.reload() }))
watch(tab, () => { said.value = ''; void nextTick(() => nav.value?.querySelector('[aria-current]')?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' })) })
const nav = ref<HTMLElement>()
/** a code pasted anywhere: what to do with it is asked here */
watch(() => [live.value, handed.value], () => { const h = handed.value; if (live.value && h?.kind === 'build' && h.game === props.game) { handed.value = null; code.value = h.text; form.value = 'new'; scrollTo({ top: 0, behavior: 'smooth' }) } }, { immediate: true })
/** Once what is on screen has settled, the other tabs are worked out: opening them shows them at once. */
let soon = 0
watch(() => [live.value, b.revision.value, b.context.value, b.goal.value?.madeAt, b.target.value?.job?.running], () => { clearTimeout(soon); if (live.value) soon = window.setTimeout(() => void b.ahead(), 2500) })
onUnmounted(() => clearTimeout(soon))
const add = (body: object) => b.run(async () => { said.value = ''; await api('/builds', { game: props.game, ...body }); form.value = ''; code.value = name.value = ''; await b.reload(); several('La build importata'); if (said.value && builds.value!.length > 1) said.value += ' Se è una guida, metti come build attiva il tuo personaggio e apri «Confronto»: la segui tappa per tappa.' })
/** a code can hold more than what is shown: say so where it can be chosen */
const several = (what: string) => { const v = summary.value?.versions; if (v && v.tree.length > 1) said.value += `${said.value && ' '}${what} ha ${v.tree.length} alberi: ora vedi «${v.tree.find(x => x.id === v.now.tree)!.name}». Scegline un altro qui sotto.` }
const update = () => b.run(async () => { await api('/builds/edit', { id: entry.value!.id, code: code.value }); form.value = ''; code.value = ''; await b.reload(); said.value = 'Build aggiornata. Nel diario trovi cosa è cambiato.'; several('Il codice') })
const pick = (id: number) => b.run(async () => { said.value = ''; await api('/builds/edit', { id, active: true }); await b.reload() })
const setWeight = (v: number) => b.edit({ weight: v })
const remove = () => { if (confirm(`Togliere «${entry.value!.name}» dall'hub, con il suo diario?${entry.value!.fromPob ? ' Il file di Path of Building resta dov\'è.' : ''}`)) void b.run(async () => { said.value = ''; await api('/builds/delete', { id: entry.value!.id }); await b.reload() }) }
const rename = () => { const n = prompt('Nuovo nome della build', entry.value!.name); if (n?.trim()) void b.edit({ name: n }) }
const convert = () => b.run(async () => {
  const { lost, of, added, addedElsewhere } = await api<{ lost: number; of: number; added: number; addedElsewhere: number }>('/builds/convert', { id: entry.value!.id })
  await b.reload()
  const here = of > 1 ? 'In quello che vedi ' : '', nodes = (n: number) => (n === 1 ? '1 nodo' : `${n} nodi`)
  said.value = [
    of > 1 ? `Creata una copia con tutti i ${of} alberi sulla versione nuova.` : 'Creata una copia sull\'albero nuovo.',
    added ? `${here}${here ? 'l\'hub' : 'L\'hub'} ha aggiunto ${nodes(added)} di passaggio, dove l'albero è cambiato, per non perdere i punti che vengono dopo.` : '',
    lost > 0 ? `${here && !added ? here : ''}${lost === 1 ? '1 punto non c\'è' : `${lost} punti non ci sono`} più: controlla nella scheda Albero.` : added ? '' : 'Tutti i punti sono rimasti presi.',
    addedElsewhere ? `Negli altri alberi i nodi aggiunti sono ${addedElsewhere}.` : '',
  ].filter(Boolean).join(' ')
})
/** a guide can miss a node on the way: closing the gap is a change to try, like any other */
const mend = () => b.run(async () => {
  const { value } = await api<{ value: string }>('/build/tree-from', { id: entry.value!.id, own: true })
  await b.draft.add({ act: 'import', value }, after => `Albero ricollegato con ${after.joined?.map(j => `«${j.name}»`).join(', ')}, ${after.used} punti`)
  location.hash = `#${props.game}/build/albero`
})
const old = computed(() => summary.value && summary.value.tree !== summary.value.latestTree.replace(/_[a-z].*$/, ''))
const version = (v: string) => v.replace('_', '.').replace(/_.*/, '')
const goalText = computed(() => { const w = entry.value?.weight ?? .5; return w === .5 ? 'metà e metà' : w > .5 ? `${Math.round(w * 100)}% danno` : `${Math.round((1 - w) * 100)}% sopravvivenza` })
const skillOf = (g: BuildSummary['groups'][number]) => g.gems.filter(x => !x.support).map(x => x.name).join(', ')
const skipped = computed(() => entry.value?.prefs.skip ?? [])
const val = (e: Event) => (e.target as HTMLInputElement).value
</script>

<template>
  <div class="stack">
    <p v-if="error" class="notice" role="alert">{{ error }}</p>
    <p v-if="said" class="notice ok row spread" role="status"><span>{{ said }}</span><button class="quiet small" @click="said = ''">Chiudi</button></p>
    <section v-if="!state.engine" class="card"><EngineWait :game="game" :app="app" @changed="emit('changed')" /></section>

    <section v-if="state.engine && builds && (form || !entry)" class="card stack">
      <div class="row spread"><h2>{{ form === 'update' ? `Aggiorna «${entry?.name}»` : 'Importa una build' }}</h2><button v-if="entry" class="quiet" @click="form = ''">Annulla</button></div>
      <div v-if="files.length && form !== 'update'" class="stack tight">
        <h3>Dalle tue build di Path of Building</h3>
        <div class="files"><button v-for="f in files" :key="f.file" :disabled="busy" @click="add({ file: f.file })"><span>{{ f.name }}</span><span class="muted small">{{ when(f.modified) }}</span></button></div>
        <p class="muted small">Restano collegate: se salvi una modifica in Path of Building, la ritrovi qui e nel diario.</p>
      </div>
      <form class="stack tight" @submit.prevent="form === 'update' ? update() : add({ code, name })">
        <h3 v-if="form !== 'update'">Da un codice</h3>
        <p v-else class="muted">Incolla il codice nuovo dello stesso personaggio: il diario scrive cosa è cambiato.</p>
        <label>Codice di Path of Building o link pobb.in <textarea v-model="code" rows="4" spellcheck="false" /></label>
        <label v-if="form !== 'update'" class="name-in">Nome <input v-model="name" placeholder="Es. Winter Orb da mapping" /></label>
        <div class="row"><button class="primary" :disabled="busy || !code.trim()">{{ busy ? 'Leggo…' : form === 'update' ? 'Aggiorna' : 'Importa' }}</button><button v-if="form === 'new' && entry && !entry.fromPob" type="button" :disabled="busy || !code.trim()" @click="update">È «{{ entry.name }}» di oggi: aggiornala</button></div>
      </form>
    </section>

    <template v-if="entry">
      <div v-if="busy && !summary" class="card"><Wait card>Path of Building sta calcolando la build…</Wait></div>
      <Hero v-if="summary" />
      <Versions v-if="summary?.versions" />
      <PlanCard v-if="summary?.plan" :key="`${entry.id}/${summary.skill}`" />
      <div v-if="summary" class="row spread bar">
        <nav ref="nav" class="segmented" aria-label="Parti della build"><a v-for="t in TABS" :key="t.id" :href="`#${game}/build/${t.id}`" :aria-current="tab.id === t.id ? 'page' : undefined">{{ t.t }}</a></nav>
        <div class="row">
          <label class="inline small weight" title="Quanto conta il danno rispetto alla sopravvivenza in ogni suggerimento"><span class="muted">Sopravvivenza</span><input type="range" min="0" max="1" step="0.1" :value="entry.weight" :aria-label="`Obiettivo: ${goalText}`" @change="setWeight(Number(val($event)))" /><span class="muted">Danno</span></label>
          <details class="menu"><summary class="button">Build</summary><div class="pop">
            <label>Build attiva <select :value="entry.id" :disabled="busy" @change="pick(Number(val($event)))"><option v-for="x in builds" :key="x.id" :value="x.id">{{ x.name }}</option></select></label>
            <label v-if="summary.groups.length">Abilità principale <select :value="summary.mainGroup" :disabled="busy" @change="b.edit({ group: Number(val($event)) })"><option v-for="g in summary.groups" :key="g.index" :value="g.index">{{ skillOf(g) || 'Solo support' }}</option></select></label>
            <button v-if="!entry.fromPob" class="quiet" @click="form = 'update'">Aggiorna da un codice</button><button v-else class="quiet" @click="b.run(b.reload)">Rileggi da Path of Building</button>
            <button class="quiet" @click="form = 'new'">Importa un'altra build</button><button class="quiet" @click="rename">Rinomina</button><button class="quiet" @click="remove">Elimina</button>
            <div v-if="skipped.length" class="stack tight"><h4>Unici che non vuoi</h4><button v-for="n in skipped" :key="n" class="quiet small" :title="`Torna a proporre ${n}`" @click="b.prefs({ skip: skipped.filter(x => x !== n) })">✕ {{ n }}</button></div>
          </div></details>
        </div>
      </div>
      <p v-if="old && summary" class="notice row spread"><span>L'albero è della {{ version(summary.tree) }}, quello attuale è della {{ version(summary.latestTree) }}.</span><button :disabled="busy" @click="convert">Crea una copia aggiornata</button></p>
      <p v-if="summary?.cut && !b.draft.steps.value.length" class="notice row spread"><span>In questo albero manca un nodo di passaggio, «{{ summary.cut.by }}»: {{ summary.cut.back }} nodi restano staccati e Path of Building non li conta.</span><button :disabled="busy" @click="mend">Prova a ricollegarli</button></p>
      <KeepAlive :max="8"><component :is="tab.c" v-if="summary" :key="`${entry.id}/${tab.id}`" /></KeepAlive>
      <TrialBar v-if="live && summary" :here="tab.id === 'prova'" />
      <p v-if="summary" class="muted small" :class="{ room: b.trial.size.value }">Numeri di Path of Building Community {{ state.engine?.version }}, con le condizioni impostate nella build. Dove Path of Building non calcola una riga, l'hub lo scrive.</p>
    </template>
  </div>
</template>

<style scoped>
.files { display: grid; grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr)); gap: .5rem; } .files button { display: grid; text-align: left; white-space: normal; } .name-in { max-width: 24rem; }
.weight input { width: 7rem; } .room { padding-bottom: 4.5rem; }
/* more parts than fit on a phone: the edge fades to say there is something further */
@media (max-width: 760px) { nav.segmented { mask-image: linear-gradient(90deg, #000 88%, transparent); padding-right: 2.2rem; } .bar > .row { width: 100%; justify-content: space-between; } }
</style>
