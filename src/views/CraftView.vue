<script setup lang="ts">
import { computed, onActivated, onMounted, ref, watch } from 'vue'
import type { AppState, BuildEntry, CraftBase, CraftItem, CraftMod, CraftPlan, CraftPool, CraftSeries, Game, GameState } from '../../shared/types.ts'
import TradeSearch from '../TradeSearch.vue'
import Bench from '../craft/Bench.vue'
import ModTable from '../craft/ModTable.vue'
import RouteView from '../craft/RouteView.vue'
import { brief, money as moneyIn } from '../craft/words.ts'
import { gameText, tradeCategory } from '../gametext.ts'
import { api, num } from '../lib.ts'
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
const basePrice = ref(1)
const pool = ref<CraftPool | null>(null)
/** key -> worst tier accepted */
const wants = ref(new Map<string, number>())
const plan = ref<CraftPlan | null>(null)
const route = ref('best')
const target = ref<Item | null>(null)
const buy = ref<number | null>(null)
const busy = ref(false)
const looking = ref(false)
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
  try { bases.value = await api<CraftBase[]>(`/craft/bases?game=${props.game}`)
    const ask = craftRequest.value?.game === props.game ? craftRequest.value : null
    craftRequest.value = null
    type.value = ask && types.value.includes(ask.type) ? ask.type : 'Ring'
    if (ask) { pending = ask; from.value = ask.slot }
  } catch (e) { error.value = (e as Error).message }
})
watch(type, () => {
  if (choices.value.some(b => b.name === base.value)) return
  if (pending && choices.value.some(b => b.name === pending!.base)) { base.value = pending.base; ilvl.value = pending.ilvl } else base.value = choices.value[0]?.name ?? ''
})
const setup = computed(() => ({ game: props.game, base: base.value, ilvl: ilvl.value, influence: influence.value }))
let ticket = 0
watch(setup, async s => {
  if (!s.base) return
  const mine = ++ticket
  try {
    const p = await api<CraftPool>('/craft/pool', s), series = (key: string) => p.list.find(y => y.key === key)
    if (mine !== ticket) return
    pool.value = p; error.value = ''
    if (pending?.base === s.base) { wants.value = new Map(pending.wants.map(w => [w.key, w.tier])); pending = null }
    // keep the choices that still exist on the new base
    wants.value = new Map([...wants.value].flatMap(([k, t]) => { const x = series(k); return x ? [[k, Math.min(t, x.tiers.length)] as [string, number]] : [] }))
    if (pasted.value) read()
  } catch (e) { if (mine === ticket) { pool.value = null; error.value = (e as Error).message } }
})

const chosen = computed(() => [...wants.value.keys()].flatMap(k => pool.value?.list.find(s => s.key === k) ?? []))
const names = computed(() => chosen.value.map(s => brief(s.tiers[0].text)))
const warn = ref('')
function toggle(s: CraftSeries) {
  const w = new Map(wants.value)
  warn.value = ''
  if (!w.delete(s.key)) {
    if (chosen.value.filter(x => x.side === s.side).length >= 3) { warn.value = `Hai già scelto 3 ${s.side === 'Prefix' ? 'prefissi' : 'suffissi'}: togline uno.`; return }
    const twin = chosen.value.find(x => x.group === s.group && x.side === s.side)
    if (twin) { warn.value = `Non può stare insieme a "${brief(twin.tiers[0].text)}": il gioco li esclude a vicenda.`; return }
    w.set(s.key, Math.min(2, s.tiers.length))
  }
  wants.value = w
}
const setTier = (k: string, t: number) => { if (wants.value.has(k)) wants.value = new Map(wants.value).set(k, t) }

