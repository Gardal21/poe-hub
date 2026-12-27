<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import type { BaseChoice, BuildItem, RareMod, RareResult, UniqueResult } from '../../shared/types.ts'
import TradeSearch from '../TradeSearch.vue'
import { gameText, tradeCategory } from '../gametext.ts'
import { change, tone } from '../lib.ts'
import { parseItem, type Item } from '../parsers/index.ts'
import Art from '../ui/Art.vue'
import Impact from '../ui/Impact.vue'
import ItemCard from '../ui/ItemCard.vue'
import { craftRequest } from '../ui/request.ts'
import TradeLink from '../ui/TradeLink.vue'
import Wait from '../ui/Wait.vue'
import { afterStep, drawbacks, isGoal, itemName, mend, setName, slotInText, slotName, unwearable, wearing } from '../why.ts'
import Choice from './Choice.vue'
import FoundHere from './FoundHere.vue'
import Others from './Others.vue'
import WornCard from './WornCard.vue'
import { useAsk, useBuild } from './store.ts'

const props = defineProps<{ slot: string; /** what is being looked at on the character */ first?: 'worn' | 'bis' }>()
const b = useBuild()
const game = b.game, league = b.state().config.current
const worn = computed(() => b.summary.value?.slots.find(s => s.slot === props.slot)?.item ?? null)
const goal = computed(() => b.goal.value?.items.find(i => i.slot === props.slot) ?? null)
const kept = computed(() => b.goal.value?.kept.find(k => k.slot === props.slot) ?? null)
const step = computed(() => b.path.value?.steps.findIndex(s => s.slot === props.slot) ?? -1)
const inPath = computed(() => (step.value >= 0 ? b.path.value!.steps[step.value] : null))
const title = computed(() => slotName(props.slot, worn.value ?? goal.value?.item))
const tab = ref<'bis' | 'altri' | 'unici' | 'raro'>('bis')
const here = () => props.slot
const wornFirst = computed(() => props.first === 'worn')

// ---- the target item against the worn one, alone: with today's gear or with the rest of the target
const alone = useAsk(() => [props.slot, b.revision.value, b.goal.value?.madeAt, b.context.value], async signal => {
  if (!goal.value || goal.value.own || goal.value.moved) return null
  return (await b.compareGoal(goal.value.raw, props.slot, { signal })).list[0].slots?.[0] ?? null
}, here)

const uniques = useAsk(() => [tab.value === 'unici', props.slot, b.revision.value, b.context.value], async signal => (tab.value === 'unici' ? b.ask<{ list: UniqueResult[] }>('uniques', { slot: props.slot, limit: 12 }, { signal }) : null), here)
const open = ref('')

// ---- a rare on request
const base = ref(''), rareTier = ref(2), ilvl = ref(82)
const bases = useAsk(() => [tab.value === 'raro', props.slot, b.revision.value, b.context.value], async signal => {
  if (tab.value !== 'raro') return null
  const r = await b.ask<{ list: BaseChoice[]; current?: string }>('bases', { slot: props.slot }, { signal })
  if (!r.list.some(x => x.name === base.value)) base.value = r.list[0]?.name ?? ''
  return r
}, here)
const rare = useAsk(() => [base.value, rareTier.value, ilvl.value, bases.data.value], async signal => (tab.value === 'raro' && bases.data.value && base.value ? b.ask<RareResult>('rare', { slot: props.slot, base: base.value, ilvl: ilvl.value, tier: rareTier.value }, { signal }) : null), here)

