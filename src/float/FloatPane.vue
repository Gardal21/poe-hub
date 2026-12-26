<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, watch, watchEffect } from 'vue'
import type { AppState, Game, GameState, Market } from '../../shared/types.ts'
import { createBuild } from '../build/store.ts'
import { looksLikeItem } from '../found.ts'
import { api, change, num } from '../lib.ts'
import { itemName } from '../why.ts'
import CraftPane from './CraftPane.vue'
import { followed } from './follow.ts'
import ItemPane from './ItemPane.vue'
import { createLook } from './look.ts'
import NextPane from './NextPane.vue'
import { canPin, closePane, flip, fold, mayRead, pane, pinned, place, readCopied, strip, taste, toHub, togglePin } from './pane.ts'
import PricePane from './PricePane.vue'
import { PANELS, type PanelId } from './taste.ts'

/** What is in the small window. It is drawn there, but it lives in the hub's page like everything else. */
const props = defineProps<{ game: Game; state: GameState; app: AppState }>()
const b = createBuild(props.game, () => props.state), market = shallowRef<Market | null>(null), unit = props.state.config.base.label
let read = 0, first: Promise<unknown> | null = null
/** The build and the prices as they are now: asked again when somebody comes back to the window, not at every click. */
const refresh = () => {
  if (Date.now() - read < 20_000) return first
  read = Date.now()
  const all = Promise.all([b.reload().catch(e => { b.error.value = (e as Error).message }), api<Market>(`/market?game=${props.game}`, undefined, { quiet: true }).then(m => { market.value = m }, () => {})])
  return first ??= all
}
const look = createLook(props.game, b, market, async () => { await refresh() })

const easy = computed(() => taste.auto && mayRead.value === 'granted'), settings = ref(false), refused = ref('')
/** What was copied: on a click, only if it is an item; with the button, whatever it is. */
async function copied(asked: boolean) {
  const w = pane.value
  if (!w) return
  try {
    const text = await readCopied(w)
    refused.value = ''
    if (asked || looksLikeItem(text)) await look.take(text, asked)
  } catch { if (asked) refused.value = 'Il browser non mi lascia leggere gli appunti: premi Ctrl+V qui dentro.' }
}
const onFocus = () => { void refresh(); if (easy.value) void copied(false) }
function onPaste(e: ClipboardEvent) {
  const text = e.clipboardData?.getData('text') ?? ''
  if ((e.target as Element | null)?.closest?.('input') && !looksLikeItem(text)) return
  e.preventDefault(); refused.value = ''; void look.take(text, true)
}
/** The links of the hub open in the hub. */
function onClick(e: MouseEvent) {
  const a = (e.target as Element | null)?.closest?.('a')?.getAttribute('href')
  if (a?.startsWith('#')) { e.preventDefault(); toHub(a.slice(1)) }
}
watch(pane, (w, _, done) => {
  if (!w) return
  w.addEventListener('focus', onFocus); w.document.addEventListener('paste', onPaste); w.document.addEventListener('click', onClick)
  done(() => { w.removeEventListener('focus', onFocus); w.document?.removeEventListener('paste', onPaste); w.document?.removeEventListener('click', onClick) })
}, { immediate: true })
watchEffect(() => { const r = pane.value?.document?.documentElement; if (r) { r.dataset.game = props.game; r.style.fontSize = `${14 * taste.text / 100}px` } })
void refresh()
const minute = setInterval(() => { if (pane.value?.document?.hasFocus()) void refresh() }, 300_000)
onUnmounted(() => clearInterval(minute))

const shown = computed(() => taste.order.filter(id => !taste.off.includes(id)))
/** The last item, or where the craft is, in one line. */
const line = computed(() => {
  const i = look.list.value[look.at.value], f = followed.value?.game === props.game ? followed.value : null, s = f?.steps[f.at]
  if (look.busy.value) return { text: 'Leggo l\'item…', tone: '' }
  if (refused.value || look.error.value) return { text: refused.value || look.error.value, tone: 'warn' }
  // the name was just read in the game: what fits in one line is the answer
  if (i?.at) { const [word, tone] = i.at.strength > .5 ? ['Meglio', 'up'] : i.at.strength < -.5 ? ['Peggio', 'down'] : ['Uguale', '']; return { text: `${word}: ${change(i.at.dps)} danno, ${change(i.at.ehp)} soprav. ${itemName(i)}`, tone } }
  if (i) return { text: `${itemName(i)}: ${i.row ? `${num(i.row.price)} ${unit}` : i.why ?? 'nessuna build con cui provarlo'}`, tone: '' }
  if (s) return { text: `Passo ${f!.at + 1}: ${s.title}`, tone: '' }
  return { text: easy.value ? 'Copia un item, poi clicca qui' : 'Copia un item, poi Ctrl+V qui', tone: 'muted' }
})
const dragging = ref<PanelId | null>(null)
/** the panel just passed over: a taller one stays under the pointer once they have swapped places, and would swap back */
let passed: PanelId | null = null
function over(id: PanelId) { if (id === dragging.value) passed = null; else if (dragging.value && id !== passed) { passed = id; place(dragging.value, id) } }
</script>

