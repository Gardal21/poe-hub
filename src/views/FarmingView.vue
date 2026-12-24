<script setup lang="ts">
import { computed, onActivated, onUnmounted, reactive, ref, shallowRef } from 'vue'
import type { AppState, Entry, Game, GameState, LeagueDiff, Market, SavedAtlas, Strategy } from '../../shared/types.ts'
import AtlasTab from '../farming/AtlasTab.vue'
import { api, farmStats, num, tone, when } from '../lib.ts'
import Board from '../ui/Board.vue'

const props = defineProps<{ game: Game; state: GameState; app: AppState; sub: string }>()
const cfg = props.state.config
const leagueName = (id: string) => cfg.leagues.find(l => l.id === id)?.name ?? id

const strategies = ref<Strategy[]>([])
const trees = ref<SavedAtlas[]>([])
/** "atlas", or "atlas-3" to open one of the saved trees */
const atlas = computed(() => props.sub.startsWith('atlas'))
const treeOf = (s: Strategy) => trees.value.find(t => t.id === s.atlas)
const market = shallowRef<Market | null>(null)
const gone = ref(new Set<string>())
const error = ref('')
const openId = ref<number | null>(null)
const showArchived = ref(false)

async function run(f: () => Promise<unknown>) {
  try { await f(); error.value = '' } catch (e) { error.value = (e as Error).message }
}
const load = async () => { [strategies.value, trees.value] = await Promise.all([api<Strategy[]>(`/strategies?game=${props.game}`), api<SavedAtlas[]>(`/atlas/saved?game=${props.game}`)]) }
onActivated(() => run(async () => { 
  const [m, d] = await Promise.all([api<Market>(`/market?game=${props.game}`), api<LeagueDiff>(`/diff?game=${props.game}`), load()])
  market.value = m
  gone.value = new Set(d.gone.map(i => i.id))
}))
/** Items a strategy relied on that this league no longer trades. */
const lost = (s: Strategy) => [...new Set(s.sessions.flatMap(x => x.entries).filter(e => e.item && gone.value.has(e.item)).map(e => e.name))]

const ranked = computed(() => strategies.value.filter(s => s.archived === showArchived.value)
  .map(s => ({ s, stats: farmStats(s.sessions, cfg.current) }))
  .sort((a, b) => Number(a.stats?.past ?? 1) - Number(b.stats?.past ?? 1) || (b.stats?.perHour ?? -Infinity) - (a.stats?.perHour ?? -Infinity)))
const open = computed(() => ranked.value.find(r => r.s.id === openId.value) ?? null)
const archivedCount = computed(() => strategies.value.filter(s => s.archived).length)

// --- strategy form
const form = reactive({ on: false, id: 0, name: '', notes: '', link: '', atlas: null as number | null })
const edit = (s?: Strategy) => Object.assign(form, { on: true, id: s?.id ?? 0, name: s?.name ?? '', notes: s?.notes ?? '', link: s?.link ?? '', atlas: s?.atlas ?? null })
const saveStrategy = () => run(async () => {
  const { id } = await api<{ id: number }>('/strategies', { game: props.game, id: form.id || undefined, name: form.name, notes: form.notes, link: form.link, atlas: form.atlas, archived: strategies.value.find(s => s.id === form.id)?.archived })
  form.on = false
  openId.value = id
  await load()
})
const patch = (s: Strategy, extra: object) => run(async () => { await api('/strategies', { ...s, sessions: undefined, ...extra }); await load() })
const del = (what: 'strategies' | 'sessions', id: number, text: string) => { if (confirm(text)) void run(async () => { await api(`/${what}/delete`, { id }); await load() }) }

