<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { BuildItem, Compared, SlotChange } from '../../shared/types.ts'
import { isUnique, kindOf } from '../../shared/slots.ts'
import Art from '../ui/Art.vue'
import Chips from '../ui/Chips.vue'
import ItemCard from '../ui/ItemCard.vue'
import Wait from '../ui/Wait.vue'
import { readItems } from '../found.ts'
import { itemName, slotName } from '../why.ts'
import { tierName, useAsk, useBuild } from './store.ts'

/** Chooses what to try in a slot: something suggested, any unique, or an item copied from the game or written by hand. */
const props = defineProps<{ slot: string }>()
const b = useBuild(), t = b.trial
const worn = computed(() => b.summary.value?.slots.find(s => s.slot === props.slot)?.item ?? null)
const now = computed(() => t.state.value.items[props.slot])
const from = ref<'idee' | 'unici' | 'testo'>('idee')

// ---- ideas: the target gear and what the others wear, already tried on the build as it is today
interface Idea { item: BuildItem; raw: string; why: string }
const ideas = computed<Idea[]>(() => {
  const g = b.goal.value?.items.find(i => i.slot === props.slot), out: Idea[] = []
  if (g && !g.own) out.push({ item: g.item, raw: g.raw, why: `BiS «${tierName(b.tier.value)}»` })
  for (const u of b.refs.value?.slots[kindOf(props.slot)]?.uniques ?? []) if (u.raw && u.item) out.push({ item: u.item, raw: u.raw, why: b.refs.value!.crowd ? `lo usa il ${Math.round((u.n / b.refs.value!.n) * 100)}%` : `lo usano ${u.n} su ${b.refs.value!.n}` })
  for (const o of g?.others ?? []) out.push({ item: o.item, raw: o.raw, why: 'alternativa al BiS' })
  // the unique that is worn already is no idea
  const mine = worn.value && isUnique(worn.value) ? worn.value.name + worn.value.base : ''
  const seen = new Set<string>([mine])
  return out.filter(i => { const k = i.item.name + i.item.base; return !seen.has(k) && !!seen.add(k) }).slice(0, 12)
})
const worth = useAsk(() => [props.slot, b.revision.value, ideas.value.map(i => i.raw).join()], async signal => (ideas.value.length ? (await b.ask<{ list: Compared[] }>('compare', { with: undefined, items: ideas.value.map(i => ({ raw: i.raw, slot: props.slot })) }, { signal })).list : null), () => props.slot)
const effect = (i: number): SlotChange | undefined => worth.data.value?.[i]?.slots?.[0]

// ---- every unique
const catalog = useAsk(() => [props.slot, from.value !== 'idee', b.revision.value], async signal => (from.value === 'idee' ? null : b.ask<{ list: { item: BuildItem; raw: string }[]; worn?: string }>('catalog', { with: undefined, slot: props.slot }, { signal })), () => props.slot)
const find = ref('')
const found = computed(() => { const q = find.value.trim().toLowerCase(), l = catalog.data.value?.list ?? []; return q ? l.filter(u => `${u.item.name} ${u.item.base} ${u.item.lines.join(' ')}`.toLowerCase().includes(q)).sort((x, y) => Number(y.item.name.toLowerCase().includes(q)) - Number(x.item.name.toLowerCase().includes(q))) : l })

// ---- text: from the game, from the trade site, or today's item with some numbers changed
const text = ref(''), wrong = ref('')
watch([() => props.slot, from, catalog.data], () => { wrong.value = ''; text.value = from.value === 'testo' ? now.value?.raw ?? catalog.data.value?.worn ?? '' : '' }, { immediate: true })
let ticket = 0
async function tryText() {
  let raw = text.value.trim()
  const mine = ++ticket
  if (!raw) return
  wrong.value = ''
  try {
    // selected on the trade site: written again the way the game does
    if (!/^(?:Item Class|Rarity):/m.test(raw)) { const [f] = await readItems(b.game, raw, now.value?.item?.base ?? worn.value?.base); if (mine !== ticket) return; if (f) raw = text.value = f.raw }
    const [r] = (await b.ask<{ list: Compared[] }>('compare', { with: undefined, items: [{ raw, slot: props.slot }] })).list
    if (mine !== ticket) return
    if (r.error || !r.slots?.length) wrong.value = r.error ?? 'Non va in questo slot.'
    else t.setItem(props.slot, raw, r.item!)
  } catch (e) { wrong.value = (e as Error).message }
}
const pasted = () => setTimeout(tryText)
</script>

