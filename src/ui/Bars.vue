<script setup lang="ts">
import { computed } from 'vue'
import type { Profile } from '../../shared/types.ts'
import { change } from '../lib.ts'
import { STATS, show } from '../why.ts'

/** The main figures of a build, beside those of another one or of the same one after a change. `apart`: two builds, not a before and an after. */
const props = defineProps<{ a: Profile; z?: Profile | null; names: [string, string]; apart?: boolean }>()
const ROWS = ['DPS', 'TotalEHP', 'PhysicalMaximumHitTaken', 'FireMaximumHitTaken', 'ChaosMaximumHitTaken', 'Life', 'EnergyShield', 'FireResist', 'ColdResist', 'LightningResist', 'ChaosResist', 'EffectiveMovementSpeedMod', 'ManaPerSecondCost', 'ManaRegenRecovery']
const rows = computed(() => ROWS.filter(k => props.a[k] || props.z?.[k]).map(k => {
  const a = props.a[k] ?? 0, z = props.z?.[k] ?? a, top = Math.max(Math.abs(a), Math.abs(z), 1), good = STATS[k].low ? z <= a : z >= a
  // immune to it: the figure means nothing
  const never = (v: number) => v > 1e9, text = (v: number) => (never(v) ? 'immune' : show(k, v))
  return { k, label: STATS[k].t, a: text(a), z: text(z), pa: Math.max(0, a / top) * 100, pz: Math.max(0, z / top) * 100, good, moved: text(a) !== text(z), pct: a > 0 && !never(a) && !never(z) && STATS[k].u === undefined ? change((z / a - 1) * 100) : '' }
}))
</script>

<template>
  <div>
    <ul class="list totals">
      <li v-for="r in rows" :key="r.k">
        <span>{{ r.label }}</span>
        <span class="bars" aria-hidden="true"><i class="now" :style="{ width: `${r.pa}%` }" /><i v-if="z" class="goal" :style="{ width: `${r.pz}%` }" /></span>
        <span class="num">{{ r.a }}<template v-if="r.moved">{{ apart ? ' e ' : ' → ' }}<b>{{ r.z }}</b></template></span>
        <span class="num small" :class="r.moved && !apart ? (r.good ? 'up' : 'down') : 'muted'">{{ r.pct }}</span>
      </li>
    </ul>
    <p v-if="z" class="legend small muted"><span><i class="now" />{{ names[0] }}</span><span><i class="goal" />{{ names[1] }}</span></p>
  </div>
</template>

<style scoped>
.totals { display: grid; grid-template-columns: minmax(0, auto) minmax(5rem, 1fr) auto auto; column-gap: .9rem; } .totals li { display: grid; grid-template-columns: subgrid; grid-column: 1 / -1; align-items: center; row-gap: .3rem; padding: .38rem 0; border-top: 1px solid var(--line); } .totals li:first-child { border: 0; }
.bars { display: grid; gap: 2px; } .bars i { transition: width .45s cubic-bezier(.2, .8, .3, 1); height: 5px; border-radius: 0 3px 3px 0; min-width: 2px; } .now { background: var(--context); } .goal { background: var(--series-1); }
.legend { display: flex; flex-wrap: wrap; gap: .3rem 1.2rem; margin-top: .7rem; } .legend i { display: inline-block; width: 14px; height: 5px; border-radius: 2px; margin-right: .4rem; vertical-align: middle; }
@media (max-width: 560px) { .totals { grid-template-columns: minmax(0, 1fr) auto; } .bars { grid-column: 1 / -1; order: 3; } .totals li > :last-child { display: none; } }
</style>
