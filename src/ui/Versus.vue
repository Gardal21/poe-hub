<script setup lang="ts">
import { computed, onActivated, ref, watch } from 'vue'
import type { BuildEntry, BuildItem, BuildSummary, Compared, Game, Target, TargetState, Tier, Upgrade } from '../../shared/types.ts'
import { kindOf } from '../../shared/slots.ts'
import { tierName, useAsk } from '../build/store.ts'
import { api } from '../lib.ts'
import { itemName, slotName, winner } from '../why.ts'
import Impact from './Impact.vue'
import ItemCard from './ItemCard.vue'
import Wait from './Wait.vue'

export interface Pasted { build: number; raw: string; item: BuildItem; slots: string[] }
/** Two items against each other in the same slot, with the rest of the gear as it is worn today. */
const props = defineProps<{ game: Game; build: BuildEntry; fresh: Pasted | null }>()

// ---- what can be chosen: pasted here, kept among the upgrades, worn, in the target set
const KEY = computed(() => `pasted:${props.build.id}`)
const pasted = ref<(Pasted & { at: number })[]>([])
const summary = ref<BuildSummary | null>(null), kept = ref<Upgrade[]>([]), goal = ref<{ tier: Tier; set: Target } | null>(null)
const error = ref('')
function keep(list: typeof pasted.value) { pasted.value = list; localStorage.setItem(KEY.value, JSON.stringify(list)) }
async function load() {
  const id = props.build.id
  try {
    const [s, u, t] = await Promise.all([api<BuildSummary>(`/build?id=${id}`), api<Upgrade[]>(`/upgrades?build=${id}`), api<TargetState>(`/target?id=${id}`)])
    if (id !== props.build.id) return
    const mine = localStorage.getItem('tier') as Tier, tier = t.tiers[mine] ? mine : Object.keys(t.tiers)[0] as Tier | undefined
    const was = [a.value?.raw, b.value?.raw]
    summary.value = s; kept.value = u; goal.value = tier ? { tier, set: t.tiers[tier]! } : null; error.value = ''
    // an item just kept, or dropped, changes list: the choice follows it
    ;[first, second].forEach((x, i) => { if (was[i]) x.value = choices.value.find(c => c.raw === was[i])?.key ?? x.value })
  } catch (e) { error.value = (e as Error).message }
}
defineExpose({ load })

/** `raw` null is the item worn today. */
interface Choice { key: string; from: string; text: string; raw: string | null; item: BuildItem; slots: string[]; drop?: () => unknown }
const full = (i: BuildItem) => (itemName(i) === i.base ? i.base : `${itemName(i)}, ${i.base}`)
const choices = computed<Choice[]>(() => {
  const worn = (summary.value?.slots ?? []).filter(s => s.item), all = (summary.value?.slots ?? []).map(s => s.slot)
  // the slot it was kept for comes first, then those it can be moved to
  const like = (slot: string) => [slot, ...all.filter(s => s !== slot && kindOf(s) === kindOf(slot))]
  return [
    ...pasted.value.filter(p => !kept.value.some(u => u.raw === p.raw)).map(p => ({ key: `p${p.at}`, from: 'Incollati', text: full(p.item), raw: p.raw, item: p.item, slots: p.slots, drop: () => keep(pasted.value.filter(x => x.at !== p.at)) })),
    ...kept.value.flatMap(u => (u.item ? [{ key: `u${u.id}`, from: 'Da valutare', text: `${full(u.item)}${u.price === null ? '' : ` (${String(u.price).replace('.', ',')} div)`}`, raw: u.raw, item: u.item, slots: like(u.slot), drop: async () => { await api('/upgrades/delete', { id: u.id }); keep(pasted.value.filter(p => p.raw !== u.raw)); await load() } }] : [])),
    ...worn.map(s => ({ key: `w${s.slot}`, from: 'Addosso', text: `${slotName(s.slot, s.item)}: ${full(s.item!)}`, raw: null, item: s.item!, slots: [s.slot] })),
    ...(goal.value?.set.items ?? []).filter(i => !i.own).map(i => ({ key: `g${i.slot}`, from: `BiS «${tierName(goal.value!.tier)}»`, text: `${slotName(i.slot, i.item)}: ${full(i.item)}`, raw: i.raw, item: i.item, slots: [i.slot] })),
  ]
})
const grouped = (l: Choice[]) => [...Map.groupBy(l, c => c.from)]

// ---- what is chosen
const first = ref(''), second = ref(''), where = ref('')
/** the second item was picked by hand: pasting another one keeps it as the yardstick */
let mine = false
const a = computed(() => choices.value.find(c => c.key === first.value) ?? null)
const rivals = computed(() => (a.value ? choices.value.filter(c => c.key !== first.value && c.slots.some(s => a.value!.slots.includes(s))) : []))
const b = computed(() => rivals.value.find(c => c.key === second.value) ?? null)
const common = computed(() => (a.value && b.value ? a.value.slots.filter(s => b.value!.slots.includes(s)) : []))
const slot = computed(() => (common.value.includes(where.value) ? where.value : common.value[0] ?? ''))
const slotText = (s: string) => { const i = summary.value?.slots.find(x => x.slot === s)?.item; return `${slotName(s, i)} (${i ? `ora ${itemName(i)}` : 'vuoto'})` }
/** Someone to compare with: another item found around, otherwise what is worn there. */
function pair() {
  if (b.value && mine) return
  mine = false
  const other = rivals.value.find(c => c.from === 'Incollati') ?? rivals.value.find(c => c.from === 'Da valutare') ?? rivals.value.find(c => c.raw === null && c.slots[0] === a.value!.slots[0]) ?? rivals.value[0]
  second.value = other?.key ?? ''
}
function swap() { const x = first.value; first.value = second.value; second.value = x; mine = true }

