<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onDeactivated, ref } from 'vue'
import type { BuildItem } from '../../shared/types.ts'
import Art from '../ui/Art.vue'
import ItemCard from '../ui/ItemCard.vue'
import WornCard from './WornCard.vue'
import { isGoal, itemName, progress, setName, slotName } from '../why.ts'
import { useBuild } from './store.ts'

const props = defineProps<{ view: 'worn' | 'bis' | 'trial'; picked: string }>()
const emit = defineEmits<{ pick: [slot: string] }>()
const b = useBuild()
interface Cell { slot: string; area?: string; label: string; item: BuildItem | null; share: number | null; locked: boolean; trying: boolean }
const AREA: Record<string, string> = { 'Weapon 1': 'w1', 'Weapon 2': 'w2', Helmet: 'he', 'Body Armour': 'bo', Gloves: 'gl', Boots: 'bt', Amulet: 'am', 'Ring 1': 'r1', 'Ring 2': 'r2', Belt: 'be' }
const cells = computed<Cell[]>(() => (b.summary.value?.slots ?? []).filter(s => s.item || !/^(Arm|Leg) \d/.test(s.slot)).map(s => {
  const t = b.goal.value?.items.find(i => i.slot === s.slot)
  const tried = b.trial.state.value.items[s.slot], trial = props.view === 'trial'
  // what goes to the other set takes the place of both hands there
  const freed = props.view === 'bis' && !t && s.other && b.goal.value?.items.some(i => i.moved?.out)
  const item = trial && tried ? tried.item : props.view === 'bis' && t ? t.item : freed ? null : s.item ?? null
  return { slot: s.slot, area: s.other ? undefined : AREA[s.slot.replace(/ (Swap|Set 3)$/, '')], label: slotName(s.slot, item ?? s.item ?? t?.item), item, share: t && !t.moved && !trial ? progress(t) : null, locked: !trial && b.entry.value?.prefs.locks[s.slot] === true, trying: trial && !!tried }
}))
const body = computed(() => cells.value.filter(c => c.area))
/** the set of weapons the main skill does not use */
const other = computed(() => b.summary.value?.mainSet === 2 ? 1 : 2)
const small = computed(() => [
  { t: `Set di armi ${setName(other.value)}`, l: cells.value.filter(c => !c.area && c.slot.startsWith('Weapon')) },
  { t: 'Gioielli', l: cells.value.filter(c => c.slot.startsWith('Jewel')) },
  { t: b.game === 'poe2' ? 'Flask e charm' : 'Flask', l: cells.value.filter(c => /Flask|Charm/.test(c.slot)) },
  { t: 'Altri', l: cells.value.filter(c => !c.area && !/^Jewel|^Weapon|Flask|Charm/.test(c.slot)) },
].filter(g => g.l.length))
/** Resting on a piece shows it, with its modifiers, and gets the answer about its slot ready. A tap picks it instead: the panel says the same. */
let rest = 0
const tip = ref<{ cell: Cell; at: DOMRect } | null>(null), box = ref<HTMLElement>(), place = ref({ left: '0', top: '0' })
function hover(c: Cell, e: Event) {
  clearTimeout(rest)
  if (e instanceof PointerEvent ? e.pointerType !== 'mouse' : !(e.target as HTMLElement).matches(':focus-visible')) return
  const el = e.currentTarget as HTMLElement
  rest = window.setTimeout(async () => {
    if (props.view !== 'trial') b.peek(c.slot)
    if (!c.item || !el.isConnected) { tip.value = null; return }
    tip.value = { cell: c, at: el.getBoundingClientRect() }
    await nextTick()
    put()
  }, tip.value ? 40 : 110)
}
/** Beside the piece, on the side with room, and never out of the window. */
function put() {
  const t = tip.value, el = box.value
  if (!t || !el) return
  const w = el.offsetWidth, h = el.offsetHeight, right = t.at.right + 10
  const x = right + w < innerWidth - 8 ? right : Math.max(8, t.at.left - w - 10)
  place.value = { left: `${x}px`, top: `${Math.max(8, Math.min(t.at.top, innerHeight - h - 8))}px` }
}
const grows = new ResizeObserver(put)
const watchBox = (el: unknown) => { grows.disconnect(); box.value = el as HTMLElement; if (el) grows.observe(el as HTMLElement) }
const leave = () => { clearTimeout(rest); tip.value = null }
const onScroll = () => { if (tip.value) leave() }
addEventListener('scroll', onScroll, { passive: true, capture: true })
onBeforeUnmount(() => { leave(); grows.disconnect(); removeEventListener('scroll', onScroll, { capture: true }) })
onDeactivated(leave)
const about = (c: Cell) => `${c.label}: ${c.item ? itemName(c.item) : 'vuoto'}${c.share === null ? '' : `, ${Math.round(c.share * 100)}% del BiS`}`
</script>

