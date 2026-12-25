<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Board from '../ui/Board.vue'
import { change } from '../lib.ts'
import { STATS, progress, show, slotName, weaknesses } from '../why.ts'
import Doll from './Doll.vue'
import RefsPanel from './RefsPanel.vue'
import SlotPanel from './SlotPanel.vue'
import TierBar from './TierBar.vue'
import { useBuild } from './store.ts'

const b = useBuild()
const view = ref<'worn' | 'bis'>('worn')
const slot = b.slot
/** Opens on the piece to change first. */
watch([b.path, b.target, b.error], ([p, t, e]) => { if (!slot.value && (p || e || (t && !b.goal.value))) slot.value = p?.steps[0]?.slot ?? 'Weapon 1' }, { immediate: true })
function pick(s: string) { slot.value = s; if (matchMedia('(max-width: 900px)').matches) document.querySelector('[data-panel=slot]')?.scrollIntoView({ behavior: 'smooth' }) }

const profile = computed(() => b.summary.value!.profile)
const ROWS = ['DPS', 'TotalEHP', 'PhysicalMaximumHitTaken', 'FireMaximumHitTaken', 'ChaosMaximumHitTaken', 'Life', 'EnergyShield', 'FireResist', 'ColdResist', 'LightningResist', 'ChaosResist', 'EffectiveMovementSpeedMod', 'ManaPerSecondCost', 'ManaRegenRecovery']
const totals = computed(() => {
  const g = b.goal.value?.profile, p = profile.value
  return ROWS.filter(k => p[k] || g?.[k]).map(k => {
    const a = p[k], z = g?.[k] ?? a, top = Math.max(Math.abs(a), Math.abs(z), 1), good = STATS[k].low ? z <= a : z >= a
    return { k, label: STATS[k].t, a: show(k, a), z: show(k, z), pa: Math.max(0, a / top) * 100, pz: Math.max(0, z / top) * 100, good, moved: show(k, a) !== show(k, z), pct: a > 0 && STATS[k].u === undefined ? change((z / a - 1) * 100) : '' }
  })
})
const weak = computed(() => weaknesses(profile.value, b.summary.value?.groups))
/** what the target does for each weak point */
const left = computed(() => (b.goal.value ? weaknesses(b.goal.value.profile).map(w => w.title.replace(/[\d.,]+[KM%]?|−/g, '')) : null))
const share = computed(() => { const l = (b.goal.value?.items ?? []).flatMap(i => { const p = progress(i); return p === null || !i.empty ? [] : [{ p, w: -i.empty }] }), t = l.reduce((n, x) => n + x.w, 0); return t ? l.reduce((n, x) => n + x.p * x.w, 0) / t : null })
const PANELS = [{ id: 'doll', title: 'Equipaggiamento', w: 7 }, { id: 'slot', title: 'Pezzo scelto', w: 5 }, { id: 'refs', title: 'Le build degli altri', w: 5 }, { id: 'totals', title: 'Oggi e con il BiS', w: 7 }, { id: 'weak', title: 'Punti deboli', w: 5 }]
</script>

<template>
  <Board id="build-gear" :panels="PANELS">
    <template #doll-tools><div class="segmented" role="group" aria-label="Quale equipaggiamento"><button :aria-pressed="view === 'worn'" @click="view = 'worn'">Indossato</button><button :aria-pressed="view === 'bis'" :disabled="!b.goal.value" @click="view = 'bis'">BiS</button></div></template>
    <template #doll>
      <div class="stack">
        <TierBar />
        <Doll :view="view" :picked="slot" @pick="pick" />
        <p v-if="share !== null" class="muted small">La barra sotto ogni pezzo dice quanto del lavoro del pezzo BiS fa già il tuo. In tutto sei al {{ Math.round(share * 100) }}%.</p>
      </div>
    </template>
    <template #slot><SlotPanel v-if="slot" :key="b.entry.value?.id" :slot="slot" :first="view" /></template>
    <template #refs><RefsPanel /></template>
    <template #totals>
      <ul class="list totals">
        <li v-for="r in totals" :key="r.k">
          <span>{{ r.label }}</span>
          <span class="bars" aria-hidden="true"><i class="now" :style="{ width: `${r.pa}%` }" /><i v-if="b.goal.value" class="goal" :style="{ width: `${r.pz}%` }" /></span>
          <span class="num">{{ r.a }}<template v-if="r.moved"> → <b>{{ r.z }}</b></template></span>
          <span class="num small" :class="r.moved ? (r.good ? 'up' : 'down') : 'muted'">{{ r.pct }}</span>
        </li>
      </ul>
      <p v-if="b.goal.value" class="legend small muted"><span><i class="now" />Oggi</span><span><i class="goal" />Con il BiS «{{ b.tier.value }}»</span></p>
    </template>
    <template #weak>
      <p v-if="!weak.length" class="empty">Nessun punto debole evidente.</p>
      <ul v-else class="list weak">
        <li v-for="w in weak" :key="w.title" :class="w.level"><h3>{{ w.title }}</h3><p class="muted small">{{ w.text }}</p><p v-if="left" class="small" :class="left.includes(w.title.replace(/[\d.,]+[KM%]?|−/g, '')) ? 'muted' : 'up'">{{ left.includes(w.title.replace(/[\d.,]+[KM%]?|−/g, '')) ? 'Resta anche con il BiS di questo livello.' : 'Il BiS lo risolve.' }}</p></li>
      </ul>
    </template>
  </Board>
</template>

<style scoped>
.totals { display: grid; grid-template-columns: minmax(0, auto) minmax(5rem, 1fr) auto auto; column-gap: .9rem; } .totals li { display: grid; grid-template-columns: subgrid; grid-column: 1 / -1; align-items: center; row-gap: .3rem; padding: .38rem 0; border-top: 1px solid var(--line); } .totals li:first-child { border: 0; }
.bars { display: grid; gap: 2px; } .bars i { transition: width .45s cubic-bezier(.2, .8, .3, 1); height: 5px; border-radius: 0 3px 3px 0; min-width: 2px; } .now { background: var(--context); } .goal { background: var(--series-1); }
.legend { display: flex; flex-wrap: wrap; gap: .3rem 1.2rem; margin-top: .7rem; } .legend i { display: inline-block; width: 14px; height: 5px; border-radius: 2px; margin-right: .4rem; vertical-align: middle; }
.weak li { padding: .6rem 0 .6rem .9rem; border-left: 3px solid var(--line-strong); } .weak li + li { margin-top: .6rem; } .weak .down { border-color: var(--down); color: inherit; } .weak .warn { border-color: var(--warn); color: inherit; }
@media (max-width: 560px) { .totals { grid-template-columns: minmax(0, 1fr) auto; } .bars { grid-column: 1 / -1; order: 3; } .totals li > :last-child { display: none; } }
</style>
