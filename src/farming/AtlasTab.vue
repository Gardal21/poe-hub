<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { atlasLink, bonuses, graphOf, readAtlasLink, told, type Picks } from '../../shared/atlas.ts'
import type { AtlasChoice, AtlasData, Game, SavedAtlas, Strategy, TreeNode } from '../../shared/types.ts'
import { useAsk } from '../build/store.ts'
import { api, farmStats, num, when } from '../lib.ts'
import Board from '../ui/Board.vue'
import { useNodeSearch } from '../ui/search.ts'
import TreeMap from '../ui/TreeMap.vue'
import Wait from '../ui/Wait.vue'

const props = defineProps<{ game: Game; league: string; leagueName: (id: string) => string; strategies: Strategy[]; /** the tree asked for by a strategy */ wanted: number | null }>()
const emit = defineEmits<{ changed: [] }>()
const error = ref(''), said = ref(''), busy = ref(false)
async function run(f: () => Promise<unknown>) { busy.value = true; try { await f(); error.value = '' } catch (e) { error.value = (e as Error).message } finally { busy.value = false } }
const data = useAsk(() => [props.game], () => api<AtlasData>(`/atlas?game=${props.game}`))
const saved = ref<SavedAtlas[] | null>(null)
const load = async () => { saved.value = await api<SavedAtlas[]>(`/atlas/saved?game=${props.game}`) }

// ---- the tree being changed: kept in the browser until it is saved
interface Work { id: number | null; name: string; taken: number[]; picks: Picks }
const KEY = `atlas:${props.game}`, blank = (): Work => ({ id: null, name: '', taken: [], picks: {} })
const stored = (): Work => { try { return { ...blank(), ...JSON.parse(localStorage.getItem(KEY) ?? '{}') } } catch { return blank() } }
const work = ref<Work>(stored()), past = ref<Work[]>([]), future = ref<Work[]>([])
watch(work, w => localStorage.setItem(KEY, JSON.stringify(w)))
const set = (w: Partial<Work>) => { past.value = [...past.value.slice(-200), work.value]; future.value = []; said.value = ''; work.value = { ...work.value, ...w } }
const undo = () => { const w = past.value.at(-1); if (w) { future.value = [...future.value, work.value]; past.value = past.value.slice(0, -1); work.value = w } }
const redo = () => { const w = future.value.at(-1); if (w) { past.value = [...past.value, work.value]; future.value = future.value.slice(0, -1); work.value = w } }
const same = (a: Pick<Work, 'taken' | 'picks'>, b: Pick<Work, 'taken' | 'picks'>) => a.taken.length === b.taken.length && a.taken.every((x, i) => x === b.taken[i]) && a.taken.every(x => a.picks[x] === b.picks[x])
const base = computed(() => saved.value?.find(s => s.id === work.value.id) ?? null)
const dirty = computed(() => (base.value ? !same(work.value, base.value) || work.value.name !== base.value.name : work.value.taken.length > 0))
function start(w: Work) { past.value = []; future.value = []; picked.value = null; error.value = ''; said.value = ''; work.value = w }
const leave = () => !dirty.value || confirm('Le modifiche non salvate a questo albero andranno perse. Continuare?')
const open = (s: SavedAtlas) => { if (s.id !== work.value.id && leave()) start({ id: s.id, name: s.name, taken: [...s.taken], picks: { ...s.picks } }) }