// ---- searching and crafting
const wanted = computed(() => (tab.value === 'raro' ? rare.data.value && { type: rare.data.value.itemType, base: rare.data.value.base, mods: rare.data.value.mods, raw: rare.data.value.raw } : goal.value && isGoal(goal.value.item) ? { type: goal.value.itemType, base: goal.value.item.base, mods: goal.value.mods, raw: goal.value.raw } : null))
const affixes = (m: RareMod[]) => m.filter((x): x is RareMod & { tier: number; tiers: number } => /^(Prefix|Suffix)$/.test(x.type) && !!x.tier)
const search = shallowRef<Item | null>(null)
watch(wanted, async w => { search.value = null; if (w) search.value = await parseItem(game, gameText(game, { type: w.type, base: w.base, ilvl: ilvl.value, mods: affixes(w.mods) })).catch(() => null) }, { immediate: true })
const craftable = computed(() => wanted.value && (game === 'poe2' || !/Jewel/.test(props.slot)) && affixes(wanted.value.mods).some(m => m.key))
function craft() {
  const w = wanted.value!
  craftRequest.value = { game, type: w.type, base: w.base, ilvl: ilvl.value, slot: props.slot, wants: affixes(w.mods).filter(m => m.key).map(m => ({ key: m.key!, tier: m.tier })) }
  location.hash = `${game}/crafting`
}
const put = (raw: string, name: string) => b.apply({ items: [{ slot: props.slot, raw }] }, `${name} è nella build.`)
/** a piece the build stands on is kept without asking, unless told not to */
const piece = computed(() => b.summary.value?.plan?.pieces.some(p => p.slot === props.slot) ?? false)
const lock = computed(() => b.entry.value?.prefs.locks[props.slot] ?? piece.value)
const tryIt = (raw: string, item: BuildItem) => { b.trial.setItem(props.slot, raw, item); b.said.value = '' }
const trying = (raw: string) => b.trial.state.value.items[props.slot]?.raw === raw
const setLock = (v: boolean) => { const locks = { ...b.entry.value!.prefs.locks }; if (v !== piece.value) locks[props.slot] = v; else delete locks[props.slot]; void b.prefs({ locks }) }
// ---- PoE 2: the two sets of weapons
/** of the set the main skill does not use: the figures say nothing about it */
const other = computed(() => b.summary.value?.slots.find(s => s.slot === props.slot)?.other ?? false)
const mainSet = computed(() => setName(b.summary.value?.mainSet)), otherSet = computed(() => setName(b.summary.value?.mainSet === 2 ? 1 : 2))
/** a weapon worn for the skill it grants: it can go to the other set, stay in hand or be given up */
const movable = computed(() => game === 'poe2' && piece.value && !other.value && props.slot === b.mainHand.value)
const place = computed(() => { const l = b.entry.value?.prefs.locks[props.slot]; return l === undefined ? 'other' : l ? 'here' : 'free' })
const setPlace = (v: string) => { const locks = { ...b.entry.value!.prefs.locks }; if (v === 'other') delete locks[props.slot]; else locks[props.slot] = v === 'here'; void b.prefs({ locks }) }
/** what the target sends from here to the other set, and what it brings here */
const leaves = computed(() => b.goal.value?.items.find(i => i.moved?.from === props.slot) ?? null)
const arrives = computed(() => goal.value?.moved ?? null)
const granted = computed(() => b.summary.value?.plan?.pieces.find(p => p.slot === (arrives.value?.from ?? props.slot))?.skill)
/** the skills used from this set */
const from = computed(() => [...new Set((b.summary.value?.groups ?? []).filter(g => g.on && g.set && setName(g.set) === otherSet.value && g.source !== 'Default').flatMap(g => g.gems.filter(x => x.on && !x.support).map(x => x.name)))])
const ASKS: Record<string, string> = { Dagger: 'un pugnale', Bow: 'un arco', Crossbow: 'una balestra', Spear: 'una lancia', Quarterstaff: 'un bastone', Staff: 'un bastone', Wand: 'una bacchetta', Claw: 'un artiglio', None: 'mani nude' }
const asked = (l: string[]) => [...new Set(l.map(k => ASKS[k] ?? k))].join(' o ')
const exclude = (name: string) => b.prefs({ skip: [...new Set([...b.entry.value!.prefs.skip, name])] })
const rareItem = (r: RareResult): BuildItem => ({ name: 'BiS', base: r.base, rarity: 'RARE', level: 0, lines: r.mods.filter(m => m.type !== 'Rune').map(m => `${m.lines.join(' / ')}${m.tier ? `  (T${m.tier})` : ''}`), trade: r.mods.filter(m => m.type !== 'Rune').flatMap(m => m.lines.map(text => ({ text }))) })
const RARES = [{ v: 1, t: 'Il massimo (T1)' }, { v: 2, t: 'Alto (T2)' }, { v: 3, t: 'Medio (T3)' }, { v: 5, t: 'Facile (T5)' }]
const isChase = (n: string) => b.target.value?.chase.includes(n)
</script>

