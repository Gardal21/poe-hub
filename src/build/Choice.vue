<script setup lang="ts">
import { computed, ref } from 'vue'
import type { BuildItem, Change, ModWorth } from '../../shared/types.ts'
import Art from '../ui/Art.vue'
import Chips from '../ui/Chips.vue'
import Impact from '../ui/Impact.vue'
import ItemCard from '../ui/ItemCard.vue'
import { together } from '../found.ts'
import TradeLink from '../ui/TradeLink.vue'
import Wait from '../ui/Wait.vue'
import { isGoal, itemName, keptText, mend } from '../why.ts'
import { useAsk, useBuild } from './store.ts'

/** An item that could go in a slot: a line that opens on its modifiers, what each is worth and what the whole build gains or loses. */
const props = defineProps<{ slot: string; item: BuildItem; raw: string; change?: Change | null; /** what the seller asks, in divine orbs */ price?: number | null; /** what the build lacks with it and not with the target piece */ lacks?: string[]; wish?: { type: string; chosen: number; mods: ModWorth[] } | null }>()
const b = useBuild(), league = b.state().config.current, open = ref(false)
const tried = useAsk(() => [open.value, props.slot, props.raw, b.revision.value, b.context.value, b.goal.value?.madeAt], async signal => (open.value ? (await b.compareGoal(props.raw, props.slot, { signal })).list[0] : null), () => props.raw)
const c = computed(() => tried.data.value?.slots?.[0] ?? null)
/** what the target piece gives to the rest of the gear, and this one does not */
const owed = computed(() => (c.value && props.lacks ? props.lacks.filter(t => !c.value!.problems.includes(t)) : []))
const trying = computed(() => b.trial.state.value.items[props.slot]?.raw === props.raw)
</script>

<template>
  <li class="choice">
    <button class="line" :aria-expanded="open" @click="open = !open">
      <Art :game="b.game" :name="item.name" :base="item.base" :rarity="item.rarity" :size="38" />
      <span><span class="name" :class="`r-${item.rarity}`">{{ itemName(item) }}</span><span class="muted small block"><slot /></span></span>
      <Chips v-if="change ?? c" :c="(change ?? c)!" /><span v-else class="muted small open">{{ open ? '' : 'Vedi cosa dà' }}</span>
    </button>
    <div v-if="open" class="stack more">
      <Impact v-if="c" :c="c" /><p v-else-if="tried.error.value || tried.data.value?.error" class="notice" role="alert">{{ tried.error.value || tried.data.value?.error }}</p><Wait v-else :rows="3">Provo il pezzo sulla build…</Wait>
      <p v-if="c?.problems.length" class="notice"><b>Prima di metterlo:</b> {{ mend(c.problems, b.goal.value, slot) }}.</p>
      <p v-if="owed.length" class="notice"><b>Il pezzo BiS dà anche quello che serve al resto:</b> con questo {{ together(owed) }}.</p>
      <p v-if="keptText(c?.kept)" class="muted small">{{ keptText(c?.kept) }}</p>
      <ItemCard :game="b.game" :item="item" :values="c?.gives" small />
      <div class="row">
        <TradeLink :game="b.game" :league="league" :item="item" :wish="wish" />
        <button :aria-pressed="trying" @click="b.trial.setItem(slot, raw, item)">{{ trying ? 'In prova' : 'Provalo' }}</button>
        <button v-if="!b.entry.value?.fromPob" class="quiet" :disabled="b.busy.value" @click="b.apply({ items: [{ slot, raw }] }, `${itemName(item)} è nella build.`)">Mettilo nella build</button>
        <button class="quiet" @click="b.save(slot, itemName(item), raw, price)">Tienilo da valutare</button>
        <button v-if="!isGoal(item) && item.rarity === 'UNIQUE'" class="quiet" @click="b.prefs({ skip: [...new Set([...b.entry.value!.prefs.skip, item.name])] })">Non proporlo più</button>
      </div>
    </div>
  </li>
</template>

<style scoped>
.choice { border-top: 1px solid var(--line); }
.line { width: 100%; display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: .7rem; text-align: left; background: none; border: 0; border-radius: 6px; padding: .45rem .3rem; white-space: normal; }
.line:hover, .line[aria-expanded='true'] { background: var(--raised); } .more { padding: .6rem .3rem 1.1rem; } .open { color: var(--accent); }
</style>