// --- session form
type Row = { kind: Entry['kind']; name: string; qty: number | null; price: number | null; unit: 'base' | 'div' }
const blank = (kind: Entry['kind']): Row => ({ kind, name: '', qty: null, price: null, unit: 'base' })
const session = reactive({ minutes: null as number | null, maps: null as number | null, note: '', rows: [blank('cost'), blank('loot')] as Row[] })
const byName = computed(() => new Map([[cfg.base.label === 'chaos' ? 'Chaos Orb' : 'Exalted Orb', { id: cfg.base.id, price: 1 }], ...(market.value?.rows ?? []).map(r => [r.name, r] as [string, { id: string; price: number }])]))
const div = computed(() => market.value?.divPrice ?? null)
function onName(r: Row) {
  const hit = byName.value.get(r.name)
  if (hit) { r.unit = 'base'; r.price = Number(hit.price.toPrecision(4)) }
}
const inBase = (r: Row) => (r.price ?? 0) * (r.unit === 'div' ? div.value ?? 0 : 1)
const filled = computed(() => session.rows.filter(r => r.name.trim() && r.qty))
const preview = computed(() => {
  const sum = (k: string) => filled.value.filter(r => r.kind === k).reduce((t, r) => t + (r.qty ?? 0) * inBase(r), 0)
  const profit = div.value ? (sum('loot') - sum('cost')) / div.value : 0
  return { profit, perHour: session.minutes ? profit / (session.minutes / 60) : null }
})
const saveSession = (s: Strategy) => run(async () => {
  const noPrice = filled.value.find(r => r.price === null)
  if (noPrice) throw new Error(`Manca il prezzo di ${noPrice.name}.`)
  await api('/sessions', {
    game: props.game, strategyId: s.id, minutes: session.minutes, maps: session.maps ?? 0, note: session.note,
    entries: filled.value.map(r => ({ kind: r.kind, item: byName.value.get(r.name)?.id ?? null, name: r.name, qty: r.qty, unit: inBase(r) })),
  })
  Object.assign(session, { minutes: null, maps: null, note: '', rows: [blank('cost'), blank('loot')] })
  stop()
  await load()
})

// --- timer: kept in the browser so it survives a reload
const KEY = `timer-${props.game}`
const startedAt = ref(Number(localStorage.getItem(KEY)) || 0)
const now = ref(Date.now())
const tick = window.setInterval(() => { now.value = Date.now() }, 1000)
onUnmounted(() => clearInterval(tick))
const elapsed = computed(() => { const s = Math.max(0, Math.floor((now.value - startedAt.value) / 1000)); return [s / 3600, (s / 60) % 60, s % 60].map(n => String(Math.floor(n)).padStart(2, '0')).join(':') })
function start() { now.value = startedAt.value = Date.now(); localStorage.setItem(KEY, String(startedAt.value)) }
function stop(fill = false) {
  if (fill && startedAt.value) session.minutes = Math.max(1, Math.round((Date.now() - startedAt.value) / 60000))
  startedAt.value = 0
  localStorage.removeItem(KEY)
}
const most = computed(() => Math.max(.001, ...ranked.value.map(r => r.stats?.perHour ?? 0)))
const PANELS = computed(() => [{ id: 'list', title: 'Le tue strategie', w: 5 }, { id: 'one', title: open.value?.s.name ?? 'Strategia', w: 7 }, { id: 'record', title: 'Registra una sessione', w: 7 }, { id: 'sessions', title: 'Sessioni', w: 12 }].filter(p => open.value || p.id === 'list' || p.id === 'one'))
</script>