<template>
  <div class="doll">
    <button v-for="c in body" :key="c.slot" class="cell" :class="[c.item && `b-${c.item.rarity}`, { empty: !c.item, on: picked === c.slot, trying: c.trying, big: /^(w1|w2|bo)$/.test(c.area!) }]" :style="{ gridArea: c.area }" :aria-pressed="picked === c.slot" :aria-label="about(c)" @pointerenter="hover(c, $event)" @pointerleave="leave" @focus="hover(c, $event)" @blur="leave" @keydown.esc="leave" @click="leave(); emit('pick', c.slot)">
      <span class="slot">{{ c.label }}</span>
      <Art v-if="c.item" :key="c.item.name + c.item.base" class="pop-in" :game="b.game" :name="c.item.name" :base="c.item.base" :rarity="c.item.rarity" :size="/^(w1|w2|bo)$/.test(c.area!) ? 96 : c.slot.startsWith('Ring') || c.slot === 'Amulet' ? 46 : 62" />
      <span v-if="c.item" class="name" :class="`r-${c.item.rarity}`">{{ itemName(c.item) }}</span><span v-else class="muted small">Vuoto</span>
      <span v-if="c.share !== null" class="meter" :title="`${Math.round(c.share * 100)}% del lavoro del pezzo BiS`"><i :style="{ width: `${c.share * 100}%` }" /></span>
      <span v-if="c.trying" class="lock tag warn">prova</span><span v-else-if="c.locked" class="lock tag">bloccato</span><span v-else-if="view === 'bis' && c.item && isGoal(c.item)" class="lock tag">raro</span>
    </button>
  </div>
  <div v-for="g in small" :key="g.t" class="more">
    <h4>{{ g.t }}</h4>
    <div class="minis">
      <button v-for="c in g.l" :key="c.slot" class="cell mini" :class="[c.item && `b-${c.item.rarity}`, { empty: !c.item, on: picked === c.slot, trying: c.trying }]" :aria-pressed="picked === c.slot" :aria-label="about(c)" @pointerenter="hover(c, $event)" @pointerleave="leave" @focus="hover(c, $event)" @blur="leave" @keydown.esc="leave" @click="leave(); emit('pick', c.slot)">
        <Art v-if="c.item" :game="b.game" :name="c.item.name" :base="c.item.base" :rarity="c.item.rarity" :size="38" /><span v-else class="plus muted" aria-hidden="true">+</span>
        <span v-if="c.share !== null" class="meter"><i :style="{ width: `${c.share * 100}%` }" /></span>
      </button>
    </div>
  </div>
  <Teleport to="body"><div v-if="tip?.cell.item" :ref="watchBox" class="tipbox" :style="place" role="tooltip">
    <WornCard v-if="view === 'worn'" :key="tip.cell.slot" :slot="tip.cell.slot" :item="tip.cell.item" :label="tip.cell.label" quiet />
    <ItemCard v-else :game="b.game" :item="tip.cell.item" :label="tip.cell.label" small />
  </div></Teleport>
</template>

<style scoped>
.tipbox { position: fixed; z-index: 60; width: min(23rem, calc(100vw - 16px)); pointer-events: none; border-radius: 9px; box-shadow: 0 14px 40px rgb(0 0 0 / .55); }
.doll { display: grid; gap: 8px; grid-template: 'w1 he am w2' 'w1 bo r1 w2' 'gl bo r2 bt' 'gl be be bt' / minmax(0, 1fr) minmax(0, 1.05fr) minmax(0, .8fr) minmax(0, 1fr); }
.cell { --edge: var(--line-strong); position: relative; display: grid; align-content: center; justify-items: center; gap: .15rem; min-width: 0; min-height: 104px; padding: 1.5rem .45rem .7rem; white-space: normal; text-align: center; border: 1px solid color-mix(in srgb, var(--edge) 34%, var(--line)); border-radius: 9px; background: radial-gradient(ellipse at 50% 40%, color-mix(in srgb, var(--edge) 15%, transparent), transparent 72%), var(--sunk); }
.cell { transition: border-color .15s, box-shadow .15s, transform .12s; } .cell:hover { border-color: var(--edge); } .cell.on { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
.cell.empty { border-style: dashed; } .cell.trying { border-color: var(--warn); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--warn) 45%, transparent); } .cell.trying.on { border-color: var(--accent); }
.slot { position: absolute; top: .35rem; left: .55rem; font-size: .74rem; color: var(--muted); }
.name { font-size: .93rem; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
.meter { position: absolute; inset: auto .55rem .35rem; height: 3px; }
.lock { position: absolute; top: .3rem; right: .35rem; font-size: .7rem; }
.more { display: flex; align-items: center; flex-wrap: wrap; gap: .4rem .9rem; margin-top: .8rem; } .more h4 { min-width: 5.6rem; }
.minis { display: flex; flex-wrap: wrap; gap: 6px; } .mini { width: 54px; min-height: 54px; padding: .3rem; } .mini .meter { inset: auto .35rem .25rem; } .plus { font-size: 1.2rem; }
@media (max-width: 520px) { .doll { gap: 6px; grid-template: 'w1 w2' 'he am' 'bo bo' 'r1 r2' 'gl bt' 'be be' / 1fr 1fr; } .cell:not(.mini) { min-height: 92px; } }
</style>