// ---- where the work starts: a white base, or an item already in hand
const owned = ref(false), rare = ref(true), present = ref(new Set<string>()), filler = ref({ prefixes: 0, suffixes: 0 }), text = ref(''), pasted = ref<Item | null>(null), unknown = ref(0), mine = ref<CraftItem | null>(null)
watch(wants, w => { present.value = new Set([...present.value].filter(k => w.has(k))) })
const setPresent = (k: string) => { const p = new Set(present.value); if (!p.delete(k)) p.add(k); present.value = p }
const stub = (side: 'Prefix' | 'Suffix', n: number): CraftMod[] => Array.from({ length: Math.min(3, Math.max(0, n || 0)) }, (_, i) => ({ key: `altro-${side}-${i}`, side, group: `altro-${side}-${i}`, tier: 0, level: 1, affix: '', text: [side === 'Prefix' ? 'un altro prefisso' : 'un altro suffisso'] }))
const start = computed<CraftItem>(() => {
  if (!owned.value) return { rarity: 0, mods: [] }
  if (mine.value) return mine.value
  const mods = [...chosen.value.filter(s => present.value.has(s.key)).map((s): CraftMod => { const tier = wants.value.get(s.key)!, t = s.tiers[tier - 1]; return { key: s.key, side: s.side, group: s.group, tier, level: t.level, affix: t.affix, text: t.text } }), ...stub('Prefix', filler.value.prefixes), ...stub('Suffix', filler.value.suffixes)]
  return { rarity: rare.value ? 2 : mods.length ? 1 : 0, mods }
})
const skeleton = (lines: string[]) => lines.join('/').replace(/[+-]?\(?-?\d[\d.]*(?:-[\d.]+)?\)?/g, '#').replace(/\s+/g, ' ').toLowerCase()
/** Whether every value of a line falls in the range of its tier. */
const within = (tier: string[], lines: string[]) => { const got = lines.join('/').match(/-?\d[\d.]*/g) ?? []; return [...tier.join('/').matchAll(/\((-?\d[\d.]*)-(-?\d[\d.]*)\)|-?\d[\d.]*/g)].every((r, i) => { const v = Math.abs(Number(got[i])), [lo, hi] = [r[1] ?? r[0], r[2] ?? r[0]].map(x => Math.abs(Number(x))).sort((a, b) => a - b); return v >= lo && v <= hi }) }
/** Finds the modifiers of a pasted item among those of its base. */
function read() {
  const it = pasted.value
  if (!it || !pool.value) return
  const found = it.mods.filter(m => m.side).map((m, i): CraftMod => {
    const side = m.side === 'prefix' ? 'Prefix' : 'Suffix', lines = m.lines.map(l => l.text), flags = { ...(/fractured/.test(m.type) ? { fractured: true } : {}), ...(/crafted/.test(m.type) ? { crafted: true } : {}) }
    // the name says the tier; when it is not among ours, the values do
    const same = pool.value!.list.flatMap(s => (s.side === side ? s.tiers.map((t, at) => ({ s, t, at })) : [])).filter(x => skeleton(x.t.text) === skeleton(lines))
    const hit = same.find(x => x.t.affix === m.name) ?? same.find(x => within(x.t.text, lines))
    return hit ? { key: hit.s.key, side, group: hit.s.group, tier: hit.at + 1, level: hit.t.level, affix: hit.t.affix, text: lines, ...flags } : { key: `altro-${i}`, side, group: `altro-${i}`, tier: 0, level: 1, affix: m.name ?? '', text: lines, ...flags }
  })
  unknown.value = found.filter(m => !m.tier && !m.crafted).length
  mine.value = { rarity: it.rarity === 'Rare' ? 2 : it.rarity === 'Magic' ? 1 : 0, mods: found }
}
async function paste() {
  try {
    const it = await parseItem(props.game, text.value), b = (bases.value ?? []).find(x => x.name.replace(/ \(.+\)$/, '') === it.base)
    if (it.needsAdvanced) throw new Error('Copialo dal gioco con Ctrl+Alt+C, così ci sono anche i nomi dei mod.')
    if (it.rarity === 'Unique' || it.corrupted) throw new Error(it.corrupted ? 'È corrotto: non si può più craftare.' : 'Un unico non si crafta.')
    if (!b) throw new Error(`Non trovo la base ${it.base} tra quelle craftabili.`)
    pasted.value = it; mine.value = null; error.value = ''
    const same = base.value === b.name && (!it.itemLevel || ilvl.value === it.itemLevel)
    base.value = b.name; type.value = b.type
    if (it.itemLevel) ilvl.value = it.itemLevel
    if (same) read()
  } catch (e) { error.value = (e as Error).message }
}
const forget = () => { pasted.value = null; mine.value = null; text.value = '' }

