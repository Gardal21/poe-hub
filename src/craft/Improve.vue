<script setup lang="ts">
import { computed, onActivated, onDeactivated, onUnmounted, ref, shallowRef, watch } from 'vue'
import type { BuildEntry, CraftItem, CraftPlan, Game, GearItem, Improve, ImproveStep, Tier, Want } from '../../shared/types.ts'
import { api } from '../lib.ts'
import Art from '../ui/Art.vue'
import Chips from '../ui/Chips.vue'
import Wait from '../ui/Wait.vue'
import { brings, lineReason, slotName } from '../why.ts'
import { after, partsPrice, poor, priceOf, ranked, risky, verdict, type Price } from './advice.ts'
import PickItem from './PickItem.vue'
import { money as moneyIn } from './words.ts'

/** An item of the build, or one just pasted, as the page holds it. `item`: its modifiers, when it is one that can be crafted. */
export interface Held { name: string; base: string; rarity: string; raw: string; slot?: string; /** on the character now */ worn?: boolean; frozen: '' | 'unico' | 'corrotto' | 'specchiato'; item?: CraftItem; /** the text of one that takes no modifiers */ lines?: string[]; setup?: Record<string, unknown> }

/** What can be done to an item to make it better for the build: what each change gives, what it costs and when to stop. */
const props = defineProps<{ game: Game; build: BuildEntry | null; gear: GearItem[] | null; picked: string; error: string; held: Held | null; busy: boolean; unit: string; cost: (wants: Want[], route: string | undefined, signal: AbortSignal) => Promise<CraftPlan> }>()
const emit = defineEmits<{ pick: [key: string]; paste: [text: string]; plan: [wants: Want[]]; choose: [] }>()

