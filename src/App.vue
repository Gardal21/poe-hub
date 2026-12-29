<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch, watchEffect } from 'vue'
import type { AppState, Game, Lang } from '../shared/types.ts'
import { api, waiting, when } from './lib.ts'
import FloatPane from './float/FloatPane.vue'
import { awaited, canPin, closePane, mayRead, openPane, pane, readCopied, taste } from './float/pane.ts'
import Icon from './ui/Icon.vue'
import { looksLikeItem } from './found.ts'
import { craftRequest, craftTimes, handed, looksLikeBuild } from './ui/request.ts'
import BuildView from './views/BuildView.vue'
import CraftView from './views/CraftView.vue'
import FarmingView from './views/FarmingView.vue'
import HomeView from './views/HomeView.vue'
import ItemView from './views/ItemView.vue'
import LeagueView from './views/LeagueView.vue'
import MarketView from './views/MarketView.vue'

const TABS = [
  { id: 'home', label: 'Home', view: HomeView },
  { id: 'build', label: 'Build', view: BuildView },
  { id: 'item', label: 'Item', view: ItemView },
  { id: 'crafting', label: 'Crafting', view: CraftView },
  { id: 'mercato', label: 'Mercato', view: MarketView },
  { id: 'farming', label: 'Farming', view: FarmingView },
  { id: 'lega', label: 'Lega', view: LeagueView },
]
const state = ref<AppState | null>(null)
const error = ref('')
const read = () => {
  const [g, t, sub] = location.hash.slice(1).split('/')
  const game = (g === 'poe1' || g === 'poe2' ? g : localStorage.getItem('game') === 'poe1' ? 'poe1' : 'poe2') as Game
  localStorage.setItem('game', game)
  return { game, tab: TABS.find(x => x.id === t) ?? TABS[0], sub: sub ?? '' }
}
const here = ref(read())
const go = (g: Game, t: string) => { location.hash = `${g}/${t}` }
/** the part of each section left open: coming back finds it there, and one more click on the section goes to its first part */
const left = reactive<Record<string, string>>({})
watch(here, h => { left[`${h.game}/${h.tab.id}`] = h.sub }, { immediate: true })
const linkTo = (id: string) => { const h = here.value, sub = id !== h.tab.id && left[`${h.game}/${id}`]; return `#${h.game}/${id}${sub ? `/${sub}` : ''}` }
const onHash = () => { const was = here.value; here.value = read(); if (was.tab !== here.value.tab) scrollTo(0, 0) }
/** Ctrl+V anywhere: an item or a build goes to the page that knows what to do with it. Fields keep what is pasted in them. */
function onPaste(e: ClipboardEvent) {
  const text = e.clipboardData?.getData('text') ?? '', { game, tab } = here.value
  if (e.defaultPrevented || (e.target as Element | null)?.closest?.('input, textarea, [contenteditable]')) return
  if (looksLikeItem(text)) {
    if (tab.id === 'item') return
    if (tab.id === 'crafting' && cur.value?.engine) craftRequest.value = { game, text, improve: true }
    else { handed.value = { game, kind: 'item', text }; go(game, 'item') }
  } else if (looksLikeBuild(text)) { handed.value = { game, kind: 'build', text: text.trim() }; if (tab.id !== 'build') go(game, 'build') }
}
watchEffect(() => { document.documentElement.dataset.game = here.value.game; document.title = `${here.value.tab.label}, PoE Hub` })

/** Shown only when an answer takes longer than a blink. */
const slow = ref(false)
let blink = 0
watch(() => waiting.value > 0, on => { clearTimeout(blink); if (on) blink = window.setTimeout(() => { slow.value = true }, 180); else slow.value = false })

const cur = computed(() => state.value?.games[here.value.game])
const league = computed(() => cur.value?.config.leagues.find(l => l.id === cur.value!.config.current))
const pending = computed(() => (state.value ? state.value.games.poe1.hoursMissing + state.value.games.poe2.hoursMissing : 0))