// ---- the strategy
const wanted = computed(() => [...wants.value].map(([key, tier]) => ({ key, tier })))
const request = computed(() => ({ ...setup.value, wants: wanted.value, basePrice: Number(basePrice.value) || 0 }))
watch([request, start], () => { plan.value = null; route.value = 'best'; target.value = null; effect.value = null; said.value = '' }, { deep: true })
const asked = ref<{ request: Record<string, unknown>; start: CraftItem } | null>(null)
async function calculate() {
  const q = JSON.stringify([request.value, start.value]), still = () => q === JSON.stringify([request.value, start.value]), body = { ...request.value, item: start.value }
  busy.value = true
  try {
    const p = await api<CraftPlan>('/craft/plan', body)
    if (!still()) return
    asked.value = { request: request.value, start: start.value }
    plan.value = p; error.value = ''
    void tryIt().catch(e => { error.value = (e as Error).message })
    void parseItem(props.game, gameText(props.game, { type: type.value, base: base.value, ilvl: ilvl.value, mods: finished.value }, 0)).then(t => { if (still()) target.value = t }, () => null)
    if (!p.routes.length) return
    // the others take longer: the best one is already on screen
    looking.value = true
    void api<CraftPlan>('/craft/plan', { ...body, more: true }, { quiet: true }).then(o => { if (still() && plan.value) plan.value = { ...plan.value, routes: [plan.value.routes[0], ...o.routes] } }, () => null).finally(() => { looking.value = false })
  } catch (e) { error.value = (e as Error).message } finally { busy.value = false }
}
const current = computed(() => plan.value?.routes.find(r => r.id === route.value) ?? plan.value?.routes[0])
const finished = computed(() => chosen.value.map(s => { const tier = wants.value.get(s.key)!; return { type: s.side, affix: s.tiers[tier - 1].affix, tier, lines: s.tiers[tier - 1].text } }))

// ---- what the finished item does to the build
const effect = ref<TryOn | null>(null), at = ref(0), said = ref('')
const baseNow = computed(() => choices.value.find(b => b.name === base.value))
const result = computed(() => gameText(props.game, { type: type.value, base: base.value, ilvl: ilvl.value, implicit: baseNow.value?.implicit, quality: baseNow.value?.quality, mods: finished.value }))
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
const cost = computed(() => moneyIn(unit, plan.value?.divPrice ?? null))
const verdict = computed(() => {
  const best = plan.value?.routes[0], craft = inDiv(best?.cost ?? null)
  if (!best || craft === null || !buy.value) return ''
  const r = craft / buy.value
  return r > 1.1 ? `Conviene comprarlo: craftarlo costa in media ${num(craft)} divine, ${num(r)} volte tanto.`
    : r < 0.7 ? `Conviene craftarlo: costa in media ${num(craft)} divine. Con sfortuna può arrivare a ${num(inDiv(best.unlucky)!)}.`
      : `Siamo lì: craftarlo costa in media ${num(craft)} divine, ma con il rischio di spendere molto di più. Comprarlo è più sicuro.`
})
const slotsLeft = (side: string) => Math.max(0, 3 - chosen.value.filter(s => s.side === side).length)
const PANELS = computed(() => [{ id: 'mods', title: 'Mod, pesi e chance', w: 8 }, { id: 'goal', title: 'L\'item che vuoi', w: 4 }, { id: 'plan', title: 'Strategia migliore', w: 7 }, { id: 'bench', title: 'Banco di prova', w: 5 }, { id: 'build', title: build.value ? `Con la tua build ${build.value.name}` : 'Con la tua build', w: 7 }, { id: 'buy', title: 'Craftare o comprare', w: 5 }].filter(p => plan.value || ['mods', 'goal', 'bench'].includes(p.id)))
</script>

