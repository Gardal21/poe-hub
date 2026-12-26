<script setup lang="ts">
import { computed, ref } from 'vue'
import { api } from '../lib.ts'
import Art from '../ui/Art.vue'
import Board from '../ui/Board.vue'
import Chips from '../ui/Chips.vue'
import Impact from '../ui/Impact.vue'
import TradeLink from '../ui/TradeLink.vue'
import Wait from '../ui/Wait.vue'
import { isUnique } from '../../shared/slots.ts'
import type { TrialPart } from '../../shared/types.ts'
import { itemName, slotName } from '../why.ts'
import Doll from './Doll.vue'
import GemEditor from './GemEditor.vue'
import ItemPicker from './ItemPicker.vue'
import { useBuild } from './store.ts'

const b = useBuild(), t = b.trial
const slot = b.slot
if (!slot.value) slot.value = b.mainHand.value
function pick(s: string) { slot.value = s; if (matchMedia('(max-width: 900px)').matches) document.querySelector('[data-panel=pick]')?.scrollIntoView({ behavior: 'smooth' }) }
const groups = computed(() => (b.summary.value?.groups ?? []).filter(g => g.gems.length && !g.source).sort((x, y) => Number(y.index === main.value) - Number(x.index === main.value) || Number(y.on) - Number(x.on)))
const main = computed(() => b.summary.value?.mainGroup)
const skill = (index: number) => { const g = b.summary.value?.groups.find(x => x.index === index); return g?.gems.filter(x => !x.support).map(x => x.name).join(', ') || 'Solo support' }
const r = computed(() => t.result.data.value)
const what = (p: TrialPart) => (p.group ? `Gemme: ${skill(p.group)}` : p.item ? itemName(p.item) : 'Slot vuoto')
const drop = (p: TrialPart) => (p.group ? t.setGems(p.group, t.own(p.group)) : t.dropItem(p.slot!))

async function keep() {
  await b.apply(t.body.value, 'La prova è diventata la tua build.')
  if (!b.error.value) t.clear()
}
const code = ref(''), copied = ref(false)
const copy = () => b.run(async () => {
  code.value = (await api<{ code: string }>('/build/code', { id: b.entry.value!.id, ...t.body.value })).code
  copied.value = await navigator.clipboard.writeText(code.value).then(() => true, () => false)
})
const PANELS = [{ id: 'gear', title: 'Equipaggiamento', w: 7 }, { id: 'pick', title: 'Cosa ci metti', w: 5 }, { id: 'result', title: 'Cosa cambia', w: 7 }, { id: 'gems', title: 'Gemme', w: 5 }]
</script>

<template>
  <Board id="build-trial" :panels="PANELS">
    <template #gear><Doll view="trial" :picked="slot" @pick="pick" /></template>
    <template #pick><ItemPicker :key="b.entry.value?.id" :slot="slot" /></template>
    <template #gems>
      <div class="stack">
        <p class="muted small">Tocca una gemma per cambiarla. Livelli e qualità contano subito.</p>
        <details v-for="g in groups" :key="g.index" class="group" :open="g.index === main || !!t.state.value.gems[g.index]"><summary><b>{{ skill(g.index) }}</b> <span v-if="g.index === main" class="tag">principale</span><span v-if="t.state.value.gems[g.index]" class="tag warn">in prova</span><span v-else-if="!g.on" class="tag">spenta</span></summary><GemEditor class="inside" :group="g.index" /></details>
      </div>
    </template>
    <template #result>
      <p v-if="!t.size.value" class="empty">Scegli un pezzo o cambia una gemma: qui vedi la differenza con la build di oggi, tutto insieme e pezzo per pezzo. La tua build non cambia finché non lo dici tu.</p>
      <p v-else-if="t.result.error.value" class="notice" role="alert">{{ t.result.error.value }}</p>
      <Wait v-else-if="!r">Metto tutto sulla build…</Wait>
      <div v-else class="stack result" :class="{ stale: t.result.loading.value }">
        <Impact :c="r.total" :limit="8" />
        <p v-if="r.total.problems.length" class="notice"><b>Da sistemare:</b> {{ r.total.problems.join('; ') }}.</p>
        <div class="stack tight">
          <h3>{{ r.parts.length > 1 ? 'Quanto ci mette ognuno' : 'Il cambio' }}</h3>
          <p v-if="r.parts.length > 1" class="muted small">Cosa perderesti togliendolo e lasciando gli altri: insieme possono valere più o meno della somma.</p>
          <TransitionGroup tag="ul" name="rows" class="list parts"><li v-for="p in r.parts" :key="p.slot ?? `g${p.group}`">
            <Art :game="b.game" :name="p.item?.name ?? (p.group ? skill(p.group).split(', ')[0] : undefined)" :base="p.item?.base" :rarity="p.item?.rarity" :size="38" />
            <span><span class="name" :class="p.item && `r-${p.item.rarity}`">{{ what(p) }}</span><span v-if="p.slot" class="muted small block">{{ slotName(p.slot, p.item) }}</span></span>
            <Chips :c="p" />
            <span class="row end"><TradeLink v-if="p.item && isUnique(p.item)" small :game="b.game" :league="b.state().config.current" :item="p.item" /><button class="quiet x" :aria-label="`Togli ${what(p)} dalla prova`" @click="drop(p)">✕</button></span>
          </li></TransitionGroup>
        </div>
        <div class="row">
          <button v-if="!b.entry.value?.fromPob" class="primary" :disabled="b.busy.value" @click="keep">Metti tutto nella build</button>
          <button :class="{ primary: b.entry.value?.fromPob }" :disabled="b.busy.value" @click="copy">Copia il codice per Path of Building</button>
          <button class="quiet" @click="t.clear()">Svuota la prova</button>
        </div>
        <p v-if="code" class="small" role="status">{{ copied ? 'Codice copiato: in Path of Building usa Import.' : 'Copialo da qui:' }}<textarea v-if="!copied" class="code" readonly rows="3" :value="code" aria-label="Codice di Path of Building" @focus="($event.target as HTMLTextAreaElement).select()" /></p>
      </div>
    </template>
  </Board>
</template>

<style scoped>
.group { border: 1px solid var(--line); border-radius: 9px; background: var(--sunk); } .group > summary { padding: .6rem .8rem; } .inside { padding: 0 .6rem .7rem; }
.result { transition: opacity .15s; } .result.stale { opacity: .55; }
.parts > li { display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto; align-items: center; gap: .3rem .7rem; padding: .45rem 0; border-top: 1px solid var(--line); } .x { padding: .1rem .4rem; } .end { flex-wrap: nowrap; }
.code { font: .75rem/1.4 ui-monospace, Consolas, monospace; margin-top: .4rem; }
@media (max-width: 560px) { .parts > li { grid-template-columns: auto minmax(0, 1fr) auto; } .parts .chips { grid-column: 2 / -1; grid-row: 2; justify-content: flex-start; } }
</style>
