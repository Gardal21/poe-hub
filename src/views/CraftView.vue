<script setup lang="ts">
import { computed, onActivated, onMounted, ref, watch } from 'vue'
import type { AppState, BuildEntry, CraftBase, CraftPlan, CraftSeries, Game, GameState } from '../../shared/types.ts'
import TradeSearch from '../TradeSearch.vue'
import { gameText, tradeCategory } from '../gametext.ts'
import { api, num, short } from '../lib.ts'
import { parseItem, type Item } from '../parsers/index.ts'
import Art from '../ui/Art.vue'
import Board from '../ui/Board.vue'
import Both from '../ui/Both.vue'
import { tryOn, type TryOn } from '../ui/tryon.ts'
import { craftRequest } from '../ui/request.ts'
import { mend, slotName } from '../why.ts'

const props = defineProps<{ game: Game; state: GameState; app: AppState }>()
const INFLUENCES = [['', 'Nessuna'], ['shaper', 'Shaper'], ['elder', 'Elder'], ['crusader', 'Crusader'], ['basilisk', 'Hunter'], ['eyrie', 'Redeemer'], ['adjudicator', 'Warlord']]
const bases = ref<CraftBase[] | null>(null)
const type = ref('')
const base = ref('')
const ilvl = ref(84)
const influence = ref('')
const pool = ref<CraftSeries[] | null>(null)
/** key -> worst tier accepted */
const wants = ref(new Map<string, number>())
const present = ref(new Set<string>())
const filler = ref({ prefixes: 0, suffixes: 0 })
const find = ref('')
const plan = ref<CraftPlan | null>(null)
const target = ref<Item | null>(null)
const buy = ref<number | null>(null)
const busy = ref(false)
const error = ref('')
const poe1 = props.game === 'poe1'

const types = computed(() => [...new Set((bases.value ?? []).map(b => b.type))])
const choices = computed(() => (bases.value ?? []).filter(b => b.type === type.value))
/** what the build asked for, chosen as soon as the modifiers of its base are in */
let pending: NonNullable<typeof craftRequest.value> | null = null
const from = ref('')
const build = ref<BuildEntry | null>(null)
onActivated(async () => { build.value = (await api<BuildEntry[]>(`/builds?game=${props.game}`).catch(() => [])).find(b => b.active) ?? null })
onMounted(async () => {
  if (!props.state.engine) return
  try { bases.value = await api<CraftBase[]>(`/craft/bases?game=${props.game}`); 
    const ask = craftRequest.value?.game === props.game ? craftRequest.value : null
    craftRequest.value = null
    type.value = ask && types.value.includes(ask.type) ? ask.type : 'Ring'
    if (ask) { pending = ask; from.value = ask.slot }
  } catch (e) { error.value = (e as Error).message }
})
watch(type, () => { if (pending && choices.value.some(b => b.name === pending!.base)) { base.value = pending.base; ilvl.value = pending.ilvl } else base.value = choices.value[0]?.name ?? '' })
const setup = computed(() => ({ game: props.game, base: base.value, ilvl: ilvl.value, influence: influence.value }))
let ticket = 0
watch(setup, async s => {
  if (!s.base) return
  const mine = ++ticket
  try {
    const p = await api<CraftSeries[]>('/craft/pool', s)
    if (mine !== ticket) return
    pool.value = p; error.value = ''
    if (pending?.base === s.base) {
      wants.value = new Map(pending.wants.flatMap(w => { const x = p.find(y => y.key === w.key); return x ? [[w.key, Math.min(w.tier, x.tiers.length)] as [string, number]] : [] }))
      pending = null
    }
    // keep the choices that still exist on the new base
    wants.value = new Map([...wants.value].flatMap(([k, t]) => { const x = p.find(y => y.key === k); return x ? [[k, Math.min(t, x.tiers.length)] as [string, number]] : [] }))
    present.value = new Set([...present.value].filter(k => wants.value.has(k)))
  } catch (e) { if (mine === ticket) { pool.value = null; error.value = (e as Error).message } }
})
watch([setup, wants, present, filler], () => { plan.value = null; target.value = null; effect.value = null; said.value = '' }, { deep: true })

