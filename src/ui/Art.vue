<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Game } from '../../shared/types.ts'
const props = defineProps<{ game: Game; name?: string; base?: string; rarity?: string; size?: number }>()
/** Uniques have their own picture, the rest show their base. */
const names = computed(() => [...new Set([props.name === 'BiS' ? undefined : props.name, props.base?.replace(/ \(.+\)$/, '')].filter(Boolean) as string[])])
const at = ref(0)
watch(names, () => { at.value = 0 })
const src = computed(() => (names.value[at.value] ? `/art?game=${props.game}&name=${encodeURIComponent(names.value[at.value])}` : ''))
</script>

<template>
  <span class="art" :class="rarity && `b-${rarity.toUpperCase()}`" :style="{ '--s': `${size ?? 44}px` }">
    <img v-if="src" :src="src" alt="" loading="lazy" draggable="false" @error="at++" />
    <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 20 12 12 21 4 12Z" fill="none" stroke="currentColor" stroke-width="1.2" /></svg>
  </span>
</template>

<style scoped>
.art { flex: none; display: grid; place-items: center; width: var(--s); height: var(--s); }
img { display: block; width: var(--s); height: var(--s); object-fit: contain; }
svg { width: 45%; color: var(--line-strong); }
</style>
