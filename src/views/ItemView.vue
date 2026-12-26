<script setup lang="ts">
import { computed, onActivated, onDeactivated, onUnmounted, ref, shallowRef, watch } from 'vue'
import type { AppState, BuildEntry, Compared, FoundItem, Game, SlotChange, TradeMod, GameState, Market, Target, TargetState, Tier } from '../../shared/types.ts'
import TradeSearch from '../TradeSearch.vue'
import { api, num, roll } from '../lib.ts'
import { WORSE } from '../trade.ts'
import { butText, lacksOf, looksLikeItem, NOTHING, priceText, reachOf, readItems, verdict, weigh, type Ranked } from '../found.ts'
import Art from '../ui/Art.vue'
import Board from '../ui/Board.vue'
import Both from '../ui/Both.vue'
import Chips from '../ui/Chips.vue'
import EngineWait from '../ui/EngineWait.vue'
import HowToCopy from '../ui/HowToCopy.vue'
import ItemCard from '../ui/ItemCard.vue'
import PasteBox from '../ui/PasteBox.vue'
import Versus, { type Pasted } from '../ui/Versus.vue'
import { craftRequest, handed } from '../ui/request.ts'
import { tryOn, type Tried } from '../ui/tryon.ts'
import { itemName, keptText, lineReason, mend, slotInText, slotName } from '../why.ts'
import { bareItem, externalLinks, parseItem, titleOf, type Item, type ItemMod } from '../parsers/index.ts'

