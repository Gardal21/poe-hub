<script setup lang="ts">
import { computed } from 'vue'
import type { BuildItem, Compared } from '../../shared/types.ts'
import ItemCard from '../ui/ItemCard.vue'
import { craftRequest } from '../ui/request.ts'
import { useAsk, useBuild } from './store.ts'

/** What is worn in a slot, with what every line of it does for the build as it is today. */
const props = defineProps<{ slot: string; item: BuildItem; label?: string; /** asked only when somebody looks */ quiet?: boolean }>()
const b = useBuild()
// flasks and charms do not count until they are used: only their text says something
const counts = computed(() => !/Flask|Charm/.test(props.slot))
const own = useAsk(() => [props.slot, props.item, b.revision.value], async signal => (counts.value ? (await b.ask<{ list: Compared[] }>('compare', { with: undefined, slot: props.slot, items: [{ slot: props.slot }], explain: true }, { signal, quiet: props.quiet })).list[0]?.slots?.[0]?.gives ?? null : null), () => props.slot)
/** Not for what sits in the tree, nor for the weapons the main skill does not use. */
const craftable = computed(() => counts.value && !/Jewel|Socket/.test(props.slot) && !b.summary.value?.slots.find(s => s.slot === props.slot)?.other)
function improve() { craftRequest.value = { game: b.game, improve: props.slot }; location.hash = `${b.game}/crafting` }
const piece = computed(() => b.summary.value?.plan?.pieces.find(p => p.slot === props.slot))
const WHY = { ground: (s: string) => `lascia il terreno in fiamme che fa esplodere ${s}: senza, la build non fa danno`, detonator: (s: string) => `fa esplodere ${s}: senza, la build non fa danno`, copies: (s: string) => `moltiplica i proiettili di ${s}`, skill: () => 'è un\'abilità in più per la build' }
</script>

<template>
  <ItemCard :game="b.game" :item="item" :values="own.data.value ?? undefined" :label="label" small>
    <p v-if="piece" class="small piece"><b>{{ piece.skill }}</b> {{ WHY[piece.why](b.summary.value!.plan!.skill) }}.</p>
    <div v-if="craftable" class="row more"><button @click="improve">Cosa posso migliorare</button></div>
  </ItemCard>
</template>

<style scoped>.more { padding: 0 .8rem .7rem; } .piece { padding: .5rem .8rem .7rem; border-top: 1px solid var(--line); color: var(--up); }</style>
