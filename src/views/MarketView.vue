<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import type { AppState, Game, GameState, HistorySeries, Market, MarketRow } from '../../shared/types.ts'
import LineChart, { type Line } from '../LineChart.vue'
import { api, num, pct, short, tone } from '../lib.ts'
import Art from '../ui/Art.vue'
import Board from '../ui/Board.vue'
import { star, stars } from '../stars.ts'
import { priceOf } from '../ui/request.ts'

const props = defineProps<{ game: Game; state: GameState; app: AppState }>()
const DIVINE = 'Metadata/Items/Currency/CurrencyModValues'
const baseLabel = props.state.config.base.label

const market = shallowRef<Market | null>(null)
const error = ref('')
const query = ref('')
const category = ref('')
const liquid = ref(true)
const unit = ref<'base' | 'div'>('base')
const sort = ref<{ key: string; dir: 1 | -1 }>({ key: 'flow', dir: -1 })
const limit = ref(60)

async function load() {
  try { market.value = await api<Market>(`/market?game=${props.game}`); error.value = '' } catch (e) { error.value = (e as Error).message }
}
watch(() => props.state.lastHour, load, { immediate: true })
// past-league outlooks appear once the archive is in
watch(() => props.state.hoursMissing === 0, load)

/** Below one divine traded per hour a price is easy to move and hard to act on. */
const isLiquid = (r: MarketRow) => r.flow >= (market.value?.divPrice ?? 0)
const value = {
  name: (r: MarketRow) => r.name, price: (r: MarketRow) => (unit.value === 'div' ? r.priceDiv : r.price),
  ch1: (r: MarketRow) => (unit.value === 'div' ? r.ch1Div : r.ch1), ch7: (r: MarketRow) => (unit.value === 'div' ? r.ch7Div : r.ch7),
  flow: (r: MarketRow) => (unit.value === 'div' ? r.flow / (market.value?.divPrice ?? 1) : r.flow),
  outlook: (r: MarketRow) => r.outlook?.[unit.value] ?? null,
} as Record<string, (r: MarketRow) => string | number | null>
const val = (r: MarketRow, k: string) => value[k](r) as number | null

const MINE = '★'
const categories = computed(() => [...new Set(market.value?.rows.map(r => r.category))].sort((a, b) => a.localeCompare(b)))
const rows = computed(() => {
  const q = query.value.trim().toLowerCase(), get = value[sort.value.key]
  return (market.value?.rows ?? [])
    .filter(r => (!q || r.name.toLowerCase().includes(q)) && (!category.value || (category.value === MINE ? stars(props.game).has(r.id) : r.category === category.value)) && (!liquid.value || q || category.value === MINE || isLiquid(r)))
    .sort((a, b) => {
      const x = get(a), y = get(b)
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1
      return (typeof x === 'string' ? x.localeCompare(y as string) : x - (y as number)) * sort.value.dir
    })
})
watch([query, category, liquid], () => { limit.value = 60 })
const COLUMNS = computed(() => [
  { key: 'price', label: `Prezzo (${unit.value === 'div' ? 'div' : baseLabel})` },
  { key: 'ch1', label: '24 ore' }, { key: 'ch7', label: '7 giorni' }, { key: 'flow', label: 'Scambi/ora', wide: true },
  { key: 'outlook', label: 'Storico +7 gg*', wide: true },
])
const sortBy = (key: string) => { sort.value = { key, dir: sort.value.key === key ? (-sort.value.dir as 1 | -1) : key === 'name' ? 1 : -1 } }

