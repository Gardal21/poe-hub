<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Change } from '../../shared/types.ts'
import Impact from './Impact.vue'

/** The same change seen twice: on the build as it is today and with the target gear on. */
const props = defineProps<{ c: Change & { now?: Change | null }; quiet?: boolean; limit?: number; goalFirst?: boolean }>()
const goal = ref(props.goalFirst)
const shown = computed(() => (props.c.now && !goal.value ? props.c.now : props.c))
</script>

<template>
  <div class="stack tight">
    <div v-if="c.now" class="segmented" role="group" aria-label="Con quale equipaggiamento"><button :aria-pressed="!goal" @click="goal = false">Se lo fai oggi</button><button :aria-pressed="goal" @click="goal = true">Con tutto il BiS</button></div>
    <Impact :c="shown" :quiet="quiet" :limit="limit" />
  </div>
</template>