watch(() => props.build.id, () => {
  try { pasted.value = JSON.parse(localStorage.getItem(KEY.value) ?? '[]') } catch { pasted.value = [] }
  first.value = second.value = ''; summary.value = null; kept.value = []; goal.value = null
  void load()
}, { immediate: true })
onActivated(load)
watch(() => props.fresh, f => {
  if (f?.build !== props.build.id) return
  const at = Date.now()
  keep([{ ...f, at }, ...pasted.value.filter(p => p.raw !== f.raw)].slice(0, 12))
  first.value = choices.value.find(c => c.raw === f.raw)?.key ?? `p${at}`
}, { immediate: true })
watch([a, rivals], () => { if (a.value) { if (!b.value || !mine) pair() } else first.value = choices.value.find(c => c.raw !== null && c.from !== `BiS «${tierName(goal.value?.tier)}»`)?.key ?? '' }, { immediate: true })

// ---- the answer
const r = useAsk(() => [props.build.id, summary.value?.profile.DPS, summary.value?.profile.TotalEHP, a.value?.key, b.value?.key, slot.value], async signal => {
  if (!a.value || !b.value || !slot.value) return null
  const { list } = await api<{ list: Compared[] }>('/build/run', { id: props.build.id, cmd: 'compare', params: { slot: slot.value, explain: true, against: b.value.raw ?? undefined, items: [{ slot: slot.value, raw: a.value.raw ?? undefined }] } }, { signal })
  return { c: list[0].slots?.[0] ?? null, error: list[0].error, a: a.value, b: b.value }
}, () => props.build.id)
const shown = computed(() => r.data.value)
</script>

<template>
  <div class="stack">
    <p v-if="error" class="notice" role="alert">{{ error }}</p>
    <div class="who">
      <label>Questo<select v-model="first"><option value="" disabled>Scegli un item</option><optgroup v-for="[t, l] in grouped(choices)" :key="t" :label="t"><option v-for="c in l" :key="c.key" :value="c.key">{{ c.text }}</option></optgroup></select></label>
      <button class="swap" :disabled="!b" aria-label="Scambia i due item" title="Scambia i due item" @click="swap">⇄</button>
      <label>Contro questo<select v-model="second" :disabled="!a" @change="mine = true"><option value="" disabled>{{ a && !rivals.length ? 'Niente per lo stesso slot' : 'Scegli un item' }}</option><optgroup v-for="[t, l] in grouped(rivals)" :key="t" :label="t"><option v-for="c in l" :key="c.key" :value="c.key">{{ c.text }}</option></optgroup></select></label>
      <label v-if="common.length > 1">Dove<select :value="slot" @change="where = ($event.target as HTMLSelectElement).value"><option v-for="s in common" :key="s" :value="s">{{ slotText(s) }}</option></select></label>
    </div>
    <p v-if="!a" class="empty">Scegli un item che hai addosso, oppure incollane uno o più: restano nei menu, insieme a quelli da valutare e al BiS, e li confronti due alla volta.</p>
    <p v-else-if="!rivals.length" class="empty">Non c'è altro per lo stesso slot. Incolla un secondo item per confrontarli.</p>
    <p v-else-if="r.error.value" class="notice" role="alert">{{ r.error.value }}</p>
    <Wait v-else-if="!shown">Provo tutti e due sulla build…</Wait>
    <p v-else-if="!shown.c" class="notice">{{ shown.error ?? `${itemName(shown.a.item)} non va in questo slot` }}.</p>
    <div v-else class="stack answer" :class="{ stale: r.loading.value }">
      <p class="next" role="status">{{ winner(shown.c, itemName(shown.a.item), itemName(shown.b.item)) }}</p>
      <h4>Con {{ itemName(shown.a.item) }} al posto di {{ itemName(shown.b.item) }}</h4>
      <Impact :c="shown.c" :limit="8" />
      <p v-if="shown.c.problems.length" class="notice"><b>Con {{ itemName(shown.a.item) }}:</b> {{ shown.c.problems.join('; ') }}.</p>
      <div class="pair">
        <div v-for="[c, values] in ([[shown.a, shown.c.gives], [shown.b, shown.c.loses]] as const)" :key="c.key" class="stack tight">
          <ItemCard :game="game" :item="c.item" :values="values" :label="c.from" small />
          <button v-if="c.drop" class="quiet small" @click="c.drop()">{{ c.from === 'Incollati' ? 'Togli dall\'elenco' : 'Togli da quelli da valutare' }}</button>
        </div>
      </div>
      <p class="muted small">Il resto dell'equipaggiamento è quello che indossi oggi. Sotto ogni riga c'è quanto conta con quell'item addosso.</p>
    </div>
  </div>
</template>

<style scoped>
.who { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); gap: .6rem; align-items: end; } .who label { min-width: 0; } .who select { width: 100%; } .who label:nth-of-type(3) { grid-column: 1 / -1; }
.next { padding: .7rem .9rem; border-radius: 8px; font-weight: 600; background: color-mix(in srgb, var(--accent) 9%, transparent); border: 1px solid color-mix(in srgb, var(--accent) 30%, transparent); }
.pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr)); gap: .8rem; align-items: start; } .pair button { justify-self: start; }
.answer { transition: opacity .15s; } .stale { opacity: .55; }
@media (max-width: 560px) { .who { grid-template-columns: minmax(0, 1fr); } .swap { justify-self: start; } }
</style>