<template>
  <p v-if="error" class="notice" role="alert">{{ error }}</p>
  <div class="parts"><nav class="segmented" aria-label="Parti del farming"><a :href="`#${game}/farming`" :aria-current="atlas ? undefined : 'page'">Strategie</a><a :href="`#${game}/farming/atlas`" :aria-current="atlas ? 'page' : undefined">Albero dell'atlas</a></nav></div>
  <AtlasTab v-if="atlas" :game="game" :league="cfg.current" :league-name="leagueName" :strategies="strategies" :wanted="Number(sub.split('-')[1]) || null" @changed="run(load)" />
  <Board v-else id="farming" :panels="PANELS">
    <template #list-tools><button class="primary" @click="edit()">Nuova strategia</button></template>
    <template #list><div class="stack">
      <form v-if="form.on" class="stack form" @submit.prevent="saveStrategy">
        <label>Nome <input v-model="form.name" required maxlength="80" placeholder="Es. Essenze con Crystal Resonance" /></label>
        <label>Atlante, mappe, appunti <textarea v-model="form.notes" rows="4" /></label>
        <label>Albero dell'atlas <select v-model="form.atlas"><option :value="null">Nessuno</option><option v-for="t in trees" :key="t.id" :value="t.id">{{ t.name }}</option></select></label>
        <p v-if="!trees.length" class="muted small">Per sceglierne uno, prima salvalo in <a :href="`#${game}/farming/atlas`">Albero dell'atlas</a>.</p>
        <label>Link a una guida <input v-model="form.link" type="url" placeholder="https://" /></label>
        <div class="row"><button class="primary">Salva strategia</button><button type="button" class="quiet" @click="form.on = false">Annulla</button></div>
      </form>
      <p v-if="!ranked.length && !form.on" class="empty">{{ showArchived ? 'Nessuna strategia archiviata.' : 'Crea la prima strategia, poi registra le sessioni: l\'hub calcola quanti divine all\'ora ti rende davvero.' }}</p>
      <ul v-else class="list">
        <li v-for="{ s, stats } in ranked" :key="s.id">
          <button :aria-pressed="openId === s.id" @click="openId = s.id">
            <span><b>{{ s.name }}</b><span class="muted small">{{ stats ? `${stats.sessions} ${stats.sessions === 1 ? 'sessione' : 'sessioni'}, ${num(stats.hours)} ore${stats.past ? ', leghe passate' : ''}` : 'Nessuna sessione' }}</span><span v-if="stats" class="meter"><i :style="{ width: `${(Math.max(0, stats.perHour) / most) * 100}%` }" /></span></span>
            <span v-if="stats" class="rate" :class="stats.past ? 'muted' : tone(stats.perHour)">{{ num(stats.perHour) }} <small class="muted">div/ora</small></span>
          </button>
        </li>
      </ul>
      <button v-if="archivedCount || showArchived" class="quiet" @click="showArchived = !showArchived">{{ showArchived ? 'Torna alle attive' : `Archiviate (${archivedCount})` }}</button>
    </div></template>

    <template #one>
      <p v-if="!open" class="empty">{{ ranked.length ? 'Scegli una strategia per vedere i risultati e registrare una sessione.' : 'Qui vedrai quanto rende la strategia che scegli.' }}</p>
      <div v-else class="stack">
          <div class="row">
            <button class="quiet" @click="edit(open.s)">Modifica</button>
            <button class="quiet" @click="patch(open.s, { archived: !open.s.archived })">{{ open.s.archived ? 'Ripristina' : 'Archivia' }}</button>
            <button class="quiet" @click="del('strategies', open.s.id, `Eliminare «${open.s.name}» e le sue ${open.s.sessions.length} sessioni? Non si può annullare.`)">Elimina</button>
          </div>
        <div v-if="open.s.checkedLeague !== cfg.current" class="notice row spread">
          <span>Verificata l'ultima volta in {{ leagueName(open.s.checkedLeague) }}. Funziona ancora in {{ leagueName(cfg.current) }}?</span>
          <button @click="patch(open.s, { confirm: true })">Sì, è ancora valida</button>
        </div>
        <p v-if="lost(open.s).length" class="notice">Usa item che in {{ leagueName(cfg.current) }} non si scambiano più: {{ lost(open.s).join(', ') }}.</p>
        <dl v-if="open.stats" class="stats">
          <div><dt>Divine all'ora</dt><dd>{{ num(open.stats.perHour) }}</dd></div>
          <div v-if="open.stats.perMap !== null"><dt>Divine a mappa</dt><dd>{{ num(open.stats.perMap) }}</dd></div>
          <div><dt>Profitto totale</dt><dd>{{ num(open.stats.profit) }} <small class="muted">div</small></dd></div>
        </dl>
        <p v-if="open.stats && open.stats.hours < 5" class="muted small">Con meno di 5 ore registrate un singolo drop fortunato può falsare la media.</p>
        <p v-if="open.s.notes" class="notes">{{ open.s.notes }}</p>
        <p v-if="treeOf(open.s)"><a :href="`#${game}/farming/atlas-${open.s.atlas}`">Albero dell'atlas: {{ treeOf(open.s)!.name }}</a></p>
        <a v-if="open.s.link" :href="open.s.link" target="_blank" rel="noopener noreferrer">Apri la guida</a>
      </div>
    </template>

    <template #record-tools><span v-if="startedAt" class="num" role="timer">{{ elapsed }}</span><button v-if="!startedAt" type="button" @click="start">Avvia timer</button><button v-else type="button" @click="stop(true)">Ferma e usa il tempo</button></template>
    <template #record>
      <form v-if="open" class="stack" @submit.prevent="saveSession(open.s)">
        <div class="row">
          <label>Minuti <input v-model.number="session.minutes" type="number" min="1" step="any" required class="n" /></label>
          <label>Mappe <input v-model.number="session.maps" type="number" min="0" class="n" /></label>
          <label class="grow">Nota <input v-model="session.note" /></label>
        </div>
        <datalist id="items"><option v-for="n in byName.keys()" :key="n" :value="n" /></datalist>
        <fieldset v-for="kind in (['cost', 'loot'] as const)" :key="kind">
          <legend>{{ kind === 'cost' ? 'Quanto hai speso' : 'Cosa hai ottenuto' }}</legend>
          <template v-for="(r, i) in session.rows" :key="i">
            <div v-if="r.kind === kind" class="entry">
              <input v-model="r.name" list="items" placeholder="Item" aria-label="Item" @change="onName(r)" />
              <input v-model.number="r.qty" type="number" min="0" step="any" placeholder="Quantità" aria-label="Quantità" />
              <input v-model.number="r.price" type="number" min="0" step="any" placeholder="Prezzo l'uno" aria-label="Prezzo l'uno" />
              <select v-model="r.unit" aria-label="Valuta"><option value="base">{{ cfg.base.label }}</option><option value="div">divine</option></select>
              <button type="button" class="quiet" aria-label="Togli riga" @click="session.rows.splice(i, 1)">✕</button>
            </div>
          </template>
          <button type="button" class="quiet" @click="session.rows.push(blank(kind))">+ Aggiungi riga</button>
        </fieldset>
        <p class="muted small">Gli item del currency exchange prendono il prezzo attuale. Per unici e rari scrivi tu nome e prezzo.</p>
        <div class="row spread">
          <p>Profitto: <b :class="tone(preview.profit)">{{ num(preview.profit) }} div</b><template v-if="preview.perHour !== null">, {{ num(preview.perHour) }} div/ora</template></p>
          <button class="primary">Salva sessione</button>
        </div>
      </form>
    </template>

    <template #sessions>
      <p v-if="!open?.s.sessions.length" class="empty">Ancora nessuna sessione per questa strategia.</p>
      <div v-else class="scroll">
        <table>
          <thead><tr><th>Sessione</th><th class="num">Durata</th><th class="num">Mappe</th><th class="num">Spesa</th><th class="num">Ricavo</th><th class="num">Div/ora</th><th /></tr></thead>
          <tbody>
            <tr v-for="x in open.s.sessions" :key="x.id">
              <td>{{ when(x.playedAt) }}<span class="muted small sub">{{ [x.league === cfg.current ? '' : leagueName(x.league), x.note].filter(Boolean).join(', ') }}</span></td>
              <td class="num">{{ num(x.minutes) }} min</td><td class="num">{{ x.maps || '–' }}</td>
              <td class="num">{{ num(x.cost / x.divPrice) }}</td><td class="num">{{ num(x.loot / x.divPrice) }}</td>
              <td class="num" :class="tone(x.loot - x.cost)">{{ num((x.loot - x.cost) / x.divPrice / (x.minutes / 60)) }}</td>
              <td class="num"><button class="quiet" aria-label="Elimina sessione" @click="del('sessions', x.id, 'Eliminare questa sessione? Non si può annullare.')">✕</button></td>
            </tr>
          </tbody>
        </table>
        <p class="muted small">Spesa e ricavo in divine, ai prezzi del momento in cui hai salvato.</p>
      </div>
    </template>
  </Board>
