<script setup lang="ts">
import { computed } from 'vue'
import type { BuildItem } from '../../shared/types.ts'
import Art from '../ui/Art.vue'
import { isGoal, itemName, progress, slotName } from '../why.ts'
import { useBuild } from './store.ts'

const props = defineProps<{ view: 'worn' | 'bis' | 'trial'; picked: string }>()
const emit = defineEmits<{ pick: [slot: string] }>()
const b = useBuild()
interface Cell { slot: string; label: string; item: BuildItem | null; share: number | null; locked: boolean; trying: boolean }
const cells = computed<Cell[]>(() => (b.summary.value?.slots ?? []).filter(s => s.item || !/^(Arm|Leg) \d/.test(s.slot)).map(s => {
  const t = b.goal.value?.items.find(i => i.slot === s.slot)
  const tried = b.trial.state.value.items[s.slot], trial = props.view === 'trial'
  const item = trial && tried ? tried.item : props.view === 'bis' && t ? t.item : s.item ?? null
  return { slot: s.slot, label: slotName(s.slot, item ?? s.item ?? t?.item), item, share: t && !trial ? progress(t) : null, locked: !trial && b.entry.value?.prefs.locks[s.slot] === true, trying: trial && !!tried }
}))
const AREA: Record<string, string> = { 'Weapon 1': 'w1', 'Weapon 2': 'w2', Helmet: 'he', 'Body Armour': 'bo', Gloves: 'gl', Boots: 'bt', Amulet: 'am', 'Ring 1': 'r1', 'Ring 2': 'r2', Belt: 'be' }
const body = computed(() => cells.value.filter(c => AREA[c.slot]))
const small = computed(() => [
  { t: 'Gioielli', l: cells.value.filter(c => c.slot.startsWith('Jewel')) },
  { t: b.game === 'poe2' ? 'Flask e charm' : 'Flask', l: cells.value.filter(c => /Flask|Charm/.test(c.slot)) },
  { t: 'Altri', l: cells.value.filter(c => !AREA[c.slot] && !/^Jewel|Flask|Charm/.test(c.slot)) },
].filter(g => g.l.length))
/** Resting on a piece is enough to get its answer ready. */
let rest = 0
const hover = (s: string) => { clearTimeout(rest); if (props.view !== 'trial') rest = window.setTimeout(() => b.peek(s), 90) }
const about = (c: Cell) => `${c.label}: ${c.item ? itemName(c.item) : 'vuoto'}${c.share === null ? '' : `, ${Math.round(c.share * 100)}% del BiS`}`
</script>

<template>
  <div class="doll">
    <button v-for="c in body" :key="c.slot" class="cell" :class="[c.item && `b-${c.item.rarity}`, { empty: !c.item, on: picked === c.slot, trying: c.trying, big: ['Weapon 1', 'Weapon 2', 'Body Armour'].includes(c.slot) }]" :style="{ gridArea: AREA[c.slot] }" :aria-pressed="picked === c.slot" :aria-label="about(c)" @pointerenter="hover(c.slot)" @click="emit('pick', c.slot)">
      <span class="slot">{{ c.label }}</span>
      <Art v-if="c.item" :key="c.item.name + c.item.base" class="pop-in" :game="b.game" :name="c.item.name" :base="c.item.base" :size="['Weapon 1', 'Weapon 2', 'Body Armour'].includes(c.slot) ? 96 : c.slot.startsWith('Ring') || c.slot === 'Amulet' ? 46 : 62" />
      <span v-if="c.item" class="name" :class="`r-${c.item.rarity}`">{{ itemName(c.item) }}</span><span v-else class="muted small">Vuoto</span>
      <span v-if="c.share !== null" class="meter" :title="`${Math.round(c.share * 100)}% del lavoro del pezzo BiS`"><i :style="{ width: `${c.share * 100}%` }" /></span>
      <span v-if="c.trying" class="lock tag warn">prova</span><span v-else-if="c.locked" class="lock tag">bloccato</span><span v-else-if="view === 'bis' && c.item && isGoal(c.item)" class="lock tag">raro</span>
    </button>
  </div>
  <div v-for="g in small" :key="g.t" class="more">
    <h4>{{ g.t }}</h4>
    <div class="minis">
      <button v-for="c in g.l" :key="c.slot" class="cell mini" :class="[c.item && `b-${c.item.rarity}`, { empty: !c.item, on: picked === c.slot, trying: c.trying }]" :aria-pressed="picked === c.slot" :aria-label="about(c)" :title="about(c)" @pointerenter="hover(c.slot)" @click="emit('pick', c.slot)">
        <Art v-if="c.item" :game="b.game" :name="c.item.name" :base="c.item.base" :size="38" /><span v-else class="plus muted" aria-hidden="true">+</span>
        <span v-if="c.share !== null" class="meter"><i :style="{ width: `${c.share * 100}%` }" /></span>
      </button>
    </div>
  </div>
</template>

<style scoped>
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