const picked = ref(DIVINE)
watch([market, priceOf], () => { const p = priceOf.value; if (market.value && p?.game === props.game) { priceOf.value = null; picked.value = p.id; query.value = market.value.rows.find(r => r.id === p.id)?.name ?? ''; category.value = '' } }, { immediate: true })
const pickedRow = computed(() => market.value?.rows.find(r => r.id === picked.value))
const series = ref<HistorySeries[]>([])
const compare = ref('')
const span = ref(60)
const table = ref(false)
watch([picked, () => props.state.lastHour, () => props.state.hoursMissing === 0], async () => {
  const id = picked.value
  try {
    const s = await api<HistorySeries[]>(`/history?game=${props.game}&item=${encodeURIComponent(id)}`)
    if (id === picked.value) series.value = s
  } catch (e) { error.value = (e as Error).message }
}, { immediate: true })
// a divine priced in divines is always 1
const chartUnit = computed(() => (picked.value === DIVINE ? 'base' : unit.value))
const lines = computed<Line[]>(() => series.value.map(s => ({
  key: s.league.id, label: s.league.name, role: s.current ? 'main' : s.league.id === compare.value ? 'compare' : 'context',
  points: s.points.flatMap(p => { const y = p[chartUnit.value]; return y === null ? [] : [{ x: p.day, y }] }),
})))
const past = computed(() => series.value.filter(s => !s.current).reverse())
const days = computed(() => Array.from({ length: span.value }, (_, i) => i + 1).filter(d => lines.value.some(l => l.points.some(p => p.x === d))))
function pick(id: string) {
  picked.value = id
  if (matchMedia('(max-width: 900px)').matches) document.querySelector('[data-panel=detail]')?.scrollIntoView({ behavior: 'smooth' })
}
const PANELS = [{ id: 'list', title: 'Prezzi', w: 7 }, { id: 'detail', title: 'Andamento', w: 5, beside: 'list' }]
</script>

<template>
  <p v-if="error" class="notice" role="alert">{{ error }}</p>
  <div v-if="market && !market.rows.length" class="card empty">Sto scaricando i primi prezzi da GGG. Compariranno qui tra pochi secondi.</div>
  <Board v-else-if="market" id="market" :panels="PANELS">
    <template #list><div class="stack prices">
      <div class="row">
        <input v-model="query" type="search" placeholder="Cerca un item" aria-label="Cerca un item" class="grow" />
        <select v-model="category" aria-label="Categoria"><option value="">Tutte le categorie</option><option v-if="stars(game).size" :value="MINE">★ Preferiti ({{ stars(game).size }})</option><option v-for="c in categories" :key="c">{{ c }}</option></select>
        <div class="segmented" role="group" aria-label="Valuta">
          <button :aria-pressed="unit === 'base'" @click="unit = 'base'">{{ baseLabel }}</button>
          <button :aria-pressed="unit === 'div'" @click="unit = 'div'">divine</button>
        </div>
        <label class="inline"><input v-model="liquid" type="checkbox" /> Solo item molto scambiati</label>
      </div>
      <div class="scroll">
        <table>
          <thead>
            <tr>
              <th :aria-sort="sort.key === 'name' ? (sort.dir > 0 ? 'ascending' : 'descending') : undefined"><button @click="sortBy('name')">Item</button></th>
              <th v-for="c in COLUMNS" :key="c.key" class="num" :class="{ wide: c.wide }" :aria-sort="sort.key === c.key ? (sort.dir > 0 ? 'ascending' : 'descending') : undefined">
                <button @click="sortBy(c.key)">{{ c.label }}<span v-if="sort.key === c.key" aria-hidden="true">{{ sort.dir > 0 ? ' ↑' : ' ↓' }}</span></button>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in rows.slice(0, limit)" :key="r.id" :class="{ on: r.id === picked }" @click="pick(r.id)">
              <td><div class="who"><button class="star" :aria-pressed="stars(game).has(r.id)" :aria-label="`${r.name} tra i preferiti`" @click.stop="star(game, r.id)">{{ stars(game).has(r.id) ? '★' : '☆' }}</button><Art :game="game" :name="r.name" :size="34" /><div><button class="item" :aria-pressed="r.id === picked">{{ r.name }}</button><span class="muted small">{{ r.category }}</span></div></div></td>
              <td class="num">{{ num(val(r, 'price')!) }}</td>
              <td class="num" :class="tone(val(r, 'ch1'))">{{ pct(val(r, 'ch1')) }}</td>
              <td class="num" :class="tone(val(r, 'ch7'))">{{ pct(val(r, 'ch7')) }}</td>
              <td class="num muted wide">{{ short(val(r, 'flow')!) }}</td>
              <td class="num wide" :class="tone(val(r, 'outlook'))">{{ pct(val(r, 'outlook')) }}<span v-if="r.outlook" class="muted small n">{{ r.outlook.leagues }} leghe</span></td>
            </tr>
          </tbody>
        </table>
        <p v-if="!rows.length" class="empty">Nessun item con questi filtri.</p>
      </div>
      <button v-if="rows.length > limit" @click="limit = Infinity">Mostra tutti i {{ rows.length }} item</button>
      <p class="muted small">* Variazione mediana nelle leghe passate dallo stesso giorno di lega ai 7 successivi. È una tendenza, non una previsione: ogni lega cambia drop e richiesta.</p>
    </div></template>

    <template #detail><div class="stack">
      <div class="who"><Art v-if="pickedRow" :game="game" :name="pickedRow.name" :size="56" /><div>
        <h2>{{ pickedRow?.name ?? 'Item non scambiato oggi' }} <button v-if="pickedRow" class="star" :aria-pressed="stars(game).has(picked)" :aria-label="`${pickedRow.name} tra i preferiti`" :title="stars(game).has(picked) ? 'Togli dai preferiti' : 'Tienilo d\'occhio: compare per primo nella Home'" @click="star(game, picked)">{{ stars(game).has(picked) ? '★' : '☆' }}</button></h2>
        <p v-if="pickedRow" class="muted">{{ num(pickedRow.price) }} {{ baseLabel }}<template v-if="picked !== DIVINE">, {{ num(pickedRow.priceDiv) }} divine</template></p>
        <p v-if="pickedRow" class="muted small">{{ short(val(pickedRow, 'flow')!) }} scambi all'ora<template v-if="pickedRow.outlook">, nelle leghe passate {{ pct(val(pickedRow, 'outlook')) }} nei 7 giorni dopo*</template></p>
      </div></div>
      <div class="row">
        <div class="segmented" role="group" aria-label="Periodo"><button v-for="d in [30, 60, 90]" :key="d" :aria-pressed="span === d" @click="span = d">{{ d }} giorni</button></div>
        <select v-model="compare" aria-label="Confronta con una lega passata"><option value="">Confronta con…</option><option v-for="s in past" :key="s.league.id" :value="s.league.id">{{ s.league.name }}</option></select>
        <button class="quiet" :aria-pressed="table" @click="table = !table">{{ table ? 'Grafico' : 'Tabella' }}</button>
      </div>
      <template v-if="!table">
        <LineChart :lines="lines" :max-x="span" :title="`Prezzo di ${pickedRow?.name ?? 'item'} per giorno di lega`" />
        <p class="legend small muted">
          <span><i style="background: var(--series-1)" />{{ market.league.name }}</span>
          <span v-if="compare"><i style="background: var(--series-2)" />{{ past.find(s => s.league.id === compare)?.league.name }}</span>
          <span v-if="past.length > (compare ? 1 : 0)"><i style="background: var(--context)" />Altre leghe</span>
        </p>
        <p class="small muted">Prezzo in {{ chartUnit === 'div' ? 'divine' : baseLabel }} per giorno di lega. Per le leghe passate è un'ora campione al giorno.</p>
      </template>
      <div v-else class="scroll tall">
        <table>
          <thead><tr><th class="num">Giorno</th><th v-for="l in lines" :key="l.key" class="num">{{ l.label }}</th></tr></thead>
          <tbody><tr v-for="d in days" :key="d"><td class="num">{{ d }}</td><td v-for="l in lines" :key="l.key" class="num">{{ l.points.find(p => p.x === d) ? num(l.points.find(p => p.x === d)!.y) : '–' }}</td></tr></tbody>
        </table>
      </div>
    </div></template>
  </Board>
