<script setup lang="ts">
import { computed } from 'vue'
import { num } from '../lib.ts'
import Board from '../ui/Board.vue'
import { STATS, show } from '../why.ts'
import { useBuild } from './store.ts'
const b = useBuild()
const p = computed(() => b.summary.value!.profile), g = computed(() => b.goal.value?.profile)
const GROUPS = ['Danno', 'Difesa', 'Recupero', 'Risorse', 'Altro'] as const
const rows = (group: string) => Object.entries(STATS).filter(([k, s]) => s.g === group && (p.value[k] || g.value?.[k])).map(([k, s]) => ({ k, t: s.t, a: show(k, p.value[k] ?? 0), z: g.value ? show(k, g.value[k] ?? 0) : null }))
const PANELS = [...GROUPS.map((t, i) => ({ id: t.toLowerCase(), title: t, w: i < 2 ? 6 : 4 })), { id: 'pob', title: 'Come li mostra Path of Building', w: 12 }]
</script>

<template>
  <Board id="build-numbers" :panels="PANELS">
    <template v-for="t in GROUPS" :key="t" #[t.toLowerCase()]>
      <table><thead><tr><th /><th class="num">Oggi</th><th v-if="g" class="num">BiS</th></tr></thead><tbody><tr v-for="r in rows(t)" :key="r.k"><td>{{ r.t }}</td><td class="num">{{ r.a }}</td><td v-if="g" class="num" :class="{ muted: r.a === r.z }">{{ r.z }}</td></tr></tbody></table>
    </template>
    <template #pob><dl class="all"><div v-for="(s, i) in b.summary.value!.stats" :key="i"><dt>{{ s.label }}</dt><dd>{{ s.value === 'inf' ? 'immune' : num(s.value) + (s.percent ? '%' : '') }}</dd></div></dl></template>
  </Board>
</template>

<style scoped>.all { columns: 18rem; column-gap: 2.5rem; } .all div { display: flex; justify-content: space-between; gap: 1rem; padding: .25rem 0; border-bottom: 1px solid var(--line); break-inside: avoid; } dt { color: var(--muted); } dd { margin: 0; font-variant-numeric: tabular-nums; }</style>