<template>
  <div class="stack">
    <div class="row spread"><h3 class="big">{{ slotName(slot, now?.item ?? worn) }}</h3><button v-if="now" class="quiet small" @click="t.dropItem(slot)">Rimetti il tuo</button><button v-else-if="worn" class="quiet small" @click="t.setItem(slot, null, null)">Prova senza</button></div>
    <Transition name="swap" mode="out-in"><ItemCard v-if="now?.item" :key="now.raw!" :game="b.game" :item="now.item" label="In prova" small /><p v-else-if="now" class="notice">In prova con lo slot vuoto.</p><p v-else class="muted small">{{ worn ? `Oggi: ${worn.name}.` : 'Oggi è vuoto.' }} Tocca un pezzo per provarlo.</p></Transition>
    <div class="segmented" role="group" aria-label="Da dove"><button :aria-pressed="from === 'idee'" @click="from = 'idee'">Suggeriti</button><button :aria-pressed="from === 'unici'" @click="from = 'unici'">Tutti gli unici</button><button :aria-pressed="from === 'testo'" @click="from = 'testo'">Da testo</button></div>

    <template v-if="from === 'idee'">
      <p v-if="!ideas.length" class="empty">Calcola il BiS o aggiungi le build di altri giocatori: qui trovi i loro pezzi pronti da provare. Intanto puoi cercare tra gli unici.</p>
      <ul class="list"><li v-for="(i, k) in ideas" :key="i.item.name + i.item.base"><button class="pick" :aria-pressed="now?.raw === i.raw" @click="t.setItem(slot, i.raw, i.item)">
        <Art :game="b.game" :name="i.item.name" :base="i.item.base" :rarity="i.item.rarity" :size="38" /><span><span class="name" :class="`r-${i.item.rarity}`">{{ itemName(i.item) }}</span><span class="muted small block">{{ i.why }}</span></span><Chips v-if="effect(k)" :c="effect(k)!" /><span v-else-if="worth.data.value" class="muted small">non va qui</span>
      </button></li></ul>
    </template>
    <template v-else-if="from === 'unici'">
      <input v-model="find" type="search" placeholder="Nome o quello che fa, in inglese" aria-label="Cerca un unico" />
      <Wait v-if="!catalog.data.value && catalog.loading.value" art>Apro l'elenco…</Wait>
      <p v-else-if="!found.length" class="empty">Nessun unico con questo testo.</p>
      <ul v-else class="list long"><li v-for="u in found.slice(0, 60)" :key="u.item.name + u.item.base"><button class="pick" :aria-pressed="now?.raw === u.raw" @click="t.setItem(slot, u.raw, u.item)"><Art :game="b.game" :name="u.item.name" :base="u.item.base" :rarity="u.item.rarity" :size="38" /><span><span class="name r-UNIQUE">{{ u.item.name }}</span><span class="muted small block">{{ u.item.base }}</span></span></button></li></ul>
    </template>
    <template v-else>
      <p class="muted small">Incolla un item copiato dal gioco o dal trade, oppure cambia le righe di quello che hai per vedere quanto vale un numero diverso.</p>
      <textarea v-model="text" rows="10" spellcheck="false" aria-label="Testo dell'item" @paste="pasted" />
      <p v-if="wrong" class="notice" role="alert">{{ wrong }}</p>
      <div class="row"><button class="primary" :disabled="!text.trim()" @click="tryText">Provalo</button></div>
    </template>
  </div>
</template>

<style scoped>
.big { font-size: 1.3rem; } .list > li + li { border-top: 1px solid var(--line); } .long { max-height: 420px; overflow: auto; overscroll-behavior: contain; }
.pick { width: 100%; display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: .7rem; padding: .45rem .5rem; text-align: left; white-space: normal; background: none; border: 0; }
.pick:hover { background: var(--raised); } .pick[aria-pressed='true'] { background: color-mix(in srgb, var(--accent) 14%, transparent); }
textarea { font: .85rem/1.45 ui-monospace, Consolas, monospace; } input[type='search'] { width: 100%; }
</style>