const props = defineProps<{ game: Game; state: GameState; app: AppState }>()
const emit = defineEmits<{ changed: [] }>()
const text = ref('')
const item = ref<Item | null>(null)
const error = ref('')
const market = shallowRef<Market | null>(null)
const build = ref<BuildEntry | null>(null)
const compared = ref<Compared | null>(null)
const buildError = ref('')
const price = ref('')
const saved = ref('')
onActivated(async () => {
  market.value = await api<Market>(`/market?game=${props.game}`).catch(() => null)
  build.value = (await api<BuildEntry[]>(`/builds?game=${props.game}`).catch(() => [])).find(b => b.active) ?? null
  // pasted on another page
  const h = handed.value
  if (h?.kind === 'item' && h.game === props.game) { handed.value = null; void read(h.text) } else if (item.value) void compare(item.value)
})
/** the last item read that the build can wear, for the comparison between two items */
const fresh = ref<Pasted | null>(null), versus = ref<InstanceType<typeof Versus>>()
const goal = ref<Target | null>(null), tried = ref<Tried[]>([])
/** the target piece in each slot, against what is worn today */
const ideal = ref<Record<string, SlotChange>>({})
const at = ref(0)
const shown = computed(() => tried.value[at.value] ?? null)
const today = computed(() => shown.value?.now ?? shown.value)
let ticket = 0
async function compare(i: Item) {
  const mine = ++ticket
  compared.value = null; buildError.value = saved.value = ''; ideal.value = {}; tried.value = []; at.value = 0
  if (!build.value || !props.state.engine || i.unidentified || !['Magic', 'Rare', 'Unique'].includes(i.rarity)) return
  try {
    const r = await tryOn(build.value.id, i.rawText, true)
    if (mine !== ticket) return
    compared.value = r.compared; goal.value = r.goal; tried.value = r.slots; at.value = r.best
    if (r.compared.item && r.compared.slots?.length && (fresh.value?.raw !== i.rawText || fresh.value.build !== build.value.id)) fresh.value = { build: build.value.id, raw: i.rawText, item: r.compared.item, slots: r.compared.slots.map(s => s.slot) }
    const wanted = (goal.value?.items ?? []).filter(x => !x.own && r.slots.some(s => s.slot === x.slot))
    if (!wanted.length) return
    const best = await api<{ list: Compared[] }>('/build/run', { id: build.value.id, cmd: 'compare', params: { items: wanted.map(x => ({ raw: x.raw, slot: x.slot })) } })
    if (mine === ticket) ideal.value = Object.fromEntries(best.list.flatMap(x => x.slots?.map(s => [s.slot, s]) ?? []))
  } catch (e) { if (mine === ticket) buildError.value = (e as Error).message }
}
const title = computed(() => (item.value ? titleOf(item.value) : ''))
/** How much of the target piece's improvement this item already gives. */
const ofToday = computed(() => tried.value[at.value]?.now ?? tried.value[at.value] ?? null)
const reach = computed(() => reachOf(ofToday.value, ofToday.value && ideal.value[ofToday.value.slot]))
/** What to put right first, when the item is worth it. */
const lacks = computed(() => lacksOf(ofToday.value, null))
const advice = computed(() => {
  const s = today.value
  if (!s) return ''
  const where = slotInText(s.slot, compared.value?.item)
  const now = s.strength, then = shown.value!.strength
  if (now <= .5 && shown.value!.now && then > .5) return 'Oggi non conviene, ma con il resto del BiS addosso sì: tienilo da parte se costa poco.'
  if (now <= .5) return reach.value === null ? 'Tieni quello che hai: questo non migliora la build.' : `Tieni quello che hai e punta al pezzo BiS per ${where}: lo trovi nella pagina Build.`
  if (reach.value === null) return 'È un miglioramento. Calcola il BiS della build per sapere quanto margine resta in questo slot.'
  return reach.value > .85 ? `È quasi al livello del BiS per ${where}: se il prezzo è giusto, prendilo${lacks.value.length ? ', ma prima recupera quello che manca con un altro pezzo' : ' e passa a un altro slot'}.`
    : reach.value > .4 ? `Fa ${Math.round(reach.value * 100)}% del salto che farebbe il BiS: va bene se costa poco, altrimenti aspetta il pezzo giusto.`
      : `Fa solo ${Math.round(reach.value * 100)}% del salto che farebbe il BiS per ${where}: conviene risparmiare per quello.`
})
const save = async (slot: string) => {
  try {
    await api('/upgrades', { buildId: build.value!.id, slot, name: compared.value?.item?.name ?? item.value!.name, raw: item.value!.rawText, price: price.value.replace(',', '.') })
    saved.value = 'Aggiunto agli item da valutare.'; buildError.value = ''
    void versus.value?.load()
  } catch (e) { buildError.value = (e as Error).message }
}
const put = async (slot: string) => {
  try { await api('/build/change', { id: build.value!.id, items: [{ slot, raw: item.value!.rawText }] }); saved.value = 'È nella build, e il cambio è nel diario.'; buildError.value = '' } catch (e) { buildError.value = (e as Error).message }
}
const lineText = (l: { text: string }) => l.text.replace(/ \(Not supported in PoB yet\)$/, '')