const sides = computed(() => (['Prefix', 'Suffix'] as const).map(side => ({ side, title: side === 'Prefix' ? 'Prefissi' : 'Suffissi',
  list: (pool.value ?? []).filter(s => s.side === side && s.tiers.some(t => t.text.join(' ').toLowerCase().includes(find.value.toLowerCase()))) })))
const chosen = computed(() => (pool.value ?? []).filter(s => wants.value.has(s.key)))
function toggle(s: CraftSeries) {
  const w = new Map(wants.value)
  if (!w.delete(s.key)) w.set(s.key, Math.min(2, s.tiers.length))
  wants.value = w
  present.value = new Set([...present.value].filter(k => w.has(k)))
}
const setTier = (k: string, t: number) => { wants.value = new Map(wants.value).set(k, t) }
const setPresent = (k: string) => { const p = new Set(present.value); if (!p.delete(k)) p.add(k); present.value = p }

async function calculate() {
  busy.value = true
  try {
    plan.value = await api<CraftPlan>('/craft/plan', { ...setup.value, wants: [...wants.value].map(([key, tier]) => ({ key, tier })), present: [...present.value], ...filler.value })
    error.value = ''
    const mods = chosen.value.map(s => { const tier = wants.value.get(s.key)!; return { type: s.side, affix: s.tiers[tier - 1].affix, tier, lines: s.tiers[tier - 1].text } })
    void tryIt().catch(e => { error.value = (e as Error).message })
    target.value = await parseItem(props.game, gameText(props.game, { type: type.value, base: base.value, ilvl: ilvl.value, mods }, 0)).catch(() => null)
  } catch (e) { error.value = (e as Error).message } finally { busy.value = false }
}

// ---- what the finished item does to the build
const effect = ref<TryOn | null>(null), at = ref(0), said = ref('')
const baseNow = computed(() => choices.value.find(b => b.name === base.value))
const result = computed(() => gameText(props.game, { type: type.value, base: base.value, ilvl: ilvl.value, implicit: baseNow.value?.implicit, quality: baseNow.value?.quality, mods: chosen.value.map(s => { const tier = wants.value.get(s.key)!; return { type: s.side, affix: s.tiers[tier - 1].affix, tier, lines: s.tiers[tier - 1].text } }) }))
const worn = computed(() => effect.value?.slots[at.value] ?? null)
async function tryIt() {
  effect.value = null; at.value = 0
  if (!build.value || !chosen.value.length) return
  const raw = result.value, r = await tryOn(build.value.id, raw)
  if (raw !== result.value) return
  const i = r.slots.findIndex(s => s.slot === from.value)
  effect.value = r; at.value = i < 0 ? r.best : i
}
async function put() {
  try { await api('/build/change', { id: build.value!.id, items: [{ slot: worn.value!.slot, raw: result.value }] }); said.value = 'È nella build con roll medi, e il cambio è nel diario.' } catch (e) { error.value = (e as Error).message }
}
const unit = props.state.config.base.label
const inDiv = (n: number | null) => (n === null || !plan.value?.divPrice ? null : n / plan.value.divPrice)
/** Small sums in the base currency, large ones in divines. */
const cost = (n: number | null) => { const d = inDiv(n); return n === null ? 'prezzo mancante' : d !== null && d >= 1 ? `${short(d)} div` : `${num(n)} ${unit}` }
const best = computed(() => plan.value?.methods.find(m => m.cost !== null))
const verdict = computed(() => {
  const craft = inDiv(best.value?.cost ?? null)
  if (craft === null || !buy.value) return ''
  const r = craft / buy.value
  return r > 1.1 ? `Conviene comprarlo: craftarlo costa in media ${num(craft)} divine, ${num(r)} volte tanto.`
    : r < 0.7 ? `Conviene craftarlo: costa in media ${num(craft)} divine. Con sfortuna può arrivare a ${num(craft * best.value!.unlucky / best.value!.tries)}.`
      : `Siamo lì: craftarlo costa in media ${num(craft)} divine, ma con il rischio di spendere molto di più. Comprarlo è più sicuro.`
})
const odds = (p: number) => (p >= 1 ? 'sicuro' : p > 0.1 ? `${num(p * 100)}%` : `1 su ${short(1 / p)}`)
const slotsLeft = (side: string) => Math.max(0, 3 - chosen.value.filter(s => s.side === side).length)
const cheapest = computed(() => Math.max(1e-9, ...(plan.value?.methods ?? []).map(m => m.cost ?? 0)))
const PANELS = computed(() => [{ id: 'mods', title: 'Cosa vuoi ottenere', w: 7 }, { id: 'goal', title: 'L\'item che vuoi', w: 5 }, { id: 'plan', title: poe1 ? 'Metodi, dal meno caro' : 'Prossima orb', w: 5 }, { id: 'build', title: build.value ? `Con la tua build ${build.value.name}` : 'Con la tua build', w: 7 }, { id: 'buy', title: poe1 ? 'Craftare o comprare' : 'Cercalo già fatto', w: 5 }].filter(p => plan.value || p.id === 'mods' || p.id === 'goal'))
</script>

