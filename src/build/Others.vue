<script setup lang="ts">
import { computed } from 'vue'
import type { Compared } from '../../shared/types.ts'
import { family, isUnique, kindOf } from '../../shared/slots.ts'
import { isGoal, slotName } from '../why.ts'
import Choice from './Choice.vue'
import { useAsk, useBuild } from './store.ts'

/** What players of the same build wear in a slot, and what it would do here. */
const props = defineProps<{ slot: string }>()
const b = useBuild()
const n = computed(() => b.refs.value?.n ?? 0)
const codes = computed(() => b.refs.value?.codes ?? 0), crowd = computed(() => !!b.refs.value?.crowd)
const h = computed(() => b.refs.value?.slots[kindOf(props.slot)] ?? null)
const uniques = computed(() => (h.value?.uniques ?? []).filter(u => u.raw && u.item).slice(0, 8))
const worn = computed(() => b.summary.value?.slots.find(s => s.slot === props.slot)?.item)
const goal = computed(() => b.goal.value?.items.find(i => i.slot === props.slot) ?? null)
const tried = useAsk(() => [props.slot, b.revision.value, b.context.value, b.goal.value?.madeAt, uniques.value.map(u => u.name).join()], async signal => (uniques.value.length ? (await b.ask<{ list: Compared[] }>('compare', { slot: props.slot, items: uniques.value.map(u => ({ raw: u.raw, slot: props.slot })) }, { signal })).list : null), () => props.slot)
const has = (line: string) => [worn.value, goal.value && isGoal(goal.value.item) ? goal.value.item : null].map(i => !!i && !isUnique(i) && i.lines.some(l => family(l) === line))
const mods = computed(() => (h.value?.mods ?? []).filter(m => m.n > 1 || codes.value < 3).slice(0, 12).map(m => ({ ...m, has: has(m.name) })))
const share = (k: number) => `${Math.round((k / Math.max(1, n.value)) * 100)}%`
const often = (k: number) => (crowd.value ? share(k) : `${k} su ${n.value}`)
</script>

<template>
  <div class="stack">
    <p v-if="!n" class="empty">Non ci sono ancora build con cui confrontarsi. Aggiungile dal pannello «Chi gioca la tua build», qui sotto.</p>
    <p v-else-if="!h" class="empty">{{ crowd ? 'Qui nessuno usa un unico abbastanza diffuso da comparire su poe.ninja.' : `Nelle ${n} build di confronto questo slot è vuoto.` }}</p>
    <template v-else>
      <p class="muted small">{{ crowd ? 'Tra i personaggi di poe.ninja' : n === 1 ? 'In una build' : `In ${n} build` }} con la tua stessa abilità. Accanto, cosa farebbe alla tua.</p>
      <ul v-if="uniques.length" class="list">
        <Choice v-for="(u, i) in uniques" :key="u.name" :slot="slot" :item="u.item!" :raw="u.raw!" :change="tried.data.value?.[i]?.slots?.[0]"><span class="share"><span class="meter"><i :style="{ width: share(u.n) }" /></span>{{ often(u.n) }}{{ worn?.name === u.name ? ', lo hai' : '' }}</span></Choice>
      </ul>
      <div v-if="mods.length" class="stack tight">
        <h3>{{ uniques.length ? `Quando è un raro (${Math.round(h.rare * 100)}%)` : `Tutti ci mettono un raro` }}, i mod più comuni</h3>
        <ul class="list mods"><li v-for="m in mods" :key="m.name"><span class="mod">{{ m.name }}</span><span class="muted small">{{ m.n }} su {{ codes }}</span><span class="small" :class="m.has[0] ? 'up' : m.has[1] ? 'warn' : 'muted'">{{ m.has[0] ? 'ce l\'hai' : m.has[1] ? 'nel BiS' : '' }}</span></li></ul>
      </div>
      <p v-else-if="crowd" class="muted small">Per vedere anche i mod dei loro rari, aggiungi il codice di qualche personaggio.</p>
      <p v-if="h.types.length > 1 && slot.startsWith('Weapon')" class="muted small">{{ slotName(slot) }}: {{ h.types.map(t => `${t.name} ${t.n}`).join(', ') }}.</p>
    </template>
  </div>
</template>

<style scoped>
.share { display: flex; align-items: center; gap: .5rem; } .share .meter { flex: 1; max-width: 9rem; }
.mods li { display: grid; grid-template-columns: minmax(0, 1fr) auto 4.2rem; gap: .7rem; padding: .28rem 0; border-top: 1px solid var(--line); } .mods li > :last-child { text-align: right; } .mod { color: #a9b4f5; font-size: .92rem; }
</style>
