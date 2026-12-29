<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import Board from '../ui/Board.vue'
import Bars from '../ui/Bars.vue'
import { progress, weakThen, weaknesses } from '../why.ts'
import Doll from './Doll.vue'
import RefsPanel from './RefsPanel.vue'
import SlotPanel from './SlotPanel.vue'
import TierBar from './TierBar.vue'
import { tierName, useBuild } from './store.ts'

const b = useBuild()
const view = ref<'worn' | 'bis'>('worn')
const slot = b.slot
/** Opens on the piece to change first; until the order is known, on the one that does the least of what the target asks. */
const guess = computed(() => (b.goal.value?.items ?? []).filter(i => !i.own && !/Jewel|Flask|Charm/.test(i.slot)).map(i => ({ slot: i.slot, lacks: (1 - (progress(i) ?? 1)) * -(i.empty ?? 0) })).sort((x, y) => y.lacks - x.lacks)[0]?.slot)
let wait = 0
watch([b.path, b.target, b.error], ([p, t, e]) => {
  clearTimeout(wait)
  if (slot.value) return
  if (p || e || (t && !b.goal.value)) slot.value = p?.steps[0]?.slot ?? b.mainHand.value
  else if (t) wait = window.setTimeout(() => { slot.value ||= guess.value ?? b.mainHand.value }, 600)
}, { immediate: true })
onUnmounted(() => clearTimeout(wait))
function pick(s: string) { slot.value = s; if (matchMedia('(max-width: 900px)').matches) document.querySelector('[data-panel=slot]')?.scrollIntoView({ behavior: 'smooth' }) }

const profile = computed(() => b.summary.value!.profile)
const weak = computed(() => weaknesses(profile.value, b.summary.value?.groups))
/** what the target does for each weak point */
const then = computed(() => (b.goal.value ? weaknesses(b.goal.value.profile) : null))
const share = computed(() => { const l = (b.goal.value?.items ?? []).flatMap(i => { const p = progress(i); return p === null || !i.empty ? [] : [{ p, w: -i.empty }] }), t = l.reduce((n, x) => n + x.w, 0); return t ? l.reduce((n, x) => n + x.p * x.w, 0) / t : null })
const PANELS = [{ id: 'doll', title: 'Equipaggiamento', w: 7 }, { id: 'slot', title: 'Pezzo scelto', w: 5 }, { id: 'totals', title: 'Oggi e con il BiS', w: 7 }, { id: 'weak', title: 'Punti deboli', w: 7 }, { id: 'refs', title: 'Chi gioca la tua build', w: 7 }]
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
      <Bars :a="profile" :z="b.goal.value?.profile" :names="['Oggi', `Con il BiS «${tierName(b.tier.value)}»`]" />
    </template>
    <template #weak>
      <p v-if="!weak.length" class="empty">Nessun punto debole evidente.</p>
      <ul v-else class="list weak">
        <li v-for="w in weak" :key="w.title" :class="w.level"><h3>{{ w.title }}</h3><p class="muted small">{{ w.text }}</p><p v-if="then" class="small" :class="weakThen(w, then, 'il BiS').good ? 'up' : 'muted'">{{ weakThen(w, then, 'il BiS').text }}</p></li>
      </ul>
    </template>
  </Board>
</template>

<style scoped>
.weak li { padding: .6rem 0 .6rem .9rem; border-left: 3px solid var(--line-strong); } .weak li + li { margin-top: .6rem; } .weak .down { border-color: var(--down); color: inherit; } .weak .warn { border-color: var(--warn); color: inherit; }
</style>