<template>
  <Teleport v-if="pane" :to="pane.document.body">
    <div class="over" :class="{ strip }">
      <header class="bar">
        <button class="ico" :class="{ on: pinned }" :aria-pressed="pinned" :disabled="!canPin" :aria-label="pinned ? 'Sgancia: torna una finestra normale' : 'Fissa sopra il gioco'" :title="!canPin ? 'Solo Chrome ed Edge tengono una finestra sopra le altre' : pinned ? 'Resta sempre sopra: clicca per sganciarla' : 'Fissa sopra il gioco'" @click="togglePin"><svg viewBox="0 0 24 24"><path d="M9 3h6l-1 6 4 4H6l4-4ZM12 13v8" /></svg></button>
        <button class="line" :title="line.text" @click="copied(true)"><span :class="line.tone">{{ line.text }}</span></button>
        <button v-if="!strip" class="ico" :aria-pressed="settings" aria-label="Regola la finestra" title="Riquadri e testo" @click="settings = !settings"><svg viewBox="0 0 24 24"><path d="M4 7h9M17 7h3M4 17h3M11 17h9M15 4v6M9 14v6" /></svg></button>
        <button class="ico" :aria-label="strip ? 'Mostra i riquadri' : 'Riduci a una riga'" :title="strip ? 'Mostra i riquadri' : 'Riduci a una riga'" @click="fold"><svg viewBox="0 0 24 24"><path :d="strip ? 'M5 9l7 7 7-7' : 'M5 15l7-7 7 7'" /></svg></button>
      </header>
      <template v-if="!strip">
        <section v-if="settings" class="settings stack tight">
          <ul class="list"><li v-for="(id, i) in taste.order" :key="id"><label class="inline"><input type="checkbox" :checked="!taste.off.includes(id)" @change="flip('off', id)" />{{ PANELS[id] }}</label><span><button class="quiet small" :aria-label="`${PANELS[id]} più su`" :disabled="!i" @click="place(id, taste.order[i - 1])">↑</button><button class="quiet small" :aria-label="`${PANELS[id]} più giù`" :disabled="i === taste.order.length - 1" @click="place(taste.order[i + 1], id)">↓</button></span></li></ul>
          <label>Testo al {{ taste.text }}%<input v-model.number="taste.text" type="range" min="70" max="140" step="5" /></label>
          <label class="inline small"><input v-model="taste.auto" type="checkbox" />Quando clicco qui, leggi l'item che ho copiato</label>
          <p v-if="taste.auto && mayRead !== 'granted'" class="small muted">Manca il permesso del browser: lo dai dalla pagina dell'hub, nel menu accanto a «Overlay».</p>
          <div class="row"><button class="small" @click="settings = false">Fatto</button><button class="quiet small" @click="closePane">Chiudi la finestra</button></div>
        </section>
        <div class="panels">
          <section v-for="id in shown" :key="id" class="panel" :class="{ held: dragging === id }" @dragover.prevent="over(id)" @drop.prevent>
            <h2 draggable="true" @dragstart="dragging = id; passed = null; $event.dataTransfer!.effectAllowed = 'move'" @dragend="dragging = null"><button :aria-expanded="!taste.shut.includes(id)" @click="flip('shut', id)">{{ PANELS[id] }}</button><button v-if="id === 'item' && look.list.value.length" class="quiet small" @click="look.clear()">Svuota</button></h2>
            <div v-if="!taste.shut.includes(id)" class="in">
              <ItemPane v-if="id === 'item'" :game="game" :b="b" :look="look" :unit="unit" :easy="easy" />
              <CraftPane v-else-if="id === 'craft'" :game="game" />
              <NextPane v-else-if="id === 'next'" :b="b" />
              <PricePane v-else :game="game" :market="market" :unit="unit" />
            </div>
          </section>
          <p v-if="!shown.length" class="empty">Hai nascosto tutti i riquadri: li riaccendi dalle regolazioni in alto.</p>
        </div>
      </template>
    </div>
  </Teleport>
</template>

<style scoped>
.over { min-height: 100vh; display: flex; flex-direction: column; background: var(--bg); }
.bar { position: sticky; top: 0; z-index: 5; display: flex; align-items: center; gap: .2rem; padding: .3rem .35rem; background: var(--sunk); border-bottom: 1px solid var(--line); } .strip .bar { flex: 1; border: 0; }
.ico { flex: none; display: grid; place-items: center; width: 2rem; height: 2rem; padding: 0; background: none; border-color: transparent; color: var(--muted); } .ico:hover { color: var(--text); background: var(--raised); } .ico.on { color: var(--accent); background: color-mix(in srgb, var(--accent) 16%, transparent); } .ico svg { width: 1.2rem; height: 1.2rem; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; } .ico.on svg { fill: color-mix(in srgb, var(--accent) 40%, transparent); }
.line { flex: 1; min-width: 0; padding: .25rem .5rem; text-align: left; background: none; border-color: transparent; font-size: .92rem; } .line:hover { background: var(--raised); } .line span { display: block; overflow: hidden; text-overflow: ellipsis; }
.settings { padding: .6rem .7rem; background: var(--surface); border-bottom: 1px solid var(--line-strong); } .settings li { display: flex; justify-content: space-between; align-items: center; }
.panels { flex: 1; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr)); align-content: start; align-items: start; gap: .5rem; padding: .5rem; }
.panel { min-width: 0; background: var(--surface); border: 1px solid var(--line); border-radius: 8px; } .held { opacity: .5; border-color: var(--accent); }
h2 { display: flex; align-items: center; justify-content: space-between; font-size: .92rem; cursor: grab; } h2 > button:first-child { flex: 1; text-align: left; padding: .35rem .65rem; background: none; border: 0; color: var(--muted); cursor: inherit; font: inherit; } h2 > button:first-child:hover { color: var(--text); }
.in { padding: .1rem .65rem .6rem; }
</style>