// ---- the atlas: in PoE 2 each league has a tree of its own
const which = ref('atlas')
const tree = computed(() => data.data.value?.trees.find(t => t.id === which.value) ?? data.data.value?.trees[0] ?? null)
const graphs = computed(() => new Map((data.data.value?.trees ?? []).map(t => [t.id, graphOf(t)])))
const graph = computed(() => graphs.value.get(tree.value?.id ?? '')!)
const ownerOf = computed(() => new Map((data.data.value?.trees ?? []).flatMap(t => t.nodes.map(n => [n.id, t.id] as const))))
const nodeOf = (id: number) => graphs.value.get(ownerOf.value.get(id) ?? '')?.byId.get(id)
const has = computed(() => new Set(work.value.taken))
const mine = computed(() => work.value.taken.filter(id => ownerOf.value.get(id) === tree.value?.id))
const spent = (treeId: string, taken = work.value.taken) => graphs.value.get(treeId)!.points(taken.filter(id => ownerOf.value.get(id) === treeId))
/** The points of a whole saved tree: the free nodes of PoE 2 do not count. */
const total = (taken: number[]) => (data.data.value?.trees ?? []).reduce((n, t) => n + spent(t.id, taken), 0)
const used = computed(() => (tree.value ? spent(tree.value.id) : 0))
const over = computed(() => (tree.value ? Math.max(0, used.value - tree.value.points) : 0))
const points = (n: number) => `${n} ${n === 1 ? 'punto' : 'punti'}`
/** What this league no longer has goes away, and it is said. */
watch([data.data, () => work.value.id, saved], () => {
  if (!data.data.value || !work.value.taken.length) return
  const good = new Set(data.data.value.trees.flatMap(t => [...graphs.value.get(t.id)!.reached(work.value.taken)])), taken = work.value.taken.filter(id => good.has(id)), lost = work.value.taken.length - taken.length
  if (lost) { work.value = { ...work.value, taken }; said.value = `${lost} ${lost === 1 ? 'nodo non esiste' : 'nodi non esistono'} più nell'albero di adesso, o non ci si arriva: ${lost === 1 ? 'l\'ho tolto' : 'li ho tolti'}. Controlla e salva.` }
})
watch([() => props.wanted, saved], () => { const s = saved.value?.find(x => x.id === props.wanted); if (s && opened !== props.wanted) { opened = props.wanted; open(s) } })
let opened: number | null = null

// ---- taking and giving back
const asks = (n: TreeNode) => !!n.options || !!n.asks
const way = (id: number) => graph.value.way(mine.value, id) ?? []
const falls = (id: number) => graph.value.falls(mine.value, id)
function toggle(id: number, value?: number | string) {
  if (has.value.has(id)) { const gone = new Set(falls(id)); set({ taken: work.value.taken.filter(x => !gone.has(x)), picks: Object.fromEntries(Object.entries(work.value.picks).filter(([k]) => !gone.has(Number(k)))) }) }
  else set({ taken: [...work.value.taken, ...way(id)], ...(value !== undefined ? { picks: { ...work.value.picks, [id]: value } } : {}) })
}
const looked = ref<number | null>(null), picked = ref<number | null>(null)
const card = computed(() => (picked.value ? graph.value?.byId.get(picked.value) ?? null : null))
const change = computed(() => { const id = looked.value ?? picked.value; return !id || !graph.value?.byId.has(id) ? { add: [], drop: [] } : has.value.has(id) ? { add: [] as number[], drop: falls(id) } : { add: way(id), drop: [] as number[] } })
const cost = computed(() => graph.value.points(change.value.add) + graph.value.points(change.value.drop))
function pick(id: number, touch: boolean) {
  const n = graph.value.byId.get(id)!
  looked.value = null
  if (touch || asks(n)) picked.value = id
  else { picked.value = null; toggle(id) }
}
const doPicked = (value?: number | string) => { const id = picked.value!; if (has.value.has(id) && value !== undefined) set({ picks: { ...work.value.picks, [id]: value } }); else { toggle(id, value); picked.value = null } }
/** PoE 2: what can be chosen is looked up for the node being looked at */
const choice = useAsk(() => [picked.value], signal => (card.value?.asks ? api<AtlasChoice>(`/atlas/choice?game=${props.game}&node=${card.value.id}`, undefined, { signal }) : Promise.resolve(null)), () => picked.value)
const options = computed(() => card.value?.options ?? choice.data.value?.options ?? [])
const tell = (n: TreeNode) => told(n, work.value.picks)
const own = computed(() => Object.fromEntries(mine.value.map(id => graph.value.byId.get(id)!).filter(n => n && asks(n)).map(n => [n.id, { name: n.name, lines: tell(n) }])))
const undecided = computed(() => work.value.taken.map(nodeOf).filter((n): n is TreeNode => !!n && asks(n) && work.value.picks[n.id] === undefined))

// ---- search
const map = useTemplateRef('map')
const { query, words, says, found, listed } = useNodeSearch(() => tree.value?.nodes.filter(n => n.type !== 'ClassStart') ?? [], n => ({ name: n.name, lines: [...n.lines ?? [], n.topic ?? '', ...n.options?.flatMap(o => o.lines) ?? []] }))
function show(id: number) {
  const t = ownerOf.value.get(id)
  if (t && t !== tree.value?.id) which.value = t
  void nextTick(() => { picked.value = id; map.value?.bring(); map.value?.fit([id], 1) })
}
watch(which, () => { picked.value = null; looked.value = null })