</template>

<style scoped>
.parts { margin-bottom: 1rem; }
.form { border-top: 1px solid var(--line); padding-top: 1rem; }
.list .meter { margin-top: .35rem; } .list button > span:first-child { flex: 1; }
.list button { width: 100%; display: flex; justify-content: space-between; align-items: center; gap: 1rem; text-align: left; white-space: normal; background: none; border: 0; border-top: 1px solid var(--line); border-radius: 0; padding: .7rem .5rem; }
.list button:hover, .list button[aria-pressed='true'] { background: var(--raised); }
.list button[aria-pressed='true'] { box-shadow: inset 2px 0 var(--accent); }
.list .small, .sub { display: block; }
.rate { font-size: 1.1rem; font-weight: 600; white-space: nowrap; }
.rate small { font-weight: 400; }
.notes { white-space: pre-wrap; max-width: 70ch; }
.n { width: 7rem; }
.grow { flex: 1 1 10rem; }
fieldset { border: 0; border-top: 1px solid var(--line); margin: 0; padding: .8rem 0 0; min-width: 0; }
legend { float: left; width: 100%; padding: 0 0 .5rem; font-weight: 500; }
legend + * { clear: both; }
.entry { display: grid; grid-template-columns: minmax(0, 2.4fr) minmax(0, 1fr) minmax(0, 1.2fr) auto auto; gap: .5rem; margin-bottom: .5rem; }
@media (max-width: 560px) { .entry { grid-template-columns: 1fr 1fr; } .entry input:first-child { grid-column: 1 / -1; } }
</style>