const built = (d: string) => new Date(d).toLocaleString('it-IT', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
/** The pages of each language are built apart: they are loaded again. A strategy followed in the overlay is kept in words, and would stay in the old one. */
async function speak(lang: Lang) {
  if (state.value?.lang === lang) return
  try { await api('/lang', { lang }); localStorage.removeItem('overlay:craft'); location.reload() } catch (e) { error.value = (e as Error).message }
}
let timer = 0
async function load() {
  clearTimeout(timer)
  try { state.value = await api<AppState>('/state'); error.value = '' } catch (e) { error.value = (e as Error).message }
  timer = window.setTimeout(load, state.value?.engineUpdate.queue.length ? 1_000 : state.value?.syncing ? 5_000 : 60_000)
}
/** The calculations arrive by themselves: PoE 2 as soon as the hub opens, PoE 1, much bigger, when a page needs them. After a failure it is up to the player. */
const missing = computed(() => { const { game, tab } = here.value, u = state.value?.engineUpdate
  return u && !cur.value!.engine && !u.errors[game] && !u.queue.includes(game) && (game === 'poe2' || ['build', 'item', 'crafting'].includes(tab.id)) ? game : null })
watch(missing, g => { if (g) api('/engine/update', { game: g }).then(load, e => { error.value = (e as Error).message }) })
// ---- the window over the game
const paneError = ref('')
const raise = (pin?: boolean) => openPane(pin).then(() => { paneError.value = '' }, e => { paneError.value = (e as Error).message })
/** The browser asks for the permission here, in the page; from then on a click on the window is enough. */
async function allow() { try { await readCopied(); taste.auto = true; paneError.value = '' } catch { paneError.value = 'Il browser non ha dato il permesso di leggere gli appunti. Lo cambi dall\'icona accanto all\'indirizzo; intanto nella finestra funziona Ctrl+V.' } }
const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') awaited.value = false }
watch(awaited, on => { if (on) addEventListener('keydown', onKey); else removeEventListener('keydown', onKey) })

onMounted(() => { addEventListener('hashchange', onHash); addEventListener('paste', onPaste); void load() })
onUnmounted(() => { removeEventListener('hashchange', onHash); removeEventListener('paste', onPaste); clearTimeout(timer) })
</script>

<template>
  <div class="shell">
    <div class="busy" :class="{ on: slow }" aria-hidden="true" />
    <nav class="rail" aria-label="Sezioni">
      <a v-for="t in TABS" :key="t.id" :href="linkTo(t.id)" :aria-current="here.tab.id === t.id ? 'page' : undefined"><Icon :name="t.id" /><span>{{ t.label }}</span></a>
    </nav>
    <div class="page">
      <header class="top">
        <div class="segmented games" role="group" aria-label="Gioco"><button v-for="g in (['poe1', 'poe2'] as Game[])" :key="g" :aria-pressed="here.game === g" @click="go(g, here.tab.id)">{{ g === 'poe1' ? 'PoE 1' : 'PoE 2' }}</button></div>
        <p v-if="league" class="where"><b>{{ league.name }}</b> <span class="muted">giorno {{ cur!.day }}</span></p>
        <p v-if="state?.syncing && pending > 20" class="muted small" role="status">Scarico lo storico prezzi: mancano {{ pending }} ore</p>
        <div class="tools">
          <div class="overlay"><button :aria-pressed="!!pane" title="Una finestra piccola che resta sopra il gioco" @click="pane ? closePane() : raise()"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M9 3h6l-1 6 4 4H6l4-4ZM12 13v8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" /></svg>{{ pane ? 'Chiudi overlay' : 'Overlay' }}</button>
            <details class="menu"><summary class="button" aria-label="Come funziona l'overlay">⋯</summary><div class="pop small">
              <p v-if="canPin">Si apre una finestra piccola che resta sopra il gioco: spostala e ridimensionala come vuoi. Il gioco deve essere in «Windowed Fullscreen» e questa scheda deve restare aperta.</p>
              <p v-else>Questo browser non sa tenere una finestra sopra le altre: per averla sopra il gioco apri l'hub con Chrome o Edge.</p>
              <button v-if="mayRead !== 'granted'" @click="allow">Leggi l'item copiato con un clic</button><p v-else class="muted">Copi un item in gioco, clicchi sulla finestra e lo legge da sola.</p>
            </div></details></div>
          <div id="board-tools" />
          <div v-if="state" class="segmented" role="group" aria-label="Lingua"><button v-for="[l, t] in ([['it', 'Italiano'], ['en', 'English']] as [Lang, string][])" :key="l" :aria-pressed="state.lang === l" :aria-label="t" :title="t" @click="speak(l)">{{ l.toUpperCase() }}</button></div>
        </div>
      </header>
      <main>
        <p v-if="error" class="notice" role="alert">{{ error }}</p>
        <p v-if="paneError" class="notice" role="alert">{{ paneError }}</p>
        <details v-if="state?.hub?.failed" class="notice"><summary>L'hub non è riuscito ad aggiornarsi: stai usando la versione del {{ built(state.hub.date) }}.</summary><p class="small">Chiudilo e riapri start.cmd. Se succede ancora, manda questo messaggio a chi lo sviluppa:</p><pre class="small">{{ state.hub.failed }}</pre></details>
        <p v-if="cur?.unknownLeagues.length" class="notice">Nei dati GGG c'è una lega nuova: {{ cur.unknownLeagues[0].id }}. <a :href="`#${here.game}/lega`">Aggiungila all'hub</a></p>
        <KeepAlive :max="10"><component :is="here.tab.view" v-if="state && cur" :key="`${here.game}/${here.tab.id}${here.tab.id === 'crafting' ? craftTimes : ''}${cur.engine || here.tab.id === 'item' ? '' : '/bare'}`" :game="here.game" :state="cur" :app="state" :sub="here.sub" @changed="load" /></KeepAlive>
      </main>
      <footer class="muted small">
        <p>This product isn't affiliated with or endorsed by Grinding Gear Games in any way. Item art © Grinding Gear Games.</p>
        <p v-if="state?.hub">Versione dell'hub: {{ built(state.hub.date) }} ({{ state.hub.id }}). Si aggiorna da sola ogni volta che apri start.cmd.</p>
        <p v-if="cur?.lastHour">Prezzi: currency exchange ufficiale GGG, aggiornati al {{ when(cur.lastHour + 3600) }}.</p>
      </footer>
    </div>
    <button v-if="awaited" class="awaited" @click="raise(true)"><b>Fai un clic qui</b><span>e la finestra torna sopra il gioco. Il browser lo chiede per sicurezza. Esc per lasciar perdere.</span></button>
    <FloatPane v-if="pane && state && cur" :key="`${here.game}${!cur.engine}`" :game="here.game" :state="cur" :app="state" />
  </div>
</template>

<style scoped>
.shell { display: grid; grid-template-columns: 84px minmax(0, 1fr); min-height: 100vh; background: radial-gradient(70rem 26rem at 60% -8rem, var(--glow), transparent) no-repeat; }
.busy { position: fixed; z-index: 60; inset: 0 0 auto; height: 2px; opacity: 0; transition: opacity .2s; overflow: hidden; pointer-events: none; } .busy.on { opacity: 1; } .busy::after { content: ''; position: absolute; inset: 0; width: 40%; background: linear-gradient(90deg, transparent, var(--accent), transparent); animation: run 1.1s ease-in-out infinite; animation-play-state: paused; } .busy.on::after { animation-play-state: running; }
@keyframes run { from { transform: translateX(-100%); } to { transform: translateX(260%); } }
.rail { position: sticky; top: 0; height: 100vh; display: flex; flex-direction: column; gap: 4px; padding: 12px 8px; border-right: 1px solid var(--line); background: var(--sunk); }
.rail a { position: relative; display: grid; justify-items: center; gap: .15rem; padding: .6rem 0 .5rem; font-size: .76rem; color: var(--muted); text-decoration: none; border-radius: 9px; }
.rail a:hover { color: var(--text); background: var(--surface); } .rail a[aria-current] { color: var(--accent); background: color-mix(in srgb, var(--accent) 12%, transparent); }
.page { min-width: 0; display: flex; flex-direction: column; }
.top { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem 1.2rem; padding: .7rem 1.5rem; } .tools { margin-left: auto; display: flex; align-items: center; gap: .6rem; }
.overlay { display: flex; gap: 2px; } .overlay > button { display: inline-flex; align-items: center; gap: .4rem; border-radius: 7px 3px 3px 7px; } .overlay > button[aria-pressed='true'] { border-color: var(--accent); color: var(--accent); } .overlay summary { border-radius: 3px 7px 7px 3px; } .overlay .pop { width: 19rem; }
.awaited { position: fixed; z-index: 80; inset: 0; display: grid; place-content: center; justify-items: center; gap: .4rem; border: 0; border-radius: 0; white-space: normal; background: color-mix(in srgb, var(--bg) 97%, transparent); } .awaited:active { transform: none; } .awaited b { font: 600 2rem/1.2 var(--display); color: var(--accent); }
main { flex: 1; width: 100%; max-width: 1680px; padding: .3rem 1.5rem 2rem; display: grid; gap: 1rem; align-content: start; } main > * { min-width: 0; }
footer { padding: 1rem 1.5rem 1.6rem; display: flex; flex-wrap: wrap; gap: .3rem 2rem; justify-content: space-between; border-top: 1px solid var(--line); }
@media (max-width: 760px) {
  .shell { grid-template-columns: minmax(0, 1fr); } .top, main, footer { padding-inline: .9rem; } .top { gap: .4rem .7rem; } .games { flex: none; } .where { flex: 1 1 0; min-width: 0; font-size: .85rem; line-height: 1.25; } .where b, .where span { display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; } .top > [role='status'] { order: 5; flex-basis: 100%; } main { padding-bottom: 1.5rem; } footer { padding-bottom: 5.5rem; }
  .rail { position: fixed; z-index: 40; inset: auto 0 0; height: auto; padding-bottom: max(4px, env(safe-area-inset-bottom)); flex-direction: row; justify-content: space-between; gap: 0; padding-inline: 6px; padding-top: 4px; border: 0; border-top: 1px solid var(--line); } .rail a { flex: 1; font-size: .68rem; padding: .4rem 0; }
}
</style>