<template>
  <div class="stack">
    <div class="row spread">
      <h3 class="big">{{ title }}</h3>
      <label v-if="movable" class="inline small">Nel BiS <select :value="place" @change="setPlace(($event.target as HTMLSelectElement).value)"><option value="other">può andare nel set {{ otherSet }}</option><option value="here">resta qui</option><option value="free">non serve, sostituiscilo</option></select></label>
      <label v-else-if="worn && !other" class="inline small"><input type="checkbox" :checked="lock" @change="setLock(!lock)" /> Tieni questo pezzo nel BiS</label>
    </div>
    <div v-if="!other" class="segmented" role="group" aria-label="Cosa guardare"><button :aria-pressed="tab === 'bis'" @click="tab = 'bis'">BiS</button><button :aria-pressed="tab === 'altri'" @click="tab = 'altri'">Gli altri</button><button :aria-pressed="tab === 'unici'" @click="tab = 'unici'">Unici</button><button :aria-pressed="tab === 'raro'" @click="tab = 'raro'">Raro su misura</button></div>

    <template v-if="other">
      <p class="muted">Il calcolo riguarda {{ b.summary.value?.skill }}, che usi con il set {{ mainSet }}: quello che metti qui non cambia danno e sopravvivenza. {{ from.length ? `Da qui usi ${from.join(', ')}.` : 'Serve per le abilità che lanci da qui: usandone una il gioco cambia arma da solo, e torna indietro quando riprendi quella principale.' }}</p>
      <template v-if="arrives">
        <p class="notice ok">È il pezzo che hai già: passa qui dallo slot {{ slotInText(arrives.from, goal!.item) }}.<template v-if="granted && arrives.reason"> Continua a dare {{ granted }}, e nel set {{ mainSet }} si libera il posto per un'arma che faccia danno.</template><template v-else> Una qualunque va bene: serve solo ad accompagnare l'arma.</template></p>
        <p v-for="l in arrives.lost ?? []" :key="l.skill" class="notice"><b>Cosa perdi:</b> {{ l.skill }} vuole {{ asked(l.asks) }}, quindi da questo set non la usi più. Se ci tieni, apri lo slot dell'arma e scegli «resta qui».</p>
        <ItemCard :game="game" :item="goal!.item" label="Cosa ci va nel BiS" />
        <p v-if="arrives.out" class="muted small">Escono {{ arrives.out.join(' e ') }}.</p>
      </template>
      <p v-else-if="kept" class="notice ok">Questo pezzo resta: {{ kept.reason }}.</p>
      <WornCard v-if="worn" :slot="slot" :item="worn" label="Quello che indossi qui" quiet />
      <p v-else class="muted">Oggi è vuoto.</p>
      <div class="row"><a class="button" :href="`#${game}/build/prova`">Prova un altro pezzo</a></div>
    </template>
    <template v-else-if="tab === 'bis'">
      <p v-if="leaves?.moved?.reason" class="notice ok"><b>{{ leaves.item.name }} non si butta:</b> passa nel set {{ otherSet }}, da dove continua a dare {{ granted }}. Qui va un'arma scelta solo per il danno di {{ b.summary.value?.skill }}.</p>
      <p v-else-if="leaves" class="muted small">Quella che hai ora passa nel set {{ otherSet }}, insieme all'arma.</p>
      <WornCard v-if="worn && wornFirst" :slot="slot" :item="worn" label="Quello che indossi" />
      <p v-if="!b.goal.value" class="empty">Calcola il BiS: qui vedrai il pezzo che la build vuole in questo slot e perché.</p>
      <p v-else-if="kept" class="notice ok">Questo pezzo resta: {{ kept.reason }}. Il resto del BiS è costruito attorno.</p>
      <template v-if="goal">
        <p v-if="goal.own" class="notice ok">Quello che hai è già al livello del BiS per questa spesa.</p>
        <template v-else>
          <ItemCard :game="game" :item="goal.item" :values="inPath?.gives ?? alone.data.value?.gives" label="Quello che vuole la build" />
          <p v-if="wearing(goal.item, b.goal.value, slot)" class="muted small">{{ wearing(goal.item, b.goal.value, slot) }}</p>
          <p v-if="goal.takes" class="notice"><b>Ha un malus:</b> rispetto allo slot vuoto toglie {{ drawbacks(goal.takes) }}. Nel conto pesa il doppio, e resta la scelta migliore.</p>
          <div v-if="alone.data.value" class="stack">
            <div class="row spread"><h3>Cosa cambia in tutta la build</h3><label class="inline small muted">con <select v-model="b.against.value" aria-label="Con quale equipaggiamento"><option value="bis">il resto del BiS</option><option value="worn">quello che indossi oggi</option></select></label></div>
            <Impact :c="alone.data.value" />
            <p v-if="alone.data.value.problems.length" class="notice"><b>Prima di metterlo:</b> {{ mend(alone.data.value.problems, b.goal.value, slot) }}.</p>
          </div>
          <Wait v-else-if="alone.loading.value" :rows="3">Provo il pezzo sulla build…</Wait>
          <p v-if="goal.runes" class="small">È il pezzo che hai già: cambia solo le rune.</p>
          <p v-if="inPath && b.path.value" class="next"><b>Prossimo passo.</b> {{ step === 0 ? 'È il primo pezzo da cambiare.' : `È il passo ${step + 1} di ${b.path.value.steps.length}: prima conviene ${slotInText(b.path.value.steps[0].slot, b.path.value.steps[0].item)}.` }} {{ afterStep(b.path.value, step) }}</p>
          <div class="row">
            <TradeLink v-if="!goal.runes" primary :game="game" :league="league" :item="goal.item" :wish="goal.valuable" />
            <button :aria-pressed="trying(goal.raw)" @click="tryIt(goal.raw, goal.item)">{{ trying(goal.raw) ? 'In prova' : 'Provalo' }}</button>
            <button v-if="craftable" @click="craft">Craftalo</button>
            <details class="menu"><summary class="button">Altro</summary><div class="pop">
              <button v-if="!b.entry.value?.fromPob" class="quiet" :disabled="b.busy.value" @click="put(goal.raw, itemName(goal.item))">Ce l'ho, mettilo nella build</button>
              <button class="quiet" @click="b.save(slot, itemName(goal.item), goal.raw)">Tienilo da valutare</button>
              <button v-if="!isGoal(goal.item)" class="quiet" @click="exclude(goal.item.name)">Non proporlo più</button>
            </div></details>
          </div>
          <details v-if="search && isGoal(goal.item)"><summary>Cerca questi mod esatti</summary><div class="stack tight drop"><TradeSearch :game="game" :league="league" :item="search" :category="tradeCategory(goal.itemType, game)" :share="90" /></div></details>
        </template>
      </template>
      <FoundHere :slot="slot" :base="goal?.item.base ?? worn?.base" />
      <template v-if="goal">
        <div v-if="goal.others.length" class="stack tight">
          <h3>Se non lo trovi</h3>
          <ul class="list"><Choice v-for="o in goal.others" :key="slot + o.item.name + o.item.base" :slot="slot" :item="o.item" :raw="o.raw" :wish="goal.valuable">{{ o.behind < 1 ? 'praticamente uguale' : o.behind < 8 ? 'poco sotto' : o.behind < 30 ? 'un gradino sotto' : 'molto sotto: solo se costa pochissimo' }}<template v-if="isChase(o.item.name)">, di solito molto caro</template></Choice></ul>
        </div>
      </template>
      <details v-if="worn && !wornFirst" :open="!goal || goal.own"><summary>Quello che indossi: <span class="name" :class="`r-${worn.rarity}`">{{ worn.name }}</span></summary><WornCard class="drop" :slot="slot" :item="worn" /></details>
      <p v-else-if="!goal && !worn" class="muted">Lo slot è vuoto.</p>
    </template>

    <Others v-else-if="tab === 'altri'" :slot="slot" />

    <template v-else>
      <label v-if="b.goal.value" class="inline small">Provali insieme a <select v-model="b.against.value"><option value="bis">il resto del BiS</option><option value="worn">quello che indossi oggi</option></select></label>
      <template v-if="tab === 'unici'">
        <p v-if="uniques.error.value" class="notice" role="alert">{{ uniques.error.value }}</p>
        <Wait v-else-if="uniques.loading.value && !uniques.data.value" art :rows="6">Provo tutti gli unici di questo slot…</Wait>
        <p v-else-if="uniques.data.value && !uniques.data.value.list.length" class="empty">Nessun unico utilizzabile qui.</p>
        <ul v-else class="list uniques" :class="{ stale: uniques.loading.value }">
          <li v-for="u in uniques.data.value?.list" :key="u.item.name + u.item.base">
            <button class="line" :aria-expanded="open === u.item.name" @click="open = open === u.item.name ? '' : u.item.name">
              <Art :game="game" :name="u.item.name" :base="u.item.base" :rarity="u.item.rarity" :size="40" />
              <span><span class="name r-UNIQUE">{{ u.item.name }}</span><span class="muted small block">{{ u.owned ? 'lo indossi, qui con roll medi' : u.item.base }}<template v-if="isChase(u.item.name)">, di solito molto caro</template></span><span v-if="u.others" class="small block warn">{{ u.item.price }}</span><span v-if="unwearable(u.problems)" class="small block down">Ti {{ unwearable(u.problems) }} per equipaggiare tutto</span><span v-if="u.takes" class="small block warn">Toglie {{ drawbacks(u.takes, false) }}</span></span>
              <span class="chips"><span class="tag" :class="tone(u.dps)">{{ change(u.dps) }} danno</span><span class="tag" :class="tone(u.ehp)">{{ change(u.ehp) }} soprav.</span></span>
            </button>
            <div v-if="open === u.item.name" class="stack more">
              <Impact :c="u" />
              <p v-if="u.takes" class="notice"><b>Ha un malus:</b> rispetto allo slot vuoto toglie {{ drawbacks(u.takes) }}. Nell'ordine della lista pesa il doppio.</p>
              <p v-if="u.problems.length" class="notice"><b>Prima di metterlo:</b> {{ mend(u.problems, b.goal.value, slot) }}.</p>
              <ItemCard :game="game" :item="u.item" :values="u.gives" small />
              <div class="row"><TradeLink :game="game" :league="league" :item="u.item" /><button @click="tryIt(u.raw, u.item)">Provalo</button><button class="quiet" v-if="!b.entry.value?.fromPob" :disabled="b.busy.value" @click="put(u.raw, u.item.name)">Mettilo nella build</button><button class="quiet" @click="b.save(slot, u.item.name, u.raw)">Tienilo da valutare</button><button class="quiet" @click="exclude(u.item.name)">Non proporlo più</button></div>
            </div>
          </li>
        </ul>
      </template>
      <template v-else>
        <p v-if="bases.error.value || rare.error.value" class="notice" role="alert">{{ bases.error.value || rare.error.value }}</p>
        <div v-if="bases.data.value" class="row">
          <label class="grow">Base <select v-model="base"><option v-for="(x, i) in bases.data.value.list" :key="x.name" :value="x.name">{{ x.name }} (liv. {{ x.level }}{{ i ? '' : ', consigliata' }})</option></select></label>
          <label>Mod <select v-model.number="rareTier"><option v-for="t in RARES" :key="t.v" :value="t.v">{{ t.t }}</option></select></label>
          <label>Livello item <input v-model.number="ilvl" type="number" min="1" max="100" class="lvl" /></label>
        </div>
        <Wait v-if="(bases.loading.value || rare.loading.value) && !rare.data.value" card :rows="3">Provo i mod uno a uno sulla build…</Wait>
        <div v-if="rare.data.value" class="stack" :class="{ stale: rare.loading.value }">
          <ItemCard :game="game" :item="rareItem(rare.data.value)" />
          <Impact :c="rare.data.value.result" />
          <p v-if="rare.data.value.result.problems.length" class="notice">{{ mend(rare.data.value.result.problems, b.goal.value, slot) }}.</p>
          <div class="row"><TradeLink primary :game="game" :league="league" :item="rareItem(rare.data.value)" :wish="{ type: rare.data.value.itemType, chosen: rare.data.value.chosen, mods: rare.data.value.valuable }" /><button @click="tryIt(rare.data.value.raw, rareItem(rare.data.value))">Provalo</button><button v-if="craftable" @click="craft">Craftalo</button><button v-if="!b.entry.value?.fromPob" class="quiet" :disabled="b.busy.value" @click="put(rare.data.value.raw, `Raro su ${rare.data.value.base}`)">Mettilo nella build</button><button class="quiet" @click="b.save(slot, `Raro ${rare.data.value.base}`, rare.data.value.raw)">Tienilo da valutare</button></div>
          <details v-if="search"><summary>Cerca questi mod esatti</summary><div class="stack tight drop"><TradeSearch :game="game" :league="league" :item="search" :category="tradeCategory(rare.data.value.itemType, game)" :share="90" /></div></details>
        </div>
      </template>
    </template>
  </div>
</template>

<style scoped>
.big { font-size: 1.35rem; } .drop { margin-top: .7rem; } .lvl { width: 5.5rem; }
.next { padding: .7rem .9rem; border-radius: 8px; background: color-mix(in srgb, var(--accent) 9%, transparent); border: 1px solid color-mix(in srgb, var(--accent) 30%, transparent); }
.stale { opacity: .55; transition: opacity .15s; }
.uniques > li { border-top: 1px solid var(--line); } .line { width: 100%; display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: .7rem; text-align: left; background: none; border: 0; border-radius: 6px; padding: .45rem .3rem; white-space: normal; }
.line:hover, .line[aria-expanded='true'] { background: var(--raised); } .chips { display: grid; gap: .2rem; justify-items: end; } .more { padding: .6rem .3rem 1.1rem; }
</style>