/** several items pasted together, a page of the trade site: in order, from the one that does most for the build */
const many = shallowRef<Ranked[]>([]), ranking = ref(false), FIRST = 8, all = ref(false)
let turn = 0
function show(i: Item) { item.value = i; error.value = ''; void compare(i) }
/** One of the items found around: what it costs is already known. */
async function open(f: FoundItem) {
  const i = await parseItem(props.game, f.raw).catch(() => bareItem(f.raw, f))
  price.value = f.price?.div ? String(f.price.div).replace('.', ',') : ''
  show({ ...i, unknown: [...new Set([...i.unknown, ...f.unknown])] })
}
async function read(raw: string) {
  const mine = ++turn
  text.value = raw; many.value = []; all.value = false; price.value = ''
  if (!raw.trim()) { item.value = null; error.value = ''; return }
  const whole = (raw.match(/^Rarity:/gm) ?? []).length === 1 ? await parseItem(props.game, raw).catch(() => null) : null
  if (mine !== turn) return
  if (whole) return show(whole)
  try {
    const got = await readItems(props.game, raw)
    if (mine !== turn) return
    if (!got.length) throw new Error(NOTHING)
    if (got.length === 1) return void await open(got[0])
    item.value = null; error.value = ''
    if (!build.value || !props.state.engine) { many.value = got.map(f => ({ ...f, reach: null, lacks: [] })); return }
    ranking.value = true
    const id = build.value.id, saved = localStorage.getItem('tier') as Tier, { tiers } = await api<TargetState>(`/target?id=${id}`)
    const list = await weigh(params => api('/build/run', { id, cmd: 'compare', params }), got, tiers[saved] ?? Object.values(tiers)[0] ?? null)
    if (mine !== turn) return
    many.value = list
    if (list[0].at) await open(list[0])
  } catch (e) {
    if (mine !== turn) return
    item.value = null
    error.value = (e as Error).message
  } finally { if (mine === turn) ranking.value = false }
}
let typing: ReturnType<typeof setTimeout> | undefined
function onType(t: string) { text.value = t; clearTimeout(typing); typing = setTimeout(() => void read(t), 250) }
function onPaste(e: ClipboardEvent) {
  const t = e.clipboardData?.getData('text') ?? ''
  if (looksLikeItem(t)) { e.preventDefault(); clearTimeout(typing); void read(t) }
}
onActivated(() => addEventListener('paste', onPaste))
onDeactivated(() => removeEventListener('paste', onPaste))
onUnmounted(() => removeEventListener('paste', onPaste))

const TYPE: Record<string, string> = { implicit: 'Implicito', enchant: 'Enchant', rune: 'Rune', 'added-rune': 'Rune', crafted: 'Craftato', fractured: 'Fratturato', desecrated: 'Desecrato', veiled: 'Velato', skill: 'Skill' }
const groups = computed(() => {
  const mods = item.value?.mods ?? [], by = (f: (m: ItemMod) => boolean) => mods.filter(f)
  return [
    { title: 'Prefissi', mods: by(m => m.side === 'prefix') }, { title: 'Suffissi', mods: by(m => m.side === 'suffix') },
    { title: item.value?.rarity === 'Unique' ? 'Mod dell\'unico' : 'Altri mod', mods: by(m => !m.side) },
  ].filter(g => g.mods.length)
})
/** Without tiers and rolls the reader knows little of an item: what to search for comes from the site's own list of modifiers. */
const sought = ref<Item | null>(null)
/** an item pasted while Path of Building was still arriving */
watch(() => !!props.state.engine, on => { if (on && item.value && !compared.value) void compare(item.value) })
watch([item, compared], async ([i, c]) => {
  sought.value = i
  if (!i?.needsAdvanced || !c?.item) return
  const { rarity, lines, trade, gear } = c.item, { mods } = await api<{ mods: TradeMod[] }>('/trade/mods', { game: props.game, item: { rarity, lines, trade, gear } }, { quiet: true }).catch(() => ({ mods: [] }))
  if (item.value === i && mods.length) sought.value = { ...i, tradeStats: mods.map(m => ({ id: m.ids[0], text: m.text, value: WORSE.test(m.text) ? null : m.value ?? null, lowerIsBetter: false })) }
}, { immediate: true })
const isRare = computed(() => item.value?.rarity === 'Rare' && !item.value.needsAdvanced)
const free = (n: number) => { const f = 3 - n; return f > 0 ? `${f} ${f === 1 ? 'libero' : 'liberi'}` : 'pieni' }
const count = (side: string) => item.value!.mods.filter(m => m.side === side).length
/** Whether the crafting page can say how to make it. */
const again = computed(() => !!props.state.engine && !!item.value && ['Magic', 'Rare'].includes(item.value.rarity) && !item.value.unidentified && (item.value.needsAdvanced ? !!compared.value?.item : item.value.mods.some(m => m.side)))
/** Anything to wear can be looked at: a unique or corrupted one too still takes something. */
const better = computed(() => !!props.state.engine && !!item.value && !!compared.value?.slots?.length && !item.value.unidentified && !/Flask|Charm/.test(compared.value.slots[0].slot))
function improve() { craftRequest.value = { game: props.game, text: item.value!.rawText, improve: true }; location.hash = `${props.game}/crafting` }
function redo() { craftRequest.value = { game: props.game, text: item.value!.rawText }; location.hash = `${props.game}/crafting` }
/** Only the usual three-prefix, three-suffix rares; jewels and similar have other limits. */
const sixMods = computed(() => isRare.value && !/Jewel|Ruby|Emerald|Sapphire|Diamond|Charm|Flask|Map|Waystone|Tablet|Relic|Contract|Blueprint|Logbook/i.test(item.value!.base + ' ' + item.value!.rawText.split('\n')[0]))
const listed = computed(() => market.value?.rows.find(r => r.name === item.value?.name))
const range = (l: ItemMod['lines'][number]) => (l.min !== null && l.min !== l.max ? `${l.averaged ? 'media ' : ''}${roll(l.min)} – ${roll(l.max!)}` : '')
const PANELS = computed(() => [{ id: 'paste', title: 'Incolla un item', w: 4 }, { id: 'item', title: 'L\'item', w: item.value ? 4 : 8 }, { id: 'build', title: build.value ? `Con la tua build ${build.value.name}` : 'Con la tua build', w: 4 }, { id: 'versus', title: 'Confronta due item', w: 8 }, { id: 'search', title: 'Cerca item simili', w: 4 }].filter(p => (p.id === 'versus' ? build.value && props.state.engine : item.value || p.id === 'paste' || p.id === 'item')))
</script>