// ---- what it all gives
const sight = ref<'total' | 'order'>('total')
const REST = 'Mappe e percorso'
const given = computed(() => {
  const by = new Map<string, string[]>()
  for (const id of work.value.taken) { const n = nodeOf(id); if (n) by.set(n.topic ?? REST, [...by.get(n.topic ?? REST) ?? [], ...tell(n)]) }
  return [...by].map(([topic, lines]) => ({ topic, lines: bonuses(lines).filter(l => says(`${topic} ${l.text}`)) })).filter(t => t.lines.length).sort((a, b) => Number(a.topic === REST) - Number(b.topic === REST) || a.topic.localeCompare(b.topic))
})
/** the nodes that matter in the order they were taken, with the points spent up to each */
const ordered = computed(() => {
  const at = new Map<string, number>()
  return work.value.taken.flatMap(id => {
    const n = nodeOf(id), t = ownerOf.value.get(id) ?? ''
    if (!n) return []
    at.set(t, (at.get(t) ?? 0) + (n.free ? 0 : 1))
    return n.type === 'Normal' || n.type === 'Socket' ? [] : [{ n, at: at.get(t)!, tree: data.data.value!.trees.length > 1 && t !== 'atlas' ? t : '', lines: tell(n) }]
  }).filter(x => says([x.n.name, ...x.lines].join(' ')))
})

// ---- the trees kept
const usersOf = (id: number) => props.strategies.filter(s => s.atlas === id).map(s => ({ s, rate: farmStats(s.sessions, props.league) }))
const save = (copy = false) => run(async () => {
  const name = work.value.name.trim() || `Albero ${(saved.value?.length ?? 0) + 1}`
  const { id } = await api<{ id: number }>('/atlas/saved', { game: props.game, id: copy ? undefined : work.value.id ?? undefined, name: copy ? `${name} (copia)` : name, taken: work.value.taken, picks: work.value.picks })
  await load()
  work.value = { ...work.value, id, name: saved.value!.find(s => s.id === id)!.name }
  said.value = copy ? 'Copia salvata: ora stai modificando quella.' : 'Albero salvato.'
  emit('changed')
})
const drop = (s: SavedAtlas) => { if (confirm(`Eliminare l'albero «${s.name}»? Non si può annullare.`)) void run(async () => { await api('/atlas/delete', { id: s.id }); if (work.value.id === s.id) start(blank()); await load(); emit('changed') }) }
const revert = () => { const s = base.value; set(s ? { name: s.name, taken: [...s.taken], picks: { ...s.picks } } : { taken: [], picks: {} }) }
void run(load)

const link = ref(''), copied = ref(false)
const official = computed(() => (props.game === 'poe1' && work.value.taken.length ? atlasLink(work.value.taken, work.value.picks) : ''))
function read() {
  try {
    const r = readAtlasLink(link.value), g = graphs.value.get('atlas')!, good = [...g.reached(r.taken)], lost = r.taken.filter(id => !good.includes(id) && id !== tree.value!.start).length
    if (!good.length) throw new Error('Il link non contiene nodi dell\'atlas di questa lega.')
    if (!leave()) return
    start({ id: null, name: '', taken: good, picks: r.picks })
    link.value = ''; error.value = ''
    said.value = `Letti ${points(good.length)}${lost ? `; ${lost} non esistono più nell'albero di adesso` : ''}. Dagli un nome e salvalo.`
  } catch (e) { error.value = (e as Error).message }
}
async function copy() { try { await navigator.clipboard.writeText(official.value); copied.value = true; setTimeout(() => { copied.value = false }, 2500) } catch { error.value = 'Il browser non permette di copiare: apri il link e copialo dalla barra degli indirizzi.' } }
const onKey = (e: KeyboardEvent) => {
  if (!(e.ctrlKey || e.metaKey) || (e.target as HTMLElement).closest('input, textarea, select')) return
  const k = e.key.toLowerCase()
  if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo() } else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); redo() }
}
const PANELS = [{ id: 'map', title: 'Atlas', w: 8 }, { id: 'mine', title: 'I tuoi alberi', w: 4 }, { id: 'gives', title: 'Cosa ti dà', w: 4 }]
</script>