const TIERS: { id: Tier; t: string }[] = [{ id: 'economico', t: 'Economico' }, { id: 'buono', t: 'Buono' }, { id: 'massimo', t: 'Massimo' }]
const stored = localStorage.getItem('tier') as Tier, tier = ref<Tier>(TIERS.some(t => t.id === stored) ? stored : 'buono')
const slot = ref(''), found = shallowRef<Improve | null>(null), prices = ref<Record<string, Price>>({}), sure = ref(false), error = ref(''), looking = ref(false)
let work = new AbortController(), soon: ReturnType<typeof setTimeout> | undefined
const question = computed(() => (props.held && props.build ? { id: props.build.id, tier: tier.value, raw: props.held.raw, slot: props.held.slot ?? (slot.value || undefined), item: props.held.item, ...props.held.setup } : null))
watch(() => props.held?.raw, () => { slot.value = '' })
watch(question, (q, old) => {
  if (JSON.stringify(q) === JSON.stringify(old)) return
  clearTimeout(soon); work.abort(); found.value = null; prices.value = {}; sure.value = false; error.value = ''; looking.value = !!q
  if (q) soon = setTimeout(() => void look(), 250)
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
/** One strategy for each change, a few at a time: each one takes seconds. The whole item is the longest and goes last. */
async function priceAll(r: Improve, signal: AbortSignal) {
  prices.value = Object.fromEntries(r.steps.flatMap(s => { const p = partsPrice(s); return p ? [[s.id, p]] : [] }))
  const queue = r.steps.filter(s => s.wants && !prices.value[s.id])
  await Promise.all([1, 2, 3].map(async () => {
    for (let s = queue.shift(); s && !signal.aborted; s = queue.shift()) {
      let p: Price = { cost: null, none: true }
      try {
        const best = await props.cost(s.wants!, undefined, signal)
        // when a new base is cheaper: what the item in hand would take. Not for the whole item, which would be a long wait to learn that it costs more
        const mine = s.kind !== 'all' && best.routes[0]?.steps[0]?.id === 'base' && best.more.some(m => m.id === 'mine') ? await props.cost(s.wants!, 'mine', AbortSignal.any([signal, AbortSignal.timeout(12_000)])).catch(() => null) : null
        p = priceOf(best, mine)
      } catch { /* a combination the strategy cannot look for: no way known */ }
      if (signal.aborted) return
      prices.value = { ...prices.value, [s.id]: p }
    }
  }))
  if (!signal.aborted) sure.value = true
}
// what was left halfway goes on when the page comes back
const stop = () => { clearTimeout(soon); work.abort() }
onDeactivated(stop); onUnmounted(stop)
onActivated(() => { if (!question.value || sure.value) return; if (found.value) { const { signal } = work = new AbortController(); void priceAll(found.value, signal) } else void look() })

const single = computed(() => (found.value ? found.value.steps.filter(s => s.kind !== 'all' && s.kind !== 'anoint') : [])), all = computed(() => found.value?.steps.find(s => s.kind === 'all') ?? null)
const money = computed(() => moneyIn(props.unit, found.value?.divPrice ?? null))
/** By gain while prices come in, so that nothing jumps; then by what each one gives for its price. */
const steps = computed(() => (sure.value ? ranked(single.value, prices.value, found.value!.divPrice) : [...single.value].sort((a, b) => Number(!!a.wants) - Number(!!b.wants) || b.gain.score - a.gain.score)))
const bare = ({ dps, ehp }: { dps: number; ehp: number }) => ({ dps, ehp, score: 0, life: 0, es: 0, problems: [], diff: [] })
/** what brings the item furthest */
const top = computed(() => all.value ?? [...single.value].sort((a, b) => b.gain.score - a.gain.score)[0])
const danger = computed(() => found.value?.steps.some(s => risky(prices.value[s.id])) ?? false)
const anoint = computed(() => found.value?.steps.some(s => s.kind === 'anoint') ?? false)
const word = computed(() => (found.value && !found.value.idle && found.value.slots.length ? verdict(found.value, prices.value, { sure: sure.value, worn: props.held!.worn, frozen: props.held!.frozen }) : null))
const left = computed(() => single.value.concat(all.value ?? []).filter(s => s.wants && !prices.value[s.id]).length)

/** the rest on request: the first ones are the most convenient */
const FIRST = 5, more = ref(false)
const KIND: Record<ImproveStep['kind'], string> = { add: 'Aggiungi', swap: 'Sostituisci', tier: 'Alza il tier', all: 'Tutto insieme', quality: 'Qualità', catalyst: 'Catalizzatore', runes: 'Rune', reroll: 'Valori più alti', eldritch: 'Implicito eldritch', anoint: 'Anoint', bench: 'Al banco da craft (uno solo per item)' }
const SIDE = { Prefix: 'nel prefisso libero', Suffix: 'nel suffisso libero' }
const mods = computed(() => (props.held?.item?.mods ?? []).map((m, i) => ({ m, w: found.value?.mods[i] })).sort((a, b) => a.m.side.localeCompare(b.m.side)))
const why = (w: Improve['mods'][number]) => (w.score < .5 && !w.needed?.length ? { text: 'alla build non serve: può andare via', tone: '' } : lineReason(w))
const places = computed(() => { const [p, s] = found.value?.free ?? [0, 0]; return [p && `${p} ${p > 1 ? 'prefissi' : 'prefisso'}`, s && `${s} ${s > 1 ? 'suffissi' : 'suffisso'}`].filter(Boolean).join(' e ') })
const parts = (s: ImproveStep) => s.parts!.map(p => (p.qty > 1 ? `${p.name} (fino a ${p.qty})` : p.name)).join(' + ')
const ICON: Partial<Record<ImproveStep['kind'], string>> = { reroll: 'Divine Orb' }
const icon = (s: ImproveStep) => ICON[s.kind] ?? s.parts?.at(-1)?.name ?? prices.value[s.id]?.first?.split(' + ')[0].replace(/ su \d.*$/, '')
const chance = (p: number) => (p < .5 ? `Rischio alto: ci arriva senza perdere i mod buoni ${p < .01 ? 'quasi mai' : `solo nel ${Math.round(p * 100)}% dei casi`}.` : p > .995 ? 'Non rischia i mod buoni che ha già.' : `Ci arriva senza perdere i mod buoni nel ${Math.round(p * 100)}% dei casi.`)
</script>

<template>
  <div class="stack">
    <p v-if="!build" class="empty">Importa una build nella <a :href="`#${game}/build`">pagina Build</a>: serve a capire quali mod ti aiutano davvero.</p>
    <template v-else>
      <div class="top">
        <div class="stack tight"><PickItem label="Che item vuoi migliorare?" none="Scegli un item" any :gear="gear" :picked="picked" :error="error || props.error" @pick="emit('pick', $event)" @paste="emit('paste', $event)" /></div>
        <div class="stack tight"><span class="small muted">Quanto vuoi spendere</span><div class="segmented" role="group" aria-label="Quanto vuoi spendere"><button v-for="t in TIERS" :key="t.id" :aria-pressed="tier === t.id" @click="tier = t.id">{{ t.t }}</button></div></div>
      </div>
      <p v-if="!held && !busy" class="muted small">Va bene qualunque item: bianco, a metà, finito, unico o corrotto. Lo provo sulla tua build {{ build.name }} e ti dico cosa aggiungere, cosa cambiare, quanto costa e quando conviene fermarsi.</p>
      <Wait v-else-if="!held" :rows="4">Leggo l'item…</Wait>
      <template v-else>
        <div class="two">
          <article class="item" :class="`b-${held.rarity}`">
            <header><Art :game="game" :name="held.name" :base="held.base" :size="48" /><div><p class="name" :class="`r-${held.rarity}`">{{ held.name }}</p><p class="muted small">{{ [held.name === held.base ? '' : held.base, found?.slot ? slotName(found.slot, held).toLowerCase() : ''].filter(Boolean).join(', ') }}</p></div></header>
            <div v-if="found && found.slots.length > 1 && !held.slot" class="segmented" role="group" aria-label="Slot"><button v-for="s in found.slots" :key="s" :aria-pressed="found.slot === s" @click="slot = s">{{ slotName(s, held) }}</button></div>
            <ul v-if="mods.length" class="list"><li v-for="({ m, w }, i) in mods" :key="i"><p><span class="tier" :class="{ best: m.tier === 1 }">{{ m.tier ? `T${m.tier}` : '' }}</span><span class="mod">{{ m.text.join(' / ') }}</span></p><p v-if="w" class="small why" :class="why(w).tone">{{ why(w).text }}</p></li></ul>
            <ul v-else-if="held.lines?.length" class="list"><li v-for="(l, i) in held.lines" :key="i" class="mod">{{ l }}</li></ul>
            <p v-if="found && held.item && places" class="small up">Liberi: {{ places }}.</p>
            <div v-if="held.item" class="row"><button @click="emit('choose')">Scelgo io i mod che voglio</button></div>
          </article>

          <div class="stack">
            <Wait v-if="looking" :rows="6" art>Provo ogni mod possibile sulla tua build…</Wait>
            <p v-else-if="found?.idle" class="muted">Questo pezzo sta nel set di armi che l'abilità principale non usa: i suoi mod non cambiano danno e sopravvivenza, quindi non c'è niente da migliorare per la build.</p>
            <p v-else-if="found && !found.slots.length" class="muted">La tua build non può indossarlo, quindi non so dirti quali mod le servono.{{ held.item ? ' Puoi scegliere tu i mod che vuoi e ti dico come ottenerli.' : '' }}</p>
            <template v-else-if="found && word">
              <p class="notice verdict" :class="{ ok: word.tone === 'up' }" role="status">{{ word.text }}</p>
              <div v-if="!held.worn" class="small versus"><p><span class="muted">Al posto di quello che indossi, com'è adesso:</span> <Chips :c="bare(found.now)" /></p><p v-if="top"><span class="muted">{{ top.kind === 'all' ? 'Portato in fondo:' : 'Con il cambio migliore:' }}</span> <Chips :c="bare({ dps: after(found.now.dps, top.gain.dps), ehp: after(found.now.ehp, top.gain.ehp) })" /></p></div>
              <p v-if="left" class="small muted" role="status">{{ left === 1 ? 'Manca un costo…' : `Mancano ${left} costi…` }}</p>
              <ol v-if="steps.length" class="list steps">
                <li v-for="s in more ? steps : steps.slice(0, FIRST)" :key="s.id" :class="{ poor: poor(s, prices[s.id], found.divPrice) }">
                  <div class="head">
                    <Art v-if="icon(s)" :game="game" :name="icon(s)!" :size="32" /><span v-else class="hole" />
                    <div class="what">
                      <p class="small muted"><b>{{ KIND[s.kind] }}</b>{{ (s.kind === 'add' || (s.kind === 'bench' && !s.takes.length)) ? ` ${SIDE[s.gives[0].side!]}` : '' }}</p>
                      <p v-for="(g, i) in s.gives" :key="i" class="mod"><span v-if="g.tier" class="tier">T{{ g.tier }}</span>{{ g.text.join(' / ') }}</p>
                      <p v-if="s.kind === 'reroll'" class="small">I valori di oggi sono sotto la media: un Divine Orb li tira di nuovo tutti, quelli buoni compresi.</p>
                      <p v-if="s.takes.length" class="small muted">al posto di {{ s.takes.join('; ') }}</p>
                    </div>
                    <Chips :c="{ ...s.gain, life: 0, es: 0 }" />
                  </div>
                  <p v-if="brings(s.gain.diff)" class="small up">{{ brings(s.gain.diff) }}</p>
                  <p v-if="s.best" class="small muted">È la media: con i valori massimi {{ s.best.dps > .5 ? `il danno sale del ${Math.round(s.best.dps)}%` : `la sopravvivenza sale del ${Math.round(s.best.ehp)}%` }}.</p>
                  <div class="foot small">
                    <p v-if="s.kind === 'eldritch'" class="muted">Costo non calcolato: si ottiene a tentativi con {{ s.id === 'Exarch' ? 'gli Eldritch Ember' : 'gli Eldritch Ichor' }}, senza toccare i mod.</p>
                    <p v-else-if="!prices[s.id]" class="muted">Calcolo il costo…</p>
                    <p v-else-if="prices[s.id].none" class="muted">Con i metodi che l'hub conosce da qui non ci si arriva.</p>
                    <p v-else><b>{{ s.wants ? 'In media ' : 'Circa ' }}{{ money(prices[s.id].cost) }}</b><template v-if="s.parts">, con {{ parts(s) }}</template><template v-else-if="prices[s.id].fresh"> partendo da una base nuova.{{ prices[s.id].mine ? ` Su questo item: ${money(prices[s.id].mine!)}.` : ' Su questo item costa di più.' }}</template><template v-else>, cominciando con {{ prices[s.id].first }}.</template><span v-if="poor(s, prices[s.id], found.divPrice)" class="warn"> Tanto, per quello che dà.</span></p>
                    <button v-if="s.wants && !prices[s.id]?.none" @click="emit('plan', s.wants)">Come si fa</button>
                  </div>
                  <p v-if="s.wants && prices[s.id]?.safe !== undefined" class="small" :class="risky(prices[s.id]) ? 'warn' : 'muted'">{{ chance(prices[s.id].safe!) }}</p>
                  <p v-if="s.risks" class="small warn">Attenzione: {{ s.risks.join('; ') }} {{ s.risks.length > 1 ? 'sono utili ma non so rifarli, e la strategia può perderli' : 'è utile ma non so rifarlo, e la strategia può perderlo' }}.</p>
                </li>
              </ol>
              <div v-if="steps.length > FIRST" class="row"><button class="quiet" :aria-expanded="more" @click="more = !more">{{ more ? 'Mostra solo i primi' : `Mostra ${steps.length === FIRST + 1 ? 'un altro cambio' : `altri ${steps.length - FIRST} cambi`}` }}</button></div>
              <div v-if="all" class="whole">
                <div class="head"><div class="what"><h3>Portarlo in fondo</h3><p class="small muted">Tutti i cambi che servono, insieme.</p></div><Chips :c="{ ...all.gain, life: 0, es: 0 }" /></div>
                <p v-for="(g, i) in all.gives" :key="i" class="mod"><span class="tier">T{{ g.tier }}</span>{{ g.text.join(' / ') }}</p>
                <p v-if="all.takes.length" class="small muted">Vanno via: {{ all.takes.join('; ') }}.</p>
                <p v-if="brings(all.gain.diff)" class="small up">{{ brings(all.gain.diff) }}</p>
                <div class="foot small">
                  <p v-if="!prices.all" class="muted">Calcolo il costo…</p>
                  <p v-else-if="prices.all.none" class="muted">Con i metodi che l'hub conosce da qui non ci si arriva: fai un cambio alla volta.</p>
                  <p v-else><b>In media {{ money(prices.all.cost) }}</b>{{ prices.all.fresh ? ` partendo da una base nuova.${prices.all.mine ? ` Su questo item: ${money(prices.all.mine)}.` : ' Su questo item costa di più.'}` : `, cominciando con ${prices.all.first}.` }}<span v-if="poor(all, prices.all, found.divPrice)" class="warn"> Tanto, per quello che dà.</span></p>
                  <button v-if="!prices.all?.none" @click="emit('plan', all.wants!)">Come si fa</button>
                </div>
                <p v-if="prices.all?.safe !== undefined" class="small" :class="risky(prices.all) ? 'warn' : 'muted'">{{ chance(prices.all.safe) }}</p>
              </div>
              <p v-if="danger" class="small warn">Dove il rischio è alto, non farlo sull'item che indossi: provaci su una copia, o tieni pronto un ricambio.</p>
              <p v-if="anoint" class="small">Manca l'anoint: non occupa il posto di un mod e non rovina niente. <a :href="`#${game}/build/albero`">Scegli quale nell'Albero</a>.</p>
              <p v-if="found.goal" class="small muted">Il BiS qui vuole {{ found.goal.name }}. <a :href="`#${game}/build`">Guardalo nella Build</a>.</p>
              <p v-if="held.item" class="small muted">Per ogni cambio il guadagno è rispetto all'item com'è adesso, con il resto del tuo equipaggiamento di oggi e valori medi.{{ game === 'poe2' ? ' In PoE 2 i costi sono stime: i pesi dei mod non sono pubblici.' : '' }}</p>
            </template>
          </div>
        </div>
      </template>
    </template>
  </div>
</template>

<style scoped>
.top { display: flex; flex-wrap: wrap; gap: 1rem 1.5rem; align-items: flex-start; } .top > :first-child { flex: 1 1 22rem; max-width: 40rem; }
.two { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); gap: 1.2rem; align-items: start; } @media (max-width: 900px) { .two { grid-template-columns: minmax(0, 1fr); } }
.item { --edge: var(--normal); display: grid; gap: .7rem; padding: .8rem; background: var(--sunk); border: 1px solid color-mix(in srgb, var(--edge) 38%, var(--line)); border-radius: 9px; }
header { display: flex; align-items: center; gap: .7rem; } header > div { min-width: 0; } .name { font-size: 1.15rem; overflow-wrap: anywhere; }
.item li { padding: .35rem 0; border-top: 1px solid var(--line); } .mod { color: #a9b4f5; font-size: .92rem; } .tier { display: inline-block; min-width: 1.7rem; font-size: .8rem; font-weight: 600; color: var(--muted); } .tier.best { color: var(--accent); }
.why { padding-left: 1.7rem; color: var(--muted); } .why.up { color: var(--up); } .why.down { color: var(--down); } .why.need { color: var(--warn); }
.verdict { font-size: 1rem; } .versus { display: flex; flex-wrap: wrap; gap: .5rem 1.6rem; } .versus p { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; } .steps { display: grid; gap: .6rem; } .steps > li, .whole { display: grid; gap: .45rem; padding: .7rem .8rem; border-radius: 9px; background: var(--sunk); border: 1px solid var(--line); } .whole { border-color: color-mix(in srgb, var(--accent) 35%, var(--line)); }
.head { display: flex; gap: .4rem .7rem; align-items: flex-start; } .what { flex: 1; min-width: 0; } @media (max-width: 700px) { .head { flex-wrap: wrap; } .steps .what { flex-basis: calc(100% - 32px - .7rem); } .whole .what { flex-basis: 100%; } } .hole { width: 32px; flex: none; }
.foot { display: flex; flex-wrap: wrap; gap: .5rem 1rem; align-items: center; justify-content: space-between; } .foot p { flex: 1 1 14rem; min-width: 0; } .warn { color: var(--warn); } .poor { opacity: .8; }
</style>
