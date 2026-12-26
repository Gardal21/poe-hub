<script setup lang="ts">
import { computed, onActivated, onDeactivated, onUnmounted, ref, shallowRef, watch } from 'vue'
import type { BuildEntry, CraftItem, CraftMethods, CraftPlan, Game, Improve, ImproveStep, Tier, Want } from '../../shared/types.ts'
import { api } from '../lib.ts'
import Chips from '../ui/Chips.vue'
import Wait from '../ui/Wait.vue'
import { brings, slotName } from '../why.ts'
import { after, partsPrice, poor, priceOf, ranked, risky, verdict, type Price } from './advice.ts'
import { money as moneyIn } from './words.ts'

/** An item of the build, or one just pasted, as the page holds it. `item`: its modifiers, when it is one that can be crafted. */
export interface Held { name: string; base: string; rarity: string; raw: string; slot?: string; /** on the character now */ worn?: boolean; frozen: '' | 'unico' | 'corrotto' | 'specchiato'; item?: CraftItem; /** the text of one that takes no modifiers */ lines?: string[]; setup?: Record<string, unknown> }

/** What can be done to an item to make it better for the build: what each change gives, what it costs and when to stop. */
const props = defineProps<{ game: Game; build: BuildEntry; held: Held; unit: string; cost: (wants: Want[], signal: AbortSignal) => Promise<CraftMethods | CraftPlan>; /** the page says the title already */ titled?: boolean }>()
const emit = defineEmits<{ plan: [wants: Want[]]; /** what was found out about the item, for whoever shows it */ found: [r: Improve | null] }>()

const TIERS: { id: Tier; t: string }[] = [{ id: 'economico', t: 'Economico' }, { id: 'buono', t: 'Buono' }, { id: 'massimo', t: 'Massimo' }]
const stored = localStorage.getItem('tier') as Tier, tier = ref<Tier>(TIERS.some(t => t.id === stored) ? stored : 'buono')
const slot = ref(''), found = shallowRef<Improve | null>(null), prices = ref<Record<string, Price>>({}), sure = ref(false), error = ref(''), looking = ref(false)
let work = new AbortController(), soon: ReturnType<typeof setTimeout> | undefined
const question = computed(() => ({ id: props.build.id, tier: tier.value, raw: props.held.raw, slot: props.held.slot ?? (slot.value || undefined), item: props.held.item, ...props.held.setup }))
watch(() => props.held.raw, () => { slot.value = '' })
watch(question, (q, old) => {
  if (JSON.stringify(q) === JSON.stringify(old)) return
  clearTimeout(soon); work.abort(); found.value = null; prices.value = {}; sure.value = false; error.value = ''; looking.value = true
  soon = setTimeout(() => void look(), 250)
}, { immediate: true })
async function look() {
  const { signal } = work = new AbortController()
  looking.value = true
  try {
    const r = await api<Improve>('/craft/improve', question.value, { signal })
    if (signal.aborted) return
    found.value = r; looking.value = false
    await priceAll(r, signal)
  } catch (e) { if (!signal.aborted) { error.value = (e as Error).message; looking.value = false } }
}
/** The best way for each change, a few at a time. The whole item is the longest and goes last. */
async function priceAll(r: Improve, signal: AbortSignal) {
  prices.value = Object.fromEntries(r.steps.flatMap(s => { const p = partsPrice(s); return p ? [[s.id, p]] : [] }))
  const queue = r.steps.filter(s => s.wants && !prices.value[s.id])
  await Promise.all([1, 2, 3].map(async () => {
    for (let s = queue.shift(); s && !signal.aborted; s = queue.shift()) {
      let p: Price = { cost: null, none: true }
      try { p = priceOf(await props.cost(s.wants!, signal)) } catch { /* a combination the strategy cannot look for: no way known */ }
      if (signal.aborted) return
      prices.value = { ...prices.value, [s.id]: p }
    }
  }))
  if (!signal.aborted) sure.value = true
}
// what was left halfway goes on when the page comes back
const stop = () => { clearTimeout(soon); work.abort() }
onDeactivated(stop); onUnmounted(stop)
onActivated(() => { if (sure.value) return; if (found.value) { const { signal } = work = new AbortController(); void priceAll(found.value, signal) } else void look() })