<template>
  <Board id="item" :panels="PANELS">
    <template #paste><div class="stack">
      <p class="muted">Copia un item dal gioco o dal sito del trade, anche tutta la pagina dei risultati, poi premi <kbd>Ctrl</kbd>+<kbd>V</kbd> da qualunque pagina dell'hub.</p>
      <HowToCopy :game="game" />
      <textarea :value="text" :rows="item || many.length ? 6 : 12" spellcheck="false" aria-label="Testo dell'item" placeholder="Item Class: Rings…" @input="onType(($event.target as HTMLTextAreaElement).value)" />
      <p v-if="error && text" class="notice" role="alert">{{ error }}</p>
      <p v-if="ranking" class="muted" role="status">Provo tutti gli item sulla build…</p>
      <div v-if="many.length" class="stack tight">
        <h4>{{ many.length }} item, dal migliore per la build</h4>
        <ul class="list ranked"><li v-for="r in all ? many : many.slice(0, FIRST)" :key="r.raw"><button class="pick" :aria-pressed="item?.rawText.trim() === r.raw.trim()" @click="open(r)">
          <Art :game="game" :name="r.name" :base="r.base" :rarity="r.rarity" :size="34" /><span><span class="name" :class="`r-${r.rarity}`">{{ itemName(r) }}</span><span class="muted small block">{{ [verdict(r), priceText(r.price)].filter(Boolean).join(', ') }}</span><span v-if="butText(r)" class="warn small block">{{ butText(r) }}</span></span><span v-if="r.at" class="chips"><Chips :c="r.at" /></span>
        </button></li></ul>
        <button v-if="many.length > FIRST" class="quiet small" :aria-expanded="all" @click="all = !all">{{ all ? 'Mostra solo i primi' : `Mostra gli altri ${many.length - FIRST}` }}</button>
      </div>
      <p class="muted small">Il testo resta sul tuo computer. Craft of Exile e FilterBlade lo ricevono solo se apri i loro link.</p>
    </div></template>

    <template #item>
      <p v-if="!item" class="empty">Qui vedrai tier, qualità dei roll e affissi liberi. Accanto, cosa cambia in tutta la build se lo indossi.</p>
      <div v-else class="stack">
        <div class="row"><Art :game="game" :name="item.name" :base="item.base" :rarity="item.rarity" :size="64" /><div class="grow">
          <p class="name big" :class="`r-${item.rarity}`">{{ title }}</p>
          <p class="muted small">{{ [item.base === title ? '' : item.base, item.itemLevel ? `livello item ${item.itemLevel}` : '', item.quality ? `qualità ${item.quality}%` : '', item.corrupted ? 'corrotto' : '', item.mirrored ? 'specchiato' : ''].filter(Boolean).join(', ') }}</p>
        </div></div>
        <p v-if="listed" class="price">Vale {{ num(listed.price) }} {{ state.config.base.label }} ({{ num(listed.priceDiv) }} divine) sul currency exchange.</p>
        <ItemCard v-if="item.needsAdvanced && compared?.item" :game="game" :item="compared.item" :values="today?.gives" small />
        <p v-if="item.needsAdvanced" class="muted small">Qui non ci sono tier e roll, ma il confronto con la build funziona lo stesso. Se l'item è tuo, ricopialo con Ctrl+Alt+C per vederli.</p>
        <p v-if="sixMods" class="row"><span class="tag">Prefissi {{ free(count('prefix')) }}</span><span class="tag">Suffissi {{ free(count('suffix')) }}</span></p>
        <div v-for="g in item.needsAdvanced && compared?.item ? [] : groups" :key="g.title" class="group">
          <h4>{{ g.title }}</h4>
          <div v-for="(m, i) in g.mods" :key="i" class="mod">
            <span class="tier" :class="{ top: m.tier === 1 }">{{ m.tier ? `T${m.tier}` : '' }}</span>
            <div>
              <div v-for="(l, j) in m.lines" :key="j" class="line"><span>{{ l.text }}</span><span v-if="range(l)" class="roll muted small"><span class="meter" aria-hidden="true"><i :style="{ width: `${(l.quality ?? 0) * 100}%` }" /></span>{{ range(l) }}</span></div>
              <span v-if="m.name || TYPE[m.type]" class="muted small">{{ [m.name, TYPE[m.type]].filter(Boolean).join(', ') }}</span>
            </div>
          </div>
        </div>
        <div v-if="again || better" class="row"><button v-if="better" class="primary" @click="improve">Cosa posso migliorare</button><button v-if="again" @click="redo">Come rifarlo al meglio</button></div>
        <div v-if="item.unknown.length"><h4>Righe non riconosciute</h4><p v-for="u in item.unknown" :key="u" class="muted">{{ u }}</p></div>
      </div>
    </template>

    <template #build>
      <EngineWait v-if="!state.engine" :game="game" :app="app" @changed="emit('changed')" />
      <p v-else-if="!build" class="empty">Importa una build nella <a :href="`#${game}/build`">pagina Build</a> per vedere se questo item ti serve.</p>
      <p v-else-if="buildError && !compared" class="notice" role="alert">{{ buildError }}</p>
      <p v-else-if="compared?.error" class="muted">{{ compared.error }}.</p>
      <p v-else-if="!compared" class="muted">{{ item && ['Magic', 'Rare', 'Unique'].includes(item.rarity) && !item.unidentified ? 'Provo l\'item sulla build…' : 'Non è un item da indossare.' }}</p>
      <p v-else-if="!compared.slots?.length" class="muted">La build non può equipaggiarlo.</p>
      <div v-else-if="shown" class="stack">
        <div v-if="compared.slots.length > 1" class="segmented" role="group" aria-label="Slot"><button v-for="(s, i) in compared.slots" :key="s.slot" :aria-pressed="at === i" @click="at = i">{{ slotName(s.slot, compared.item) }}</button></div>
        <p class="muted small">{{ slotName(shown.slot, compared.item) }}: al posto di {{ shown.replaces ?? 'niente, lo slot è vuoto' }}. {{ keptText(shown.kept) }}</p>
        <Both :key="shown.slot" :c="shown" />
        <p v-if="today?.problems.length" class="notice"><b>Prima di metterlo:</b> {{ mend(today.problems, goal, today.slot) }}.</p>
        <div v-if="reach !== null"><p class="small muted">Verso il BiS di questo slot: {{ Math.max(0, Math.round(reach * 100)) }}%</p><span class="meter"><i :style="{ width: `${Math.min(100, Math.max(0, reach * 100))}%` }" /></span></div>
        <p class="next"><b>Prossimo passo.</b> {{ advice }}</p>
        <details v-if="shown.gives?.length"><summary>Cosa porta ogni riga</summary><ul class="list worth"><li v-for="(l, i) in shown.gives" :key="i"><span>{{ lineText(l) }}</span><span class="small" :class="{ need: 'warn', up: 'up', down: 'down', unknown: 'muted', '': 'muted' }[lineReason(l).tone]">{{ lineReason(l).text }}</span></li></ul></details>
        <details v-if="shown.loses?.length"><summary>Cosa perdi di {{ shown.replaces }}</summary><ul class="list worth"><li v-for="(l, i) in shown.loses" :key="i"><span>{{ lineText(l) }}</span><span class="small muted">{{ lineReason(l).text }}</span></li></ul></details>
        <div class="row end"><label class="ask">Prezzo, in divine <input v-model="price" inputmode="decimal" /></label><button @click="save(shown.slot)">Tienilo da valutare</button><button v-if="!build.fromPob" class="quiet" @click="put(shown.slot)">L'ho preso, mettilo nella build</button></div>
        <p v-if="buildError" class="notice" role="alert">{{ buildError }}</p>
        <p v-if="saved" class="up" role="status">{{ saved }} <a :href="`#${game}/build/upgrade`">Vai agli upgrade</a></p>
      </div>
    </template>

    <template #versus><div v-if="build" class="stack"><div class="stack tight"><p class="muted small">Aggiungi un item dal trade o dal gioco: entra nei due menu qui sotto.</p><PasteBox @text="read" /></div><Versus ref="versus" :game="game" :build="build" :fresh="fresh" /></div></template>

    <template #search><div v-if="item" class="stack">
      <TradeSearch v-if="!listed && sought" :game="game" :league="state.config.current" :item="sought" />
      <div class="row"><a v-for="l in externalLinks(game, item)" :key="l.label" class="button" :href="l.url" target="_blank" rel="noopener noreferrer">{{ l.label }}</a></div>
    </div></template>
  </Board>