</template>

<style scoped>
.who { display: flex; align-items: center; gap: .7rem; min-width: 0; }
.grow { flex: 1 1 12rem; }
tbody tr { cursor: pointer; }
.prices tbody tr:hover { background: var(--raised); }
.prices tbody tr.on { background: var(--raised); box-shadow: inset 2px 0 var(--accent); }
.item { all: unset; cursor: pointer; display: block; }
.item:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.n { display: block; }
.prices { container-type: inline-size; }
@container (max-width: 560px) {
  .prices .wide { display: none; }
  .prices table { min-width: 0; }
  .prices :is(th, td) { padding-inline: .3rem; }
  .prices :is(th, td):first-child { padding-left: 0; width: 100%; }
  .prices th { white-space: normal; }
  .prices .who { gap: .5rem; }
}
.legend { display: flex; flex-wrap: wrap; gap: .3rem 1.2rem; }
.legend i { display: inline-block; width: 16px; height: 2px; vertical-align: middle; margin-right: .4rem; }
.tall { max-height: 420px; overflow: auto; }
.star { padding: .1rem .25rem; border: 0; background: none; color: var(--muted); font-size: 1.05rem; line-height: 1; opacity: .55; } .star:hover, .star[aria-pressed=true] { opacity: 1; } .star[aria-pressed=true] { color: var(--unique, #d8a24a); }
</style>
