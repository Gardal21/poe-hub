<script setup lang="ts">
import { computed } from 'vue'
import type { Change } from '../../shared/types.ts'
import { change, tone } from '../lib.ts'
import { effects } from '../why.ts'

/** Damage and survival at a glance; the second line appears when today's gear gives a different answer. */
const props = defineProps<{ c: Change & { now?: Change | null } }>()
const differs = computed(() => { const n = props.c.now; return !!n && (Math.abs(n.dps - props.c.dps) > 1 || Math.abs(n.ehp - props.c.ehp) > 1) })
const still = computed(() => Math.abs(props.c.dps) < .5 && Math.abs(props.c.ehp) < .5)
/** Something chosen for another reason, like the mana it saves, says which one: two zeros, or a loss alone, would look like a mistake. */
const other = computed(() => (still.value || (props.c.score > 0 && props.c.dps < .5 && props.c.ehp < .5) ? effects(props.c.diff ?? []).find(e => e.good && e.size > .01 && !e.label.includes('oltre il massimo')) : undefined))
</script>

<template>
  <span class="chips"><span v-if="other" class="tag up">{{ other.label }} {{ other.delta }}</span><template v-if="!other || !still"><span class="tag" :class="tone(c.dps)">{{ change(c.dps) }} danno</span><span class="tag" :class="tone(c.ehp)">{{ change(c.ehp) }} soprav.</span></template><span v-if="differs" class="muted small today">oggi {{ change(c.now!.dps) }} e {{ change(c.now!.ehp) }}</span></span>
</template>

<style scoped>
.chips { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: .25rem; } .today { flex-basis: 100%; text-align: right; }
</style>