<template>
  <Board id="atlas" :panels="PANELS" @keydown="onKey">
    <template #map-tools><span v-if="tree" class="muted small nowrap" :class="{ warn: over }">{{ used }} punti su {{ tree.points }}</span></template>
    <template #map>
      <p v-if="data.error.value" class="notice" role="alert">{{ data.error.value }}</p>
      <div v-else-if="tree && graph" class="stack tight">
        <div v-if="data.data.value!.trees.length > 1" class="segmented trees" role="group" aria-label="Quale albero"><button v-for="t in data.data.value!.trees" :key="t.id" :aria-pressed="t.id === tree.id" @click="which = t.id">{{ t.name }} <span v-if="spent(t.id)" class="muted small">{{ spent(t.id) }}</span></button></div>
        <div class="bar">
          <input v-model="query" type="search" placeholder="Cerca un nodo o un effetto" aria-label="Cerca nell'atlas" />
          <span class="row hist"><button :disabled="!past.length" @click="undo">Annulla</button><button :disabled="!future.length" @click="redo">Ripeti</button></span>
        </div>
        <p v-if="words.length" class="small muted hits">{{ found.length ? `${found.length} ${found.length === 1 ? 'nodo' : 'nodi'}` : 'Nessun nodo con queste parole.' }} <button v-for="n in listed" :key="n.id" class="tag" @click="show(n.id)">{{ n.name }}</button></p>
        <div class="frame"><TreeMap
          ref="map" :tree="tree" label="Albero dell'atlas: clicca un nodo per prenderlo o toglierlo" :taken="mine" :own="own" :start="{ id: tree.start, name: tree.name }" :regions="tree.regions" :found="found"
          :add="change.add" :drop="change.drop" :focus="picked" @pick="pick" @hover="id => { if (!picked) looked = id }"
        ><template #tip="{ node }">
          <div class="small effect"><p v-if="asks(node)">Clicca per scegliere{{ node.options ? `: ${node.options.map(o => o.lines.join(' ')).join(' / ')}` : ' il bonus' }}.</p><p v-else>{{ has.has(node.id) ? `Clicca per toglierlo: liberi ${points(cost)}` : node.free ? 'Clicca per prenderlo: non costa punti' : `Clicca per prenderlo: ${points(cost)}` }}</p></div>
        </template></TreeMap>
          <div v-if="card" class="cardbox" role="group" :aria-label="card.name">
            <div class="row spread top"><p><b>{{ card.name }}</b> <span class="muted small">{{ has.has(card.id) ? 'preso' : points(cost) }}</span></p><button class="quiet" aria-label="Chiudi" @click="picked = null">✕</button></div>
            <p v-if="card.lines?.length" class="small mods"><span v-for="l in card.lines" :key="l">{{ l }}</span></p>
            <p v-for="n in choice.data.value?.needs" :key="n" class="muted small">{{ n }}</p>
            <template v-if="asks(card)">
              <p v-if="choice.loading.value" class="muted small" role="status">Cerco cosa si può scegliere…</p>
              <ul v-else-if="options.length" class="list"><li v-for="o in options" :key="o.value"><button class="line" :aria-pressed="work.picks[card.id] === o.value" @click="doPicked(o.value)"><span class="small mods"><span v-for="l in o.lines" :key="l">{{ l }}</span></span><span v-if="work.picks[card.id] === o.value" class="up small">scelto</span></button></li></ul>
              <p v-else class="muted small">Non riesco a leggere cosa si può scegliere: decidilo nel gioco.</p>
              <p v-if="card.asks && options.length" class="muted small">Scelte da <a :href="choice.data.value!.source" target="_blank" rel="noopener noreferrer">poe2db</a>.</p>
            </template>
            <div v-if="!options.length || has.has(card.id)" class="row"><button class="primary" @click="doPicked()">{{ has.has(card.id) ? `Togli${cost > 1 ? ` e libera ${points(cost)}` : ''}` : card.free ? 'Prendi, non costa punti' : `Prendi per ${points(cost)}` }}</button></div>
          </div>
        </div>
        <p v-if="over" class="notice small">Hai preso {{ points(over) }} in più di quelli che l'atlas concede.</p>
        <p v-if="undecided.length" class="hits muted small">Da decidere: <button v-for="n in undecided.slice(0, 6)" :key="n.id" class="tag" @click="show(n.id)">{{ n.name }}</button></p>
        <p class="muted small">Dati di {{ game === 'poe1' ? 'pathofexile.com' : 'RePoE, dai file di gioco' }}, letti il {{ when(data.data.value!.readAt) }}.</p>
      </div>
      <Wait v-else :rows="1" card>Leggo l'albero dell'atlas…</Wait>
    </template>

    <template #mine-tools><button :disabled="!work.id && !work.taken.length" @click="leave() && start(blank())">Nuovo</button></template>
    <template #mine>
      <div class="stack">
        <p v-if="error" class="notice" role="alert">{{ error }}</p>
        <p v-if="said" class="notice small" role="status">{{ said }}</p>
        <form class="stack tight" @submit.prevent="save()">
          <label>{{ work.id ? 'Stai modificando' : 'Albero nuovo' }} <input :value="work.name" maxlength="80" placeholder="Es. Ritual e Threads" @input="work = { ...work, name: ($event.target as HTMLInputElement).value }" /></label>
          <div class="row"><button class="primary" :disabled="busy || !dirty">{{ dirty || !work.id ? 'Salva' : 'Salvato' }}</button><button v-if="work.id" type="button" :disabled="busy" @click="save(true)">Salva come copia</button><button v-if="dirty" type="button" class="quiet" @click="revert">{{ work.id ? 'Torna al salvato' : 'Svuota' }}</button></div>
        </form>
        <ul v-if="saved?.length" class="list"><li v-for="s in saved" :key="s.id" class="kept">
          <button class="line" :aria-pressed="work.id === s.id" @click="open(s)"><span><b>{{ s.name }}</b><span class="muted small block">{{ points(total(s.taken)) }}{{ s.league === league ? '' : `, di ${leagueName(s.league)}` }}</span><span v-for="u in usersOf(s.id)" :key="u.s.id" class="muted small block">{{ u.s.name }}{{ u.rate ? `: ${num(u.rate.perHour)} div/ora${u.rate.past ? ' nelle leghe passate' : ''}` : ', nessuna sessione' }}</span></span></button>
          <button class="quiet" :aria-label="`Elimina ${s.name}`" @click="drop(s)">✕</button>
        </li></ul>
        <p v-if="saved?.length" class="muted small">Collega un albero a una strategia da <a :href="`#${game}/farming`">Strategie</a>, con «Modifica»: qui vedi quanto rende.</p>
        <template v-if="game === 'poe1'">
          <form class="stack tight" @submit.prevent="read"><label>Importa dal sito ufficiale <input v-model="link" placeholder="https://www.pathofexile.com/fullscreen-atlas-skill-tree/…" required /></label><div class="row"><button :disabled="!tree">Leggi il link</button></div></form>
          <p v-if="official" class="row small"><a :href="official" target="_blank" rel="noopener noreferrer">Apri sul sito ufficiale</a><button class="quiet" @click="copy">{{ copied ? 'Link copiato' : 'Copia il link' }}</button></p>
        </template>
      </div>
    </template>

    <template #gives-tools><div class="segmented" role="group" aria-label="Come vedere i bonus"><button :aria-pressed="sight === 'total'" @click="sight = 'total'">Totale</button><button :aria-pressed="sight === 'order'" @click="sight = 'order'">In ordine</button></div></template>
    <template #gives>
      <p v-if="!work.taken.length" class="empty">Prendi qualche nodo: qui trovi i bonus sommati per tema e l'ordine in cui li hai presi.</p>
      <p v-else-if="words.length && !(sight === 'total' ? given : ordered).length" class="empty">Niente di quello che hai preso parla di «{{ query }}».</p>
      <div v-else-if="sight === 'total'" class="stack">
        <p v-if="words.length" class="muted small">Solo ciò che parla di «{{ query }}».</p>
        <section v-for="t in given" :key="t.topic"><h3>{{ t.topic }}</h3><p v-for="l in t.lines" :key="l.text" class="small gift">{{ l.text }}<span v-if="l.times > 1" class="muted"> da {{ l.times }} nodi</span></p></section>
      </div>
      <ol v-else class="list"><li v-for="x in ordered" :key="x.n.id"><button class="line" @click="show(x.n.id)"><span><b>{{ x.n.name }}</b><span class="small mods"><span v-for="l in x.lines" :key="l">{{ l }}</span></span></span><span class="muted small nowrap">{{ x.tree }} {{ x.at }}°</span></button></li></ol>
    </template>
  </Board>
</template>

<style scoped>
h3 { margin: 0 0 .25rem; font: 600 .95rem/1.3 var(--display); } .gift { margin: 0; padding: .2rem 0; color: #a9b4f5; } .gift .muted { color: var(--muted); }
.kept { display: flex; align-items: center; gap: .3rem; } .kept .line { flex: 1; min-width: 0; } .line[aria-pressed='true'] { box-shadow: inset 2px 0 var(--accent); background: var(--raised); }
.trees { max-width: 100%; overflow-x: auto; } form input { width: 100%; }
</style>
<style scoped src="../ui/tree.css"></style>
