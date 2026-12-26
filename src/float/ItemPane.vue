<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Compared, Game, LineValue } from '../../shared/types.ts'
import type { BuildStore } from '../build/store.ts'
import { butText, priceText, verdict } from '../found.ts'
import { api, num, pct, tone } from '../lib.ts'
import Art from '../ui/Art.vue'
import Chips from '../ui/Chips.vue'
import { craftRequest, handed } from '../ui/request.ts'
import { itemName, keptText, lineReason, slotInText } from '../why.ts'
import type { Look, Seen } from './look.ts'
import { toHub } from './pane.ts'

/** The items just copied: whether to keep them, in the time of a glance. */
const props = defineProps<{ game: Game; b: BuildStore; look: Look; unit: string; /** a click is enough to read what was copied */ easy: boolean }>()
const { list, at, many, busy, error } = props.look
const it = computed<Seen | undefined>(() => list.value[at.value])
const feel = (s: Seen) => (!s.at ? '' : s.at.strength > .5 ? 'up' : s.at.strength < -.5 ? 'down' : '')
const lines = ref<LineValue[] | null>(null), open = ref(false), said = ref(''), failed = ref('')
watch(it, () => { lines.value = null; said.value = failed.value = ''; if (open.value) void explain() })
async function explain() {
  const s = it.value, id = props.b.entry.value?.id
  if (!s?.at || !id || lines.value) return
  try {
    const { list: l } = await api<{ list: Compared[] }>('/build/run', { id, cmd: 'compare', params: { slot: s.at.slot, explain: true, items: [{ raw: s.raw, slot: s.at.slot }] } })
    if (it.value === s) lines.value = l[0].slots?.[0]?.gives ?? []
  } catch (e) { if (it.value === s) failed.value = (e as Error).message }
}
async function save() {
  const s = it.value!
  try { await api('/upgrades', { buildId: props.b.entry.value!.id, slot: s.at!.slot, name: s.name, raw: s.raw, price: s.price?.div ?? '' }); said.value = 'È tra gli item da valutare.' } catch (e) { failed.value = (e as Error).message }
}
const craftable = computed(() => !!it.value?.at && /^(magic|rare)$/i.test(it.value.rarity) && !/Flask|Charm/.test(it.value.at.slot))
function improve() { craftRequest.value = { game: props.game, text: it.value!.raw, improve: true }; toHub(`${props.game}/crafting`) }
function whole() { handed.value = { game: props.game, kind: 'item', text: it.value!.raw }; toHub(`${props.game}/item`) }
</script>

<template>
  <div class="stack tight">
    <p v-if="error" class="notice small" role="alert">{{ error }}</p>
    <p v-if="!it && !error" class="small muted">{{ busy ? 'Leggo l\'item…' : easy ? 'Copia un item in gioco, poi clicca qui.' : 'Copia un item in gioco, poi clicca qui e premi Ctrl+V.' }}</p>
    <template v-if="it">
      <div class="head"><Art :game="game" :name="it.name" :base="it.base" :rarity="it.rarity" :size="38" />
        <div><p class="name" :class="`r-${it.rarity}`">{{ itemName(it) }}</p><p v-if="it.at || it.why" class="say" :class="feel(it)">{{ verdict(it) }}</p><p v-if="it.row" class="small">Vale {{ num(it.row.price) }} {{ unit }} ({{ num(it.row.priceDiv) }} div)<span v-if="Math.abs(it.row.ch1Div ?? 0) >= .005" :class="tone(it.row.ch1Div)">, {{ pct(it.row.ch1Div) }} in un giorno</span></p></div>
      </div>
      <template v-if="it.at">
        <Chips :c="it.at" class="chips" />
        <p v-if="butText(it)" class="small warn">{{ butText(it) }}.</p>
        <p class="small muted">Al posto di {{ it.at.replaces ?? 'niente' }}, {{ slotInText(it.at.slot, it.item) }}{{ it.price ? `. Costa ${priceText(it.price)}` : '' }}. {{ keptText(it.at.kept) }}</p>
        <span v-if="it.reach !== null" class="meter" :title="`${Math.max(0, Math.round(it.reach * 100))}% del salto del BiS`"><i :style="{ width: `${Math.min(100, Math.max(0, it.reach * 100))}%` }" /></span>
        <details class="small" :open="open" @toggle="open = ($event.target as HTMLDetailsElement).open; open && explain()"><summary>Cosa porta ogni riga</summary>
          <p v-if="!lines" class="muted">{{ failed ? '' : 'Un attimo…' }}</p>
          <ul v-else class="list"><li v-for="(l, i) in lines" :key="i">{{ l.text }} <span :class="{ need: 'warn', up: 'up', down: 'down', unknown: 'muted', '': 'muted' }[lineReason(l).tone]">{{ lineReason(l).text }}</span></li></ul>
        </details>
        <div class="row"><button class="small" @click="save">Da valutare</button><button v-if="craftable" class="small" @click="improve">Migliorarlo</button><button class="quiet small" @click="whole">Apri nell'hub</button></div>
      </template>
      <p v-if="failed" class="notice small" role="alert">{{ failed }}</p>
      <p v-if="said" class="up small" role="status">{{ said }}</p>
      <template v-if="list.length > 1">
        <p class="small muted">{{ many ? `${many} item, dal migliore${many > list.length ? `: i primi ${list.length}` : ''}` : 'Visti prima' }}</p>
        <ul class="list rows"><li v-for="(s, i) in list" :key="s.raw" v-show="i !== at"><button class="pick" @click="at = i"><span class="name" :class="`r-${s.rarity}`">{{ itemName(s) }}</span><span class="small" :class="feel(s) || 'muted'">{{ s.at || s.why ? verdict(s) : s.row ? `${num(s.row.price)} ${unit}` : '' }}</span></button></li></ul>
      </template>
    </template>
  </div>
</template>

<style scoped>
.head { display: flex; gap: .6rem; align-items: center; } .head > div { min-width: 0; } .say { font-weight: 600; } .say::first-letter { text-transform: uppercase; }
.chips { justify-content: flex-start; }
li { padding: .2rem 0; border-top: 1px solid var(--line); } details li span { display: block; }
.pick { display: grid; width: 100%; padding: .15rem .3rem; text-align: left; white-space: normal; background: none; border: 0; } .pick:hover { background: var(--raised); }
</style>