</template>

<style scoped>
.big { font-size: 1.3rem; } .end { align-items: end; } .worth li { display: grid; padding: .3rem 0; border-top: 1px solid var(--line); }
.next { padding: .7rem .9rem; border-radius: 8px; background: color-mix(in srgb, var(--accent) 9%, transparent); border: 1px solid color-mix(in srgb, var(--accent) 30%, transparent); }
textarea { font: .85rem/1.45 ui-monospace, Consolas, monospace; }
kbd { font: .85em ui-monospace, Consolas, monospace; background: var(--raised); border: 1px solid var(--line-strong); border-radius: 4px; padding: .05rem .35rem; }
.ask { width: 8.5rem; }
.pick .chips { grid-column: 2; }
.ranked > li + li { border-top: 1px solid var(--line); } .pick { width: 100%; display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: .15rem .6rem; padding: .45rem .4rem; text-align: left; white-space: normal; background: none; border: 0; } .pick:hover { background: var(--raised); } .pick[aria-pressed='true'] { background: color-mix(in srgb, var(--accent) 14%, transparent); }
.price { font-weight: 600; }
.mod { display: grid; grid-template-columns: 2.4rem minmax(0, 1fr); padding: .4rem 0; border-top: 1px solid var(--line); }
.tier { font-weight: 600; color: var(--muted); } .tier.top { color: var(--accent); }
.line { display: flex; flex-wrap: wrap; justify-content: space-between; gap: .1rem 1rem; }
.roll { display: inline-flex; align-items: center; gap: .5rem; font-variant-numeric: tabular-nums; }
.roll .meter { width: 64px; height: 4px; }
</style>