const single = computed(() => (found.value ? found.value.steps.filter(s => s.kind !== 'all' && s.kind !== 'anoint') : [])), all = computed(() => found.value?.steps.find(s => s.kind === 'all') ?? null)
const money = computed(() => moneyIn(props.unit, found.value?.divPrice ?? null))
/** By gain while prices come in, so that nothing jumps; then by what each one gives for its price. */
const steps = computed(() => (sure.value ? ranked(single.value, prices.value, found.value!.divPrice) : [...single.value].sort((a, b) => Number(!!a.wants) - Number(!!b.wants) || b.gain.score - a.gain.score)))
const bare = ({ dps, ehp }: { dps: number; ehp: number }) => ({ dps, ehp, score: 0, life: 0, es: 0, problems: [], diff: [] })
/** what brings the item furthest */
const top = computed(() => all.value ?? [...single.value].sort((a, b) => b.gain.score - a.gain.score)[0])
const danger = computed(() => found.value?.steps.some(s => risky(prices.value[s.id])) ?? false)
const anoint = computed(() => found.value?.steps.some(s => s.kind === 'anoint') ?? false)
const word = computed(() => (found.value && !found.value.idle && found.value.slots.length ? verdict(found.value, prices.value, { sure: sure.value, worn: props.held.worn, frozen: props.held.frozen }) : null))
watch(found, r => emit('found', r))
const left = computed(() => single.value.concat(all.value ?? []).filter(s => s.wants && !prices.value[s.id]).length)

/** the rest on request: the first ones are the most convenient */
const FIRST = 5, more = ref(false)
const KIND: Record<ImproveStep['kind'], string> = { add: 'Aggiungi', swap: 'Sostituisci', tier: 'Alza il tier', all: 'Tutto insieme', quality: 'Qualità', catalyst: 'Catalizzatore', runes: 'Rune', reroll: 'Valori più alti', eldritch: 'Implicito eldritch', anoint: 'Anoint', bench: 'Al banco da craft (uno solo per item)' }
const SIDE = { Prefix: 'nel prefisso libero', Suffix: 'nel suffisso libero' }
const parts = (s: ImproveStep) => s.parts!.map(p => (p.qty > 1 ? `${p.name} (fino a ${p.qty})` : p.name)).join(' + ')
/** What it takes, in one line: price, how often it works, tools. */
function takes(s: ImproveStep) {
  const p = prices.value[s.id]
  if (s.kind === 'eldritch') return `Costo non calcolato: si ottiene a tentativi con ${s.id === 'Exarch' ? 'gli Eldritch Ember' : 'gli Eldritch Ichor'}, senza toccare i mod.`
  if (!p) return 'Calcolo il costo…'
  if (p.none) return `Con i metodi che l'hub conosce da qui non ci si arriva senza perdere quello che c'è${s.kind === 'all' ? ': fai un cambio alla volta' : ''}.`
  if (s.kind === 'all' && p.safe !== undefined && p.safe < .05) return 'Tutto insieme su questo item non riesce quasi mai: fai un cambio alla volta, o rifallo da zero.'
  const m = money.value(p.cost)
  if (s.parts) return `Circa ${m}, con ${parts(s)}.`
  return p.fresh ? `In media ${m}, partendo da una base nuova.` : `${m}${p.safe === undefined ? ' in media' : p.safe > .995 ? ', senza rischi' : p.safe < .01 ? ', ma non riesce quasi mai' : `, riesce nel ${Math.round(p.safe * 100)}% dei casi`}${p.how ? ` con ${p.how}` : ''}`
}
</script>

