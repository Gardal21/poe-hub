<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Compared, FoundItem } from '../../shared/types.ts'
import { butText, NOTHING, priceText, readItems, verdict, weigh } from '../found.ts'
import HowToCopy from '../ui/HowToCopy.vue'
import PasteBox from '../ui/PasteBox.vue'
import Wait from '../ui/Wait.vue'
import { itemName } from '../why.ts'
import Choice from './Choice.vue'
import { found, useAsk, useBuild } from './store.ts'

/** Something else found for a slot, one item or a whole page of the trade site: is it worth it, next to what is worn and to the target? */
const props = defineProps<{ slot: string; base?: string }>()
const b = useBuild(), key = computed(() => `${b.entry.value?.id} ${props.slot}`)
const items = computed(() => found.value[key.value] ?? []), wrong = ref(''), reading = ref(false)
watch(key, () => { wrong.value = '' })
async function read(text: string) {
  const at = key.value
  wrong.value = ''; reading.value = true
  try {
    const got = await readItems(b.game, text, props.base)
    if (!got.length) wrong.value = NOTHING
    // what was pasted before stays, to be judged together
    else found.value = { ...found.value, [at]: [...got, ...(found.value[at] ?? [])].filter((x, i, l) => l.findIndex(y => y.raw === x.raw) === i).slice(0, 60) }
  } catch (e) { wrong.value = (e as Error).message } finally { reading.value = false }
}
const ranked = useAsk(() => [key.value, items.value, b.revision.value, b.context.value, b.goal.value?.madeAt], async signal => (items.value.length ? weigh(p => b.ask<{ list: Compared[] }>('compare', p, { signal }), items.value, b.goal.value, props.slot) : null), () => key.value)
const good = computed(() => ranked.data.value?.filter(r => r.at) ?? []), out = computed(() => ranked.data.value?.filter(r => !r.at) ?? [])
const all = ref(false), FIRST = 6
const clear = () => { found.value = { ...found.value, [key.value]: [] as FoundItem[] }; all.value = false }
const note = (r: { price?: FoundItem['price'] }) => priceText(r.price)
</script>

<template>
  <section class="stack tight found">
    <div class="row spread"><h3>Hai trovato altro?</h3><button v-if="items.length" class="quiet small" @click="clear">Svuota l'elenco</button></div>
    <p class="muted small">Incolla un item dal trade, o tutta la pagina dei risultati: vedi quanto vale per la build, rispetto a quello che hai e al BiS.</p>
    <PasteBox :busy="reading" label="Incolla un item trovato per questo slot" @text="read" />
    <HowToCopy :game="b.game" />
    <p v-if="wrong || ranked.error.value" class="notice" role="alert">{{ wrong || ranked.error.value }}</p>
    <Wait v-if="reading || items.length && !ranked.data.value && !ranked.error.value" art :rows="2">Provo quello che hai trovato…</Wait>
    <ul v-if="good.length" class="list" :class="{ stale: ranked.loading.value }">
      <Choice v-for="r in all ? good : good.slice(0, FIRST)" :key="r.raw" :slot="slot" :item="r.item!" :raw="r.raw" :change="r.at" :price="r.price?.div" :lacks="r.lacks"><span :class="{ up: r.at!.strength > .5, down: r.at!.strength < -.5 }">{{ verdict(r) }}</span><template v-if="note(r)">, {{ note(r) }}</template><span v-if="butText(r)" class="block warn">{{ butText(r) }}</span><span v-if="r.unknown.length" class="block warn">Non ho capito: {{ r.unknown.join('; ') }}</span></Choice>
    </ul>
    <button v-if="good.length > FIRST" class="quiet small more" :aria-expanded="all" @click="all = !all">{{ all ? 'Mostra solo i primi' : `Mostra gli altri ${good.length - FIRST}` }}</button>
    <p v-if="out.length" class="muted small">{{ out.length === 1 ? 'Non va in questo slot' : 'Non vanno in questo slot' }}: {{ out.slice(0, 5).map(r => itemName(r)).join(', ') }}{{ out.length > 5 ? ` e altri ${out.length - 5}` : '' }}.</p>
  </section>
</template>

<style scoped>
.found { border-top: 1px solid var(--line); padding-top: .9rem; } .more { justify-self: start; } .stale { opacity: .55; transition: opacity .15s; }
</style>