<template>
  <section v-if="!state.engine" class="card stack">
    <h2>Mancano i dati dei mod</h2>
    <p>Arrivano con il motore di Path of Building. Installalo dalla <a :href="`#${game}/lega`">pagina Lega</a>.</p>
  </section>
  <template v-else>
    <p v-if="error" class="notice" role="alert">{{ error }}</p>
    <p v-if="!poe1" class="notice">In PoE 2 i pesi dei mod non sono pubblici. Qui ogni tier conta uguale: usa le percentuali per confrontare le orb tra loro, non come probabilità vere. Di solito i tier alti escono più di rado di così.</p>
    <p v-if="!bases && !error" class="muted" role="status">Leggo i mod dai dati di gioco…</p>
    <Board v-if="bases" id="craft" :panels="PANELS">
      <template #mods><div class="stack">
        <div class="row">
          <label>Tipo <select v-model="type"><option v-for="t in types" :key="t">{{ t }}</option></select></label>
          <label class="grow">Base <select v-model="base"><option v-for="b in choices" :key="b.name" :value="b.name">{{ b.name }} (liv. {{ b.level }})</option></select></label>
          <label>Livello item <input v-model.number="ilvl" type="number" min="1" max="100" class="short" /></label>
          <label v-if="poe1">Influenza <select v-model="influence"><option v-for="[v, t] in INFLUENCES" :key="v" :value="v">{{ t }}</option></select></label>
        </div>
        <input v-model="find" type="search" placeholder="Cerca un mod, es. maximum Life" aria-label="Cerca un mod" />
        <div class="sides">
          <div v-for="s in sides" :key="s.side">
            <h3>{{ s.title }}</h3>
            <ul class="list">
              <li v-for="m in s.list" :key="m.key"><button class="mod" :aria-pressed="wants.has(m.key)" @click="toggle(m)"><span>{{ m.tiers[0].text.join(' / ') }}</span><span v-if="poe1" class="share small muted">{{ num(m.share * 100) }}%<span class="meter"><i :style="{ width: `${Math.min(100, m.share * 500)}%` }" /></span></span></button></li>
              <li v-if="!s.list.length" class="muted">Nessun mod trovato.</li>
            </ul>
          </div>
        </div>
      </div></template>

      <template #goal><div class="stack">
        <p v-if="from" class="notice ok">Dal BiS della build: {{ slotName(from, { base }).toLowerCase() }}. I mod sono già scelti, cambiali se vuoi.</p>
        <div class="target b-RARE">
          <div class="row"><Art :game="game" :base="base" :size="62" /><div><p class="name big r-RARE">{{ base }}</p><p class="muted small">Raro, livello item {{ ilvl }}</p></div></div>
          <div v-for="side in (['Prefix', 'Suffix'] as const)" :key="side" class="affixes">
            <h4>{{ side === 'Prefix' ? 'Prefissi' : 'Suffissi' }}</h4>
            <div v-for="s in chosen.filter(x => x.side === side)" :key="s.key" class="want">
              <p>{{ s.tiers[wants.get(s.key)! - 1].text.join(' / ') }}<span v-if="s.bench" class="muted small block">al banco: {{ s.bench }}</span></p>
              <select :value="wants.get(s.key)" :aria-label="`Tier minimo di ${s.tiers[0].text[0]}`" @change="setTier(s.key, Number(($event.target as HTMLSelectElement).value))"><option v-for="(t, i) in s.tiers" :key="i" :value="i + 1">T{{ i + 1 }}{{ i ? ' o meglio' : '' }}</option></select>
              <button class="quiet" :aria-label="`Togli ${s.tiers[0].text[0]}`" @click="toggle(s)">✕</button>
              <label v-if="!poe1" class="inline small has"><input type="checkbox" :checked="present.has(s.key)" @change="setPresent(s.key)" /> È già sull'item</label>
            </div>
            <p v-for="i in slotsLeft(side)" :key="i" class="slot muted small">{{ side === 'Prefix' ? 'prefisso' : 'suffisso' }} libero</p>
          </div>
        </div>
        <div v-if="!poe1 && chosen.length" class="row">
          <label>Altri prefissi già presenti <input v-model.number="filler.prefixes" type="number" min="0" max="3" class="short" /></label>
          <label>Altri suffissi già presenti <input v-model.number="filler.suffixes" type="number" min="0" max="3" class="short" /></label>
        </div>
        <div class="row"><button class="primary" :disabled="!chosen.length || busy" @click="calculate">{{ busy ? 'Calcolo…' : poe1 ? 'Calcola costi ed effetto' : 'Confronta le orb' }}</button><span v-if="!chosen.length" class="muted small">Scegli i mod dall'elenco.</span></div>
      </div></template>

      <template #plan><template v-if="plan && poe1">
        <p v-if="!plan.methods.length" class="empty">Nessun metodo semplice arriva a questa combinazione. Prova con meno mod o tier più bassi e aggiungi il resto al banco.</p>
        <template v-else>
          <ol class="list ways"><li v-for="(m, i) in plan.methods" :key="m.name + m.detail" :class="{ first: !i }">
            <div class="row spread"><b>{{ m.name }}</b><b class="num">{{ cost(m.cost) }}</b></div>
            <span v-if="m.cost !== null" class="meter"><i :style="{ width: `${Math.max(1, (m.cost / cheapest) * 100)}%` }" /></span>
            <p class="muted small">{{ m.detail }}</p>
            <p class="small">{{ short(Math.max(1, m.tries)) }} tentativi in media, {{ short(Math.max(1, m.unlucky)) }} se va male. {{ cost(m.each) }} l'uno.</p>
          </li></ol>
          <p class="muted small">"Se va male" sono i tentativi che bastano 9 volte su 10. Prezzi del currency exchange, base esclusa. I pesi sono quelli dei dati di gioco. Per la Alteration si assume che metà dei riroll dia due mod.</p>
        </template>
      </template><template v-else-if="plan">
        <p v-if="!plan.orbs.length" class="empty">{{ chosen.every(s => present.has(s.key)) ? 'Hai già tutti i mod scelti.' : 'Nessuna orb può dare questi mod adesso. Controlla gli affissi già presenti: un item magico ne ha uno o due, un raro almeno tre.' }}</p>
        <template v-else>
          <ol class="list ways"><li v-for="(o, i) in plan.orbs" :key="o.name" :class="{ first: !i }">
            <div class="orb"><Art :game="game" :name="o.name" :size="36" /><div><b>{{ o.name }}</b><p v-if="o.note" class="muted small">{{ o.note }}</p></div><div class="num"><b>{{ odds(o.chance) }}</b><p class="muted small">{{ cost(o.perHit) }} a successo, {{ cost(o.each) }} a colpo</p></div></div>
          </li></ol>
          <p class="muted small">Quando un mod esce, spunta "È già sull'item" e ricalcola: l'hub ti dice l'orb successiva. Il costo a successo non comprende rimuovere i mod sbagliati né le basi perse.</p>
        </template>
      </template></template>

      <template #build>
        <p v-if="!build" class="empty">Importa una build per vedere cosa cambia con questo item.</p>
        <p v-else-if="!effect" class="muted" role="status">Provo l'item sulla build…</p>
        <p v-else-if="!worn" class="muted">{{ effect.compared.error ?? 'La build non può equipaggiarlo' }}.</p>
        <div v-else class="stack">
          <div v-if="effect.slots.length > 1" class="segmented" role="group" aria-label="Slot"><button v-for="(s, i) in effect.slots" :key="s.slot" :aria-pressed="at === i" @click="at = i">{{ slotName(s.slot) }}</button></div>
          <p class="muted small">Base e mod scelti, a roll medi{{ baseNow?.quality ? ', con 20% di qualità e senza rune' : '' }}, al posto di {{ worn.replaces ?? 'uno slot vuoto' }}.</p>
          <Both :key="worn.slot" :c="worn" :goal-first="!!from" />
          <p v-if="(worn.now ?? worn).problems.length" class="notice"><b>Se lo metti oggi:</b> {{ mend((worn.now ?? worn).problems, effect.goal, worn.slot) }}.</p>
          <div v-if="!build.fromPob" class="row"><button @click="put">L'ho craftato, mettilo nella build</button></div>
          <p v-if="said" class="up" role="status">{{ said }} <a :href="`#${game}/build/diario`">Apri il diario</a></p>
        </div>
      </template>

      <template #buy><div v-if="target" class="stack">
        <TradeSearch :game="game" :league="state.config.current" :item="target" :category="tradeCategory(type)" :share="100" />
        <template v-if="poe1 && best">
          <label class="buy">Prezzo più basso che trovi, in divine <input v-model.number="buy" type="number" min="0" step="any" /></label>
          <p v-if="verdict" role="status"><strong>{{ verdict }}</strong></p>
        </template>
      </div></template>
    </Board>
  </template>
