<script setup lang="ts">
import { computed, onActivated, ref } from 'vue'
import type { AppState, Game, GameState, LeagueDiff, Strategy } from '../../shared/types.ts'
import { api, when } from '../lib.ts'
import Board from '../ui/Board.vue'
import { SIZE, stage } from '../ui/engine.ts'

const props = defineProps<{ game: Game; state: GameState; app: AppState }>()
const emit = defineEmits<{ changed: [] }>()
const cfg = computed(() => props.state.config)
const league = computed(() => cfg.value.leagues.find(l => l.id === cfg.value.current)!)
const strategies = ref<Strategy[]>([])
const diff = ref<LeagueDiff | null>(null)
const error = ref('')
const busy = ref(false)
const patch = ref('')

async function run(f: () => Promise<unknown>) {
  busy.value = true
  try { await f(); error.value = ''; emit('changed') } catch (e) { error.value = (e as Error).message } finally { busy.value = false }
}
onActivated(async () => {
  try { [strategies.value, diff.value] = await Promise.all([api<Strategy[]>(`/strategies?game=${props.game}`), api<LeagueDiff>(`/diff?game=${props.game}`)]) } catch (e) { error.value = (e as Error).message }
})

const stale = computed(() => strategies.value.filter(s => !s.archived && s.checkedLeague !== cfg.value.current))
const date = (s: string) => new Date(s).toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' })
/** Something published before the league began may miss its new items. */
const older = (d?: string | null) => !d || Date.parse(d) < Date.parse(league.value.start)
const checks = computed(() => [
  {
    name: 'Prezzi', ok: !props.app.syncError && !!props.state.lastHour,
    text: props.app.syncError ? `Ultimo aggiornamento non riuscito: ${props.app.syncError}` : `${props.state.hoursStored} ore salvate${props.state.hoursMissing ? `, ${props.state.hoursMissing} da scaricare` : ''}. Si aggiornano da soli.`,
  },
  {
    name: 'Nomi e basi degli item', ok: !!props.state.gameData && (!league.value.patch || props.state.gameData.version.startsWith(league.value.patch)),
    text: props.state.gameData ? `Versione di gioco ${props.state.gameData.version}, scaricata il ${date(props.state.gameData.fetchedAt)}. Si aggiornano da soli.` : 'Non ancora scaricati.',
  },
  {
    name: 'Lettore di item', ok: !older(props.state.parser?.date),
    text: props.state.parser ? `Versione del ${date(props.state.parser.date)}. ${older(props.state.parser.date) ? 'È precedente alla lega: aggiornalo con npm run vendor.' : 'Successiva all\'inizio della lega.'}` : 'Mancante: esegui npm run vendor.',
  },
  {
    name: 'Motore di Path of Building', ok: !!props.state.engine && !props.app.engineUpdate.errors[props.game] && !older(props.state.engine.date) && !props.state.engineNewer, engine: true,
    text: stage(props.app.engineUpdate, props.game, !props.state.engine)?.text
      ?? props.app.engineUpdate.errors[props.game] ?? (props.state.engine ? `Versione ${props.state.engine.version} del ${date(props.state.engine.date)}. Serve a Build e Crafting.${props.state.engine.from ? ` Copiato da quello che hai in ${props.state.engine.from}.` : ''}${props.state.engineNewer ? ` È uscita la ${props.state.engineNewer}: aggiornalo per avere i nodi e i mod dell'ultima patch.` : older(props.state.engine.date) ? ' È precedente alla lega: aggiornalo.' : ''}` : `Non ancora installato. Serve a Build, Item e Crafting e occupa circa ${SIZE[props.game].disk} MB.`),
  },
  {
    name: 'Strategie di farming', ok: !stale.value.length,
    text: stale.value.length ? `Da ricontrollare: ${stale.value.map(s => s.name).join(', ')}.` : 'Tutte verificate in questa lega.',
  },
  {
    name: 'Regole GGG', ok: !older(props.app.policyCheckedOn),
    text: `Ricontrollate il ${date(props.app.policyCheckedOn)}.`, link: 'https://www.pathofexile.com/developer/docs',
  },
])
const PANELS = [{ id: 'checks', title: 'Cosa è aggiornato', w: 7 }, { id: 'diff', title: 'Cosa è cambiato dalla lega scorsa', w: 5 }, { id: 'past', title: 'Leghe nello storico', w: 5 }]
</script>

<template>
  <p v-if="error" class="notice" role="alert">{{ error }}</p>
  <section v-if="state.unknownLeagues.length" class="card stack">
    <h2>Lega nuova nei dati GGG</h2>
    <p>{{ state.unknownLeagues[0].id }}, vista la prima volta il {{ when(state.unknownLeagues[0].firstSeen) }}. Aggiungendola diventa la lega attuale e {{ league.name }} passa allo storico.</p>
    <form class="row" @submit.prevent="run(() => api('/leagues', { game, id: state.unknownLeagues[0].id, patch }))">
      <label>Patch <input v-model="patch" placeholder="Es. 3.31" /></label>
      <button class="primary" :disabled="busy">Rendila la lega attuale</button>
    </form>
  </section>
  <Board id="league" :panels="PANELS">
    <template #checks-tools><button :disabled="busy" @click="run(() => api('/refresh', {}))">{{ busy ? 'Controllo…' : 'Controlla ora' }}</button></template>
    <template #checks>
      <ul>
        <li v-for="c in checks" :key="c.name">
          <span class="mark" :class="c.ok ? 'up' : 'warn'">{{ c.ok ? '✓ A posto' : '! Da vedere' }}</span>
          <div><h3>{{ c.name }}</h3><p class="muted">{{ c.text }} <a v-if="c.link" :href="c.link" target="_blank" rel="noopener noreferrer">Apri le regole</a></p>
            <button v-if="c.engine" class="engine" :disabled="busy || app.engineUpdate.queue.includes(game)" @click="run(() => api('/engine/update', { game }))">{{ app.engineUpdate.queue.includes(game) ? 'Scarico…' : app.engineUpdate.errors[game] ? 'Riprova' : state.engine ? 'Cerca aggiornamenti' : 'Installa' }}</button></div>
        </li>
      </ul>
    </template>
    <template #diff>
      <p v-if="!diff?.previous" class="empty">Serve lo storico di almeno una lega passata.</p>
      <div v-else class="stack">
        <p class="muted">Rispetto a {{ diff.previous.name }}: confronto tra gli item scambiati sul currency exchange. Unici e rari non passano di lì.<template v-if="state.day < 8"> Nei primi giorni di lega l'elenco è provvisorio.</template></p>
        <details v-for="d in [{ t: 'Spariti', l: diff.gone }, { t: 'Nuovi', l: diff.added }]" :key="d.t">
          <summary>{{ d.t }}: {{ d.l.length }} item</summary>
          <ul class="names"><li v-for="i in d.l" :key="i.id">{{ i.name }}</li></ul>
        </details>
      </div>
    </template>
    <template #past>
      <table>
        <thead><tr><th>Lega</th><th>Patch</th><th>Inizio</th></tr></thead>
        <tbody><tr v-for="l in [...cfg.leagues].reverse()" :key="l.id"><td>{{ l.name }}<span v-if="l.id === cfg.current" class="muted">, attuale</span></td><td>{{ l.patch ?? '–' }}</td><td>{{ date(l.start) }}</td></tr></tbody>
      </table>
    </template>
  </Board>
</template>

<style scoped>
ul { list-style: none; margin: 0; padding: 0; } li:first-child { border-top: 0; }
li { display: grid; grid-template-columns: 6.5rem minmax(0, 1fr); gap: .8rem; padding: .8rem 0; border-top: 1px solid var(--line); }
.mark { font-size: .9rem; white-space: nowrap; } .warn { color: var(--warn); }
summary { cursor: pointer; }
.engine { margin-top: .5rem; }
.names { columns: 14rem; margin-top: .6rem; } .names li { display: block; border: 0; padding: .1rem 0; break-inside: avoid; }
</style>
