<script setup lang="ts">
import { computed } from 'vue'
import type { Compared } from '../../shared/types.ts'
import { family, isUnique, kindOf } from '../../shared/slots.ts'
import Art from '../ui/Art.vue'
import Chips from '../ui/Chips.vue'
import TradeLink from '../ui/TradeLink.vue'
import { isGoal, slotName } from '../why.ts'
import { useAsk, useBuild } from './store.ts'

/** What players of the same build wear in a slot, and what it would do here. */
const props = defineProps<{ slot: string }>()
const b = useBuild(), league = b.state().config.current
const n = computed(() => b.refs.value?.n ?? 0)
const h = computed(() => b.refs.value?.slots[kindOf(props.slot)] ?? null)
const uniques = computed(() => (h.value?.uniques ?? []).filter(u => u.raw && u.item).slice(0, 8))
const worn = computed(() => b.summary.value?.slots.find(s => s.slot === props.slot)?.item)
const goal = computed(() => b.goal.value?.items.find(i => i.slot === props.slot) ?? null)
const tried = useAsk(() => [props.slot, b.revision.value, b.context.value, b.goal.value?.madeAt, uniques.value.map(u => u.name).join()], async signal => (uniques.value.length ? (await b.ask<{ list: Compared[] }>('compare', { slot: props.slot, items: uniques.value.map(u => ({ raw: u.raw, slot: props.slot })) }, { signal })).list : null), () => props.slot)
const has = (line: string) => [worn.value, goal.value && isGoal(goal.value.item) ? goal.value.item : null].map(i => !!i && !isUnique(i) && i.lines.some(l => family(l) === line))
const mods = computed(() => (h.value?.mods ?? []).filter(m => m.n > 1 || n.value < 3).slice(0, 12).map(m => ({ ...m, has: has(m.name) })))
const share = (k: number) => `${Math.round((k / Math.max(1, n.value)) * 100)}%`
</script>

<template>
  <div class="stack">
    <p v-if="!n" class="empty">Non ci sono ancora build con cui confrontarsi. Aggiungile dal pannello «Le build degli altri», qui sotto: bastano i link pobb.in.</p>
    <p v-else-if="!h" class="empty">Nelle {{ n }} build di confronto questo slot è vuoto.</p>
    <template v-else>
      <p class="muted small">In {{ n === 1 ? 'una build' : `${n} build` }} con la tua stessa abilità. Accanto, cosa farebbe alla tua.</p>
      <ul v-if="uniques.length" class="list">
        <li v-for="(u, i) in uniques" :key="u.name" class="one">
          <Art :game="b.game" :name="u.item!.name" :base="u.item!.base" :size="40" />
          <span><span class="name r-UNIQUE">{{ u.name }}</span><span class="share"><span class="meter"><i :style="{ width: share(u.n) }" /></span><span class="muted small">{{ u.n }} su {{ n }}</span></span></span>
          <Chips v-if="tried.data.value?.[i]?.slots?.[0]" :c="tried.data.value[i].slots![0]" /><span v-else class="muted small">{{ worn?.name === u.name ? 'lo hai' : tried.loading.value ? '…' : 'non va qui' }}</span>
          <span class="row acts"><TradeLink small :game="b.game" :league="league" :unique="u.item!" /><button class="small" @click="b.trial.setItem(slot, u.raw!, u.item!)">Provalo</button></span>
        </li>
      </ul>
      <div v-if="mods.length" class="stack tight">
        <h3>{{ uniques.length ? `Quando è un raro (${Math.round(h.rare * 100)}%)` : `Tutti ci mettono un raro` }}, i mod più comuni</h3>
        <ul class="list mods"><li v-for="m in mods" :key="m.name"><span class="mod">{{ m.name }}</span><span class="muted small">{{ m.n }} su {{ n }}</span><span class="small" :class="m.has[0] ? 'up' : m.has[1] ? 'warn' : 'muted'">{{ m.has[0] ? 'ce l\'hai' : m.has[1] ? 'nel BiS' : '' }}</span></li></ul>
      </div>
      <p v-if="h.types.length > 1 && slot.startsWith('Weapon')" class="muted small">{{ slotName(slot) }}: {{ h.types.map(t => `${t.name} ${t.n}`).join(', ') }}.</p>
    </template>
  </div>
</template>

<style scoped>
.one { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: .35rem .7rem; padding: .55rem 0; border-top: 1px solid var(--line); } .one:first-child { border: 0; }
.share { display: flex; align-items: center; gap: .5rem; } .share .meter { flex: 1; max-width: 9rem; } .acts { grid-column: 2 / -1; }
.mods li { display: grid; grid-template-columns: minmax(0, 1fr) auto 4.2rem; gap: .7rem; padding: .28rem 0; border-top: 1px solid var(--line); } .mods li > :last-child { text-align: right; } .mod { color: #a9b4f5; font-size: .92rem; }
</style>
