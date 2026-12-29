<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { tierName, type BuildStore } from '../build/store.ts'
import Art from '../ui/Art.vue'
import Chips from '../ui/Chips.vue'
import ItemCard from '../ui/ItemCard.vue'
import TradeLink from '../ui/TradeLink.vue'
import { afterStep, itemName, slotName } from '../why.ts'

/** The way to the target gear, one piece at a time, with the search on the trade site ready. */
const props = defineProps<{ b: BuildStore }>()
const at = ref(0), path = computed(() => props.b.path.value), step = computed(() => path.value?.steps[at.value])
watch(path, () => { at.value = 0 })
const wish = computed(() => props.b.goal.value?.items.find(i => i.slot === step.value?.slot)?.valuable ?? null)
</script>

<template>
  <div v-if="step && path" class="stack tight">
    <div class="head"><Art :game="b.game" :name="step.item.name" :base="step.item.base" :rarity="step.item.rarity" :size="38" />
      <div class="grow"><p class="small muted">{{ slotName(step.slot, step.item) }}, spesa «{{ tierName(b.tier.value) }}»</p><p class="name" :class="`r-${step.item.rarity}`">{{ itemName(step.item) }}</p></div>
      <span class="row turn"><button class="small" aria-label="Pezzo prima" :disabled="!at" @click="at--">‹</button><span class="small muted">{{ at + 1 }}/{{ path.steps.length }}</span><button class="small" aria-label="Pezzo dopo" :disabled="at >= path.steps.length - 1" @click="at++">›</button></span>
    </div>
    <Chips :c="step" class="chips" />
    <p class="small muted">{{ afterStep(path, at) }}</p>
    <details class="small"><summary>{{ step.onlyRunes ? 'Le rune da mettere' : 'I mod da cercare' }}</summary><ItemCard :game="b.game" :item="step.item" :values="step.gives" small /></details>
    <div v-if="!step.onlyRunes" class="row"><TradeLink small :game="b.game" :league="b.state().config.current" :item="step.item" :wish="wish" /></div>
  </div>
  <p v-else class="small muted">{{ b.error.value || (path ? 'Sei già al BiS per questa spesa.' : b.goal.value ? 'Metto in ordine i pezzi…' : b.entry.value ? 'Calcola il BiS della build per sapere cosa cambiare per primo.' : 'Importa una build per sapere cosa cambiare per primo.') }} <a v-if="!b.goal.value" :href="`#${b.game}/build`">Apri la build</a></p>
</template>

<style scoped>
.head { display: flex; gap: .6rem; align-items: center; } .head .grow { flex: 1; min-width: 0; } .turn { flex-wrap: nowrap; gap: .3rem; } .chips { justify-content: flex-start; }
</style>