<template>
  <section v-if="!state.engine" class="card stack">
    <h2>Mancano i dati dei mod</h2>
    <p>Arrivano con il motore di Path of Building. Installalo dalla <a :href="`#${game}/lega`">pagina Lega</a>.</p>
  </section>
  <template v-else>
    <p v-if="error" class="notice" role="alert">{{ error }}</p>
    <p v-if="!bases && !error" class="muted" role="status">Leggo i mod dai dati di gioco…</p>
    <Board v-if="bases" id="craft" :panels="PANELS">
      <template #mods><div class="stack">
        <div class="row">
          <label>Tipo <select v-model="type"><option v-for="t in types" :key="t">{{ t }}</option></select></label>
          <label class="grow">Base <select v-model="base"><option v-for="b in choices" :key="b.name" :value="b.name">{{ b.name }} (liv. {{ b.level }})</option></select></label>
          <label>Livello item <input v-model.number="ilvl" type="number" min="1" max="100" class="short" /></label>
          <label v-if="poe1">Influenza <select v-model="influence"><option v-for="[v, t] in INFLUENCES" :key="v" :value="v">{{ t }}</option></select></label>
        </div>
        <ModTable v-if="pool" :game="game" :pool="pool" :wants="wants" :money="cost" @toggle="toggle" @tier="setTier" />
        <p v-else-if="!error" class="muted" role="status">Leggo i mod della base…</p>
      </div></template>

      <template #goal><div class="stack">
        <p v-if="from" class="notice ok">Dal BiS della build: {{ slotName(from, { base }).toLowerCase() }}. I mod sono già scelti, cambiali se vuoi.</p>
        <div class="target b-RARE">
          <div class="row"><Art :game="game" :base="base" :size="62" /><div><p class="name big r-RARE">{{ base }}</p><p class="muted small">Raro, livello item {{ ilvl }}</p></div></div>
          <div v-for="side in (['Prefix', 'Suffix'] as const)" :key="side" class="affixes">
            <h4>{{ side === 'Prefix' ? 'Prefissi' : 'Suffissi' }}</h4>
            <div v-for="s in chosen.filter(x => x.side === side)" :key="s.key" class="want">
              <p>{{ s.tiers[wants.get(s.key)! - 1].text.join(' / ') }}<span v-if="s.bench" class="muted small block">al banco: {{ s.bench.text }}</span></p>
              <select :value="wants.get(s.key)" :aria-label="`Tier minimo di ${s.tiers[0].text[0]}`" @change="setTier(s.key, Number(($event.target as HTMLSelectElement).value))"><option v-for="(t, i) in s.tiers" :key="i" :value="i + 1">T{{ i + 1 }}{{ i ? ' o meglio' : '' }}</option></select>
              <button class="quiet" :aria-label="`Togli ${s.tiers[0].text[0]}`" @click="toggle(s)">✕</button>
            </div>
            <p v-for="i in slotsLeft(side)" :key="i" class="slot muted small">{{ side === 'Prefix' ? 'prefisso' : 'suffisso' }} libero</p>
          </div>
        </div>
        <p v-if="warn" class="notice" role="alert">{{ warn }}</p>
        <div class="segmented" role="group" aria-label="Da dove parti"><button :aria-pressed="!owned" @click="owned = false">Parto da una base bianca</button><button :aria-pressed="owned" @click="owned = true">Ho già un item</button></div>
        <div v-if="owned && mine" class="stack tight">
          <p class="small"><b>{{ mine.rarity === 2 ? 'Raro' : mine.rarity ? 'Magico' : 'Bianco' }}</b> con {{ mine.mods.length }} mod letti dall'item incollato. <span v-if="unknown" class="muted">{{ unknown === 1 ? 'Uno non è tra quelli della base: conta come mod che non serve.' : `${unknown} non sono tra quelli della base: contano come mod che non servono.` }}</span></p>
          <ul class="list have"><li v-for="m in mine.mods" :key="m.key"><span class="small muted">{{ m.side === 'Prefix' ? 'P' : 'S' }}{{ m.tier ? ` T${m.tier}` : '' }}</span><span>{{ m.text.join(' / ') }}</span></li></ul>
          <div class="row"><button class="quiet" @click="forget">Togli questo item</button></div>
        </div>
        <div v-else-if="owned" class="stack tight">
          <label>Copialo dal gioco con Ctrl+Alt+C e incollalo qui <textarea v-model="text" rows="3" placeholder="Item Class: …" /></label>
          <div class="row"><button :disabled="!text.trim()" @click="paste">Leggi l'item</button></div>
          <p class="muted small">Oppure dillo a mano:</p>
          <label v-for="s in chosen" :key="s.key" class="inline small"><input type="checkbox" :checked="present.has(s.key)" @change="setPresent(s.key)" /> ha già {{ brief(s.tiers[0].text) }}</label>
          <div class="row"><label>Rarità <select v-model="rare"><option :value="true">Raro</option><option :value="false">Magico o bianco</option></select></label><label>Altri prefissi <input v-model.number="filler.prefixes" type="number" min="0" max="3" class="short" /></label><label>Altri suffissi <input v-model.number="filler.suffixes" type="number" min="0" max="3" class="short" /></label></div>
        </div>
        <label class="buy">Una base bianca nuova ti costa, in {{ unit }} <input v-model.number="basePrice" type="number" min="0" step="any" /></label>
        <div class="row"><button class="primary" :disabled="!chosen.length || busy" @click="calculate">{{ busy ? 'Cerco la strategia…' : 'Trova la strategia migliore' }}</button><span v-if="!chosen.length" class="muted small">Scegli i mod con il + nella tabella.</span></div>
      </div></template>

      <template #plan><div v-if="plan" class="stack">
        <p v-if="plan.done" class="empty">L'item ha già tutti i mod che vuoi.</p>
        <p v-else-if="!current" class="empty">Con i metodi che l'hub conosce non si arriva a questa combinazione da qui. Prova con meno mod, tier più bassi o una base nuova.</p>
        <template v-else>
          <div v-if="plan.routes.length > 1 || looking" class="routes" role="group" aria-label="Strategie">
            <button v-for="r in plan.routes" :key="r.id" :aria-pressed="r.id === current.id" @click="route = r.id"><span>{{ r.name }}</span><b>{{ cost(r.cost) }}</b></button>
            <p v-if="looking" class="muted small" role="status">Calcolo le alternative…</p>
          </div>
          <RouteView :game="game" :route="current" :names="names" :money="cost" :base="base" />
          <p class="muted small">Costi medi con i prezzi del currency exchange.{{ pool?.weights.kind === 'estimate' ? ' In PoE 2 i pesi dei mod sono stime, quindi anche costi e chance lo sono.' : '' }} {{ poe1 ? 'Non considera: Veiled, bestie, Recombinator, orb delle influenze ed Eldritch Chaos.' : 'Non considera: ossa dell\'Abyss, Alloy, catalizzatori e omen Homogenising.' }}<template v-if="plan.unpriced.length"> Senza prezzo, quindi esclusi: {{ plan.unpriced.join(', ') }}.</template></p>
        </template>
      </div></template>

      <template #bench><Bench v-if="pool && base" :game="game" :base="base" :request="asked && plan ? asked.request : request" :start="asked && plan ? asked.start : start" :route="route" :money="cost" /></template>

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
        <template v-if="plan?.routes.length">
          <label class="buy">Prezzo più basso che trovi, in divine <input v-model.number="buy" type="number" min="0" step="any" /></label>
          <p v-if="verdict" role="status"><strong>{{ verdict }}</strong></p>
        </template>
      </div></template>
    </Board>
  </template>
