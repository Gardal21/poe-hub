<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue'

/** A number that runs to its new value instead of jumping, so the eye sees which way it went. */
const props = defineProps<{ value: number; show: (n: number) => string }>()
const now = ref(props.value)
let frame = 0
watch(() => props.value, to => {
  cancelAnimationFrame(frame)
  const from = now.value, t0 = performance.now()
  if (!Number.isFinite(from) || !Number.isFinite(to) || matchMedia('(prefers-reduced-motion: reduce)').matches) { now.value = to; return }
  const step = (t: number) => {
    const p = Math.min(1, (t - t0) / 380)
    now.value = p === 1 ? to : from + (to - from) * (1 - (1 - p) ** 3)
    if (p < 1) frame = requestAnimationFrame(step)
  }
  frame = requestAnimationFrame(step)
})
onUnmounted(() => cancelAnimationFrame(frame))
</script>

<template><span class="roll-n">{{ show(now) }}</span></template>

<style scoped>.roll-n { font-variant-numeric: tabular-nums; }</style>
