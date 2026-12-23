<script setup lang="ts">
import { computed } from 'vue'
import type { Change } from '../../shared/types.ts'
import { change, tone } from '../lib.ts'

/** Damage and survival at a glance; the second line appears when today's gear gives a different answer. */
const props = defineProps<{ c: Change & { now?: Change | null } }>()
const differs = computed(() => { const n = props.c.now; return !!n && (Math.abs(n.dps - props.c.dps) > 1 || Math.abs(n.ehp - props.c.ehp) > 1) })
</script>

<template>
  <span class="chips"><span class="tag" :class="tone(c.dps)">{{ change(c.dps) }} danno</span><span class="tag" :class="tone(c.ehp)">{{ change(c.ehp) }} soprav.</span><span v-if="differs" class="muted small today">oggi {{ change(c.now!.dps) }} e {{ change(c.now!.ehp) }}</span></span>
</template>

<style scoped>
.chips { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: .25rem; } .today { flex-basis: 100%; text-align: right; }
</style>
