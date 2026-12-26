<script setup lang="ts">
import { computed } from 'vue'
import { short } from '../lib.ts'
import Roll from '../ui/Roll.vue'
import Art from '../ui/Art.vue'
import { show } from '../why.ts'
import { useBuild } from './store.ts'
defineProps<{ compact?: boolean }>()
const b = useBuild()
const s = computed(() => b.summary.value!), p = computed(() => s.value.profile), g = computed(() => b.goal.value?.profile)
const face = computed(() => s.value.slots.find(x => x.slot.startsWith('Weapon 1') && !x.other)?.item ?? s.value.slots.find(x => x.item)?.item)
const RES = [['FireResist', 'Fuoco', '#e2694a'], ['ColdResist', 'Freddo', '#5aa7e0'], ['LightningResist', 'Fulmine', '#e0c04a'], ['ChaosResist', 'Caos', '#b56ad0']] as const
const heads = computed(() => [
  { t: s.value.fullDps ? 'Full DPS' : 'DPS', v: p.value.DPS, f: short, z: g.value && short(g.value.DPS) },
  { t: 'EHP', v: p.value.TotalEHP, f: short, z: g.value && short(g.value.TotalEHP) },
  { t: 'Vita', v: p.value.Life, f: (n: number) => show('Life', n), z: null },
  ...(p.value.EnergyShield ? [{ t: 'Energy Shield', v: p.value.EnergyShield, f: (n: number) => show('EnergyShield', n), z: null }] : []),
])
</script>

<template>
  <div class="hero" :class="{ compact }">
    <div class="back" aria-hidden="true"><Art v-if="face" :game="b.game" :name="face.name" :base="face.base" :rarity="face.rarity" :size="compact ? 180 : 260" /></div>
    <div class="who"><p class="muted small">{{ s.ascendancy !== 'None' ? s.ascendancy : s.class }}, livello {{ s.level }}</p><h1>{{ b.entry.value!.name }}</h1><p>{{ s.skill }}</p></div>
    <dl class="stats"><div v-for="h in heads" :key="h.t"><dt>{{ h.t }}</dt><dd><Roll :value="h.v" :show="h.f" /><small v-if="h.z && h.z !== h.f(h.v)" class="muted">BiS {{ h.z }}</small></dd></div></dl>
    <ul class="list res"><li v-for="[k, t, c] in RES" :key="k" :title="`Resistenza ${t.toLowerCase()} ${p[k]}%`"><span class="small muted">{{ t }}</span><b :class="{ down: k !== 'ChaosResist' && p[k] < 75 }">{{ p[k] }}%</b><span class="meter"><i :style="{ width: `${Math.max(0, Math.min(100, (p[k] / 75) * 100))}%`, background: c }" /></span></li></ul>
    <slot />
  </div>
</template>

<style scoped>
.hero { position: relative; isolation: isolate; overflow: hidden; display: grid; grid-template-columns: minmax(12rem, 1.1fr) auto minmax(13rem, .8fr); align-items: center; gap: 1rem 2.4rem; padding: 1.3rem 1.5rem; border: 1px solid var(--line); border-radius: 12px; background: linear-gradient(100deg, color-mix(in srgb, var(--accent) 13%, var(--surface)), var(--surface) 55%); }
.back { position: absolute; z-index: -1; right: 24%; top: 50%; opacity: .2; transform: translateY(-50%) rotate(28deg); filter: saturate(1.2); }
h1 { font-size: clamp(1.6rem, 1rem + 2vw, 2.5rem); font-weight: 700; font-stretch: 78%; line-height: 1.05; overflow-wrap: anywhere; }
.stats dd small { display: block; margin: 0; }
.res { display: grid; grid-template-columns: 1fr 1fr; gap: .5rem 1.2rem; } .res li { display: grid; grid-template-columns: 1fr auto; align-items: baseline; } .res .meter { grid-column: 1 / -1; height: 4px; }
.compact { grid-template-columns: minmax(0, 1fr); padding: 1.1rem 1.2rem; } .compact .back { right: -10px; } .compact h1 { font-size: 1.7rem; }
@media (max-width: 1000px) { .hero { grid-template-columns: minmax(0, 1fr); } .back { right: -20px; } }
</style>
