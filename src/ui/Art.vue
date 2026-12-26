<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Game } from '../../shared/types.ts'
const props = defineProps<{ game: Game; name?: string; base?: string; rarity?: string; size?: number }>()
/** Uniques have their own picture, the rest show their base: the name of a rare is made up, there is nothing to look for. */
const own = computed(() => props.name && props.name !== 'BiS' && !(props.base && /^(rare|magic|normal)$/i.test(props.rarity ?? '')))
const names = computed(() => [...new Set([own.value ? props.name : undefined, props.base?.replace(/ \(.+\)$/, ''), props.game === 'poe1' && !props.base && props.name ? `${props.name} Support` : undefined].filter(Boolean) as string[])])
const at = ref(0)
/** PoE 1 draws gems and flasks in three layers, one beside the other in the same picture; the last goes at the bottom. */
const layers = ref(0)
const loaded = (e: Event) => { const i = e.target as HTMLImageElement; layers.value = props.game === 'poe1' && i.naturalWidth === 236 ? i.naturalWidth / 3 / i.naturalHeight : 0 }
watch(names, () => { at.value = 0; layers.value = 0 })
const src = computed(() => (names.value[at.value] ? `/art?game=${props.game}&name=${encodeURIComponent(names.value[at.value])}` : ''))
</script>

<template>
  <span class="art" :class="rarity && `b-${rarity.toUpperCase()}`" :style="{ '--s': `${size ?? 44}px` }">
    <i v-if="layers" class="layers" :style="{ aspectRatio: layers, height: layers < .9 ? '100%' : 'auto', width: layers < .9 ? 'auto' : '100%', backgroundImage: Array(3).fill(`url(&quot;${src}&quot;)`).join() }" />
    <img v-else-if="src" :src="src" alt="" loading="lazy" draggable="false" @load="loaded" @error="at++" />
    <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 20 12 12 21 4 12Z" fill="none" stroke="currentColor" stroke-width="1.2" /></svg>
  </span>
</template>

<style scoped>
.art { flex: none; display: grid; place-items: center; width: var(--s); height: var(--s); }
img { display: block; width: var(--s); height: var(--s); object-fit: contain; }
.layers { display: block; background-size: 300% 100%; background-position: 0 0, 50% 0, 100% 0; }
svg { width: 45%; color: var(--line-strong); }
</style>