<template>
  <div class="stack">
    <div class="row spread"><h2 v-if="!titled">Cosa conviene cambiare</h2><p v-else class="muted small">Quanto vuoi spendere?</p><div class="segmented" role="group" aria-label="Quanto vuoi spendere"><button v-for="t in TIERS" :key="t.id" :aria-pressed="tier === t.id" @click="tier = t.id">{{ t.t }}</button></div></div>
    <p v-if="error" class="notice" role="alert">{{ error }}</p>
    <div v-if="found && found.slots.length > 1 && !held.slot" class="segmented" role="group" aria-label="Slot"><button v-for="s in found.slots" :key="s" :aria-pressed="found.slot === s" @click="slot = s">{{ slotName(s, held) }}</button></div>
    <Wait v-if="looking" :rows="6" art>Provo ogni mod possibile sulla tua build…</Wait>
    <p v-else-if="found?.idle" class="muted">Questo pezzo sta nel set di armi che l'abilità principale non usa: i suoi mod non cambiano danno e sopravvivenza, quindi non c'è niente da migliorare per la build.</p>
    <p v-else-if="found && !found.slots.length" class="muted">La tua build non può indossarlo, quindi non so dirti quali mod le servono.{{ held.item ? ' Tocca un mod dell\'item per scegliere tu cosa cambiare.' : '' }}</p>
    <template v-else-if="found && word">
      <p class="verdict" :class="word.tone" role="status">{{ word.text }}<span v-if="left" class="muted small block">{{ left === 1 ? 'Manca un costo…' : `Mancano ${left} costi…` }}</span></p>
      <div v-if="!held.worn" class="small versus"><p><span class="muted">Al posto di quello che indossi, com'è adesso:</span> <Chips :c="bare(found.now)" /></p><p v-if="top"><span class="muted">{{ top.kind === 'all' ? 'Portato in fondo:' : 'Con il cambio migliore:' }}</span> <Chips :c="bare({ dps: after(found.now.dps, top.gain.dps), ehp: after(found.now.ehp, top.gain.ehp) })" /></p></div>
      <ol v-if="steps.length" class="list steps">
        <li v-for="s in [...(more ? steps : steps.slice(0, FIRST)), ...(all ? [all] : [])]" :key="s.id" :class="{ poor: poor(s, prices[s.id], found.divPrice) }">
          <div class="what">
            <p v-if="s.kind === 'all'" class="small muted">Tutti i cambi che servono, insieme</p>
            <p v-for="(g, i) in s.gives" :key="i" class="mod"><span v-if="g.tier" class="tier">T{{ g.tier }}</span>{{ g.text.join(' / ') }}</p>
            <p class="small muted">{{ s.takes.length ? `al posto di ${s.takes.join('; ')}` : s.kind === 'reroll' ? 'Un Divine Orb tira di nuovo tutti i valori, anche quelli buoni.' : s.kind === 'all' ? '' : `${KIND[s.kind]}${s.kind === 'add' || s.kind === 'bench' ? ` ${SIDE[s.gives[0].side!]}` : ''}` }}</p>
            <p class="small" :class="{ muted: !prices[s.id] || prices[s.id].none, warn: risky(prices[s.id]) }">{{ takes(s) }}</p>
            <p v-if="s.risks" class="small warn">Attenzione: {{ s.risks.join('; ') }} {{ s.risks.length > 1 ? 'sono utili ma non so rifarli: si possono perdere' : 'è utile ma non so rifarlo: si può perdere' }}.</p>
            <details v-if="brings(s.gain.diff) || s.best" class="small"><summary>Dettagli</summary><div class="stack tight more-in">
              <p v-if="brings(s.gain.diff)" class="up">{{ brings(s.gain.diff) }}</p>
              <p v-if="s.best" class="muted">Il guadagno è con valori medi: con i massimi {{ s.best.dps > .5 ? `il danno sale del ${Math.round(s.best.dps)}%` : `la sopravvivenza sale del ${Math.round(s.best.ehp)}%` }}.</p>
            </div></details>
          </div>
          <div class="do"><Chips :c="{ ...s.gain, life: 0, es: 0 }" /><button v-if="s.wants && !prices[s.id]?.none" @click="emit('plan', s.wants)">Come si fa</button></div>
        </li>
      </ol>
      <div v-if="steps.length > FIRST" class="row"><button class="quiet" :aria-expanded="more" @click="more = !more">{{ more ? 'Mostra solo i primi' : `Mostra ${steps.length === FIRST + 1 ? 'un altro cambio' : `altri ${steps.length - FIRST} cambi`}` }}</button></div>
      <p v-if="danger" class="small warn">Dove il rischio è alto, non farlo sull'item che indossi: provaci su una copia, o tieni pronto un ricambio.</p>
      <p v-if="anoint" class="small">Manca l'anoint: non occupa il posto di un mod e non rovina niente. <a :href="`#${game}/build/albero`">Scegli quale nell'Albero</a>.</p>
      <details class="small muted"><summary>Come leggere questi numeri</summary><div class="stack tight more-in">
        <p v-if="found.goal">Il BiS qui vuole {{ found.goal.name }}. <a :href="`#${game}/build`">Guardalo nella Build</a>.</p>
        <p>Per ogni cambio il guadagno è rispetto all'item com'è adesso, con il resto del tuo equipaggiamento di oggi e valori medi.{{ game === 'poe2' ? ' In PoE 2 i costi sono stime: i pesi dei mod non sono pubblici.' : '' }}</p>
      </div></details>
    </template>
  </div>
</template>

<style scoped>
.mod { color: #a9b4f5; font-size: .92rem; } .tier { display: inline-block; min-width: 1.7rem; font-size: .8rem; font-weight: 600; color: var(--muted); }
.verdict { font-size: 1rem; padding-left: .8rem; border-left: 3px solid var(--line-strong); } .verdict.up { color: inherit; border-color: var(--up); } .verdict.warn { color: inherit; border-color: var(--warn); }
.versus { display: flex; flex-wrap: wrap; gap: .5rem 1.6rem; } .versus p { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; }
.steps { display: grid; gap: .5rem; } .steps > li { display: flex; gap: .5rem 1rem; padding: .65rem .8rem; border-radius: 9px; background: var(--sunk); border: 1px solid var(--line); }
.what { flex: 1; min-width: 0; display: grid; gap: .15rem; align-content: start; } .do { flex: none; display: grid; gap: .45rem; justify-items: end; align-content: start; } .poor { opacity: .8; } .more-in { padding-top: .4rem; } summary { color: var(--muted); }
@media (max-width: 560px) { .steps > li { flex-wrap: wrap; } .what { flex-basis: 100%; } .do { display: flex; width: 100%; justify-content: space-between; align-items: center; } }
</style>
