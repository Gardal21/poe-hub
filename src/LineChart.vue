<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { num, short, ticks } from './lib.ts'

export interface Line { key: string; label: string; role: 'main' | 'compare' | 'context'; points: { x: number; y: number }[] }
/** x starts at `minX`; `xLabel` names a position in the tooltip, `xTicks` the ones written on the axis. */
const props = defineProps<{ lines: Line[]; maxX: number; title: string; minX?: number; height?: number; xLabel?: (x: number) => string; xTicks?: { x: number; t: string }[]; dots?: boolean; zero?: boolean; format?: (n: number) => string }>()

const box = ref<HTMLElement>()
const width = ref(640)
const H = computed(() => props.height ?? 280), M = { t: 14, r: 16, b: 26, l: 54 }, x0 = computed(() => props.minX ?? 1)
let ro: ResizeObserver | undefined
const fit = (w: number) => { width.value = Math.max(220, w) }
onMounted(() => { fit(box.value!.clientWidth); ro = new ResizeObserver(([e]) => fit(e.contentRect.width)); ro.observe(box.value!) })
onUnmounted(() => ro?.disconnect())

const shown = computed(() => {
  const order = { context: 0, compare: 1, main: 2 }
  return props.lines.map(l => ({ ...l, points: l.points.filter(p => p.x <= props.maxX) })).filter(l => l.points.length).sort((a, b) => order[a.role] - order[b.role])
})
const yTicks = computed(() => {
  const ys = shown.value.flatMap(l => l.points.map(p => p.y))
  return ys.length ? ticks(props.zero ? 0 : Math.min(...ys), Math.max(...ys), H.value < 200 ? 3 : 4) : [0, 1]
})
const x = (d: number) => M.l + ((d - x0.value) / Math.max(1, props.maxX - x0.value)) * (width.value - M.l - M.r)
const y = (v: number) => { const t = yTicks.value, lo = t[0], hi = t[t.length - 1]; return H.value - M.b - ((v - lo) / (hi - lo)) * (H.value - M.t - M.b) }
const marks = computed(() => props.xTicks ?? [1, ...Array.from({ length: Math.floor(props.maxX / 10) }, (_, i) => (i + 1) * 10)].map(x => ({ x, t: String(x) })))
const path = (pts: { x: number; y: number }[]) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.x).toFixed(1)} ${y(p.y).toFixed(1)}`).join('')
const f = (n: number) => (props.format ?? num)(n)

const day = ref<number | null>(null)
const clamp = (d: number) => Math.min(props.maxX, Math.max(x0.value, d))
function onMove(e: PointerEvent) {
  const r = (e.currentTarget as SVGElement).getBoundingClientRect()
  day.value = clamp(Math.round(x0.value + ((e.clientX - r.left - M.l) / (width.value - M.l - M.r)) * (props.maxX - x0.value)))
}
function onKey(e: KeyboardEvent) {
  const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
  if (step) { e.preventDefault(); day.value = clamp((day.value ?? x0.value) + step) }
}
const readout = computed(() => (day.value === null ? [] : [...shown.value].reverse().flatMap(l => {
  const p = l.points.find(p => p.x === day.value)
  return p ? [{ ...l, y: p.y }] : []
})))
const color = { main: 'var(--series-1)', compare: 'var(--series-2)', context: 'var(--context)' }
const last = computed(() => shown.value.filter(l => l.role !== 'context').map(l => ({ role: l.role, p: l.points[l.points.length - 1] })))
</script>

<template>
  <div ref="box" class="chart">
    <svg :width="width" :height="H" role="img" :aria-label="title" tabindex="0" @pointermove="onMove" @pointerleave="day = null" @keydown="onKey" @blur="day = null">
      <g v-for="t in yTicks" :key="t">
        <line :x1="M.l" :x2="width - M.r" :y1="y(t)" :y2="y(t)" class="grid" />
        <text :x="M.l - 8" :y="y(t) + 4" text-anchor="end">{{ short(t) }}</text>
      </g>
      <text v-for="t in marks" :key="t.x" :x="x(t.x)" :y="H - 6" :text-anchor="t.x === maxX && t.t.length > 3 ? 'end' : 'middle'">{{ t.t }}</text>
      <line v-if="day !== null" :x1="x(day)" :x2="x(day)" :y1="M.t" :y2="H - M.b" class="cross" />
      <path v-for="l in shown" :key="l.key" :d="path(l.points)" fill="none" :stroke="color[l.role]" :stroke-width="l.role === 'context' ? 1 : 2" stroke-linejoin="round" stroke-linecap="round" />
      <template v-if="dots"><template v-for="l in shown" :key="l.key"><circle v-for="p in l.points" :key="p.x" :cx="x(p.x)" :cy="y(p.y)" r="4" :fill="color[l.role]" stroke="var(--surface)" stroke-width="2" /></template></template>
      <template v-else><circle v-for="e in last" :key="e.role" :cx="x(e.p.x)" :cy="y(e.p.y)" r="4" :fill="color[e.role]" stroke="var(--surface)" stroke-width="2" /></template>
    </svg>
    <div v-if="day !== null && readout.length" class="tip" :style="x(day) > width / 2 ? { right: `${width - x(day) + 12}px` } : { left: `${x(day) + 12}px` }">
      <p class="muted">{{ xLabel ? xLabel(day) : `Giorno ${day}` }}</p>
      <p v-for="r in readout" :key="r.key"><i :style="{ background: color[r.role] }" /><b>{{ f(r.y) }}</b> <span class="muted">{{ r.label }}</span></p>
    </div>
  </div>
</template>

<style scoped>
.chart { position: relative; min-width: 0; }
svg { display: block; touch-action: pan-y; }
text { fill: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; }
.grid { stroke: var(--line); } .cross { stroke: var(--line-strong); }
.tip { position: absolute; top: 8px; z-index: 2; max-width: 60%; background: var(--raised); border: 1px solid var(--line-strong); border-radius: 8px; padding: .5rem .7rem; font-size: .85rem; pointer-events: none; }
.tip i { display: inline-block; width: 12px; height: 2px; vertical-align: middle; margin-right: .45rem; }
</style>