</template>

<style scoped>
.sides { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1.2rem; } .sides ul { margin-top: .4rem; max-height: 540px; overflow: auto; }
.mod { width: 100%; display: flex; justify-content: space-between; align-items: center; gap: .7rem; text-align: left; white-space: normal; font-size: .89rem; padding: .32rem .55rem; border: 0; border-left: 3px solid transparent; border-radius: 0 6px 6px 0; background: none; }
.mod:hover { background: var(--raised); } .mod[aria-pressed='true'] { background: color-mix(in srgb, var(--accent) 14%, transparent); border-color: var(--accent); }
.share { flex: none; width: 3.4rem; text-align: right; font-variant-numeric: tabular-nums; } .share .meter { height: 3px; }
.target { display: grid; gap: .8rem; padding: .9rem; border-radius: 9px; background: var(--sunk); border: 1px solid color-mix(in srgb, var(--edge) 35%, var(--line)); } .big { font-size: 1.25rem; }
.affixes { display: grid; gap: .35rem; } .want { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; gap: .1rem .5rem; padding: .35rem .3rem .35rem .7rem; border-radius: 7px; background: var(--raised); } .want p { color: #a9b4f5; font-size: .92rem; } .want select { padding: .2rem .4rem; font-size: .85rem; } .has { grid-column: 1 / -1; }
.slot { padding: .35rem .7rem; border: 1px dashed var(--line-strong); border-radius: 7px; }
.ways li { display: grid; gap: .25rem; padding: .7rem 0; border-top: 1px solid var(--line); } .ways .first { border: 0; padding-top: 0; } .ways .first b { color: var(--accent); } .ways + p { margin-top: .6rem; }
.orb { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: .7rem; align-items: center; } .orb .num { white-space: normal; }
.short { width: 5.5rem; } .buy { max-width: 16rem; }
@media (max-width: 600px) { .sides { grid-template-columns: minmax(0, 1fr); } .sides ul { max-height: 300px; } }
</style>