</template>

<style scoped>
.target { display: grid; gap: .8rem; padding: .9rem; border-radius: 9px; background: var(--sunk); border: 1px solid color-mix(in srgb, var(--edge) 35%, var(--line)); } .big { font-size: 1.25rem; }
.affixes { display: grid; gap: .35rem; } .want { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; gap: .1rem .5rem; padding: .35rem .3rem .35rem .7rem; border-radius: 7px; background: var(--raised); } .want p { color: #a9b4f5; font-size: .92rem; } .want select { padding: .2rem .4rem; font-size: .85rem; }
.slot { padding: .35rem .7rem; border: 1px dashed var(--line-strong); border-radius: 7px; } .tight { gap: .6rem; } textarea { width: 100%; }
.have li { display: flex; gap: .6rem; padding: .25rem 0; border-top: 1px solid var(--line); font-size: .9rem; color: #a9b4f5; } .have li > :first-child { flex: none; width: 2.6rem; }
.routes { display: grid; grid-template-columns: repeat(auto-fill, minmax(11.5rem, 1fr)); gap: .5rem; align-items: center; } .routes button { display: grid; gap: .1rem; text-align: left; white-space: normal; padding: .5rem .7rem; font-size: .88rem; } .routes button[aria-pressed='true'] { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 12%, transparent); } .routes b { font-variant-numeric: tabular-nums; }
.short { width: 5.5rem; } .buy { max-width: 18rem; }
</style>
