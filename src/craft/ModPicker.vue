<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { CraftPool, CraftSeries, Gain, Game } from '../../shared/types.ts'
import { short } from '../lib.ts'
import Chips from '../ui/Chips.vue'
import type { Slot } from './slots.ts'
import { brief, share } from './words.ts'

/** What to put in a place of the item: the modifiers that help the build first, then the others by how often they come out. */
const props = defineProps<{ game: Game; pool: CraftPool; slot: Slot; /** already asked for */ wants: Map<string, number>; /** what each one gives to the build */ gains: Map<string, { gain: Gain; tier: number }>; warn: string }>()
const emit = defineEmits<{ choose: [s: CraftSeries, tier: number]; keep: []; loose: []; close: [] }>()
const find = ref(''), source = ref(''), all = ref(false), FIRST = 12
watch(() => props.slot.id, () => { find.value = ''; all.value = false })
const FROM: Record<string, string> = { normal: 'Orb', essence: 'Essenze', fossil: 'Fossili', veiled: 'Veiled', elevated: 'Elevati', alloy: 'Alloy', emotion: 'Emozioni', desecrated: 'Abyss', bloodforged: 'Bloodforged' }
const mine = computed(() => props.pool.list.filter(s => s.side === props.slot.side && s.source !== 'genesis')), sources = computed(() => Object.keys(FROM).filter(k => mine.value.some(s => s.source === k)))
const weight = (s: CraftSeries) => s.tiers.reduce((n, t) => n + t.weight, 0), total = computed(() => mine.value.filter(s => s.source === 'normal').reduce((n, s) => n + weight(s), 0))
const own = computed(() => props.slot.mod && props.pool.list.find(s => s.key === props.slot.mod!.key))
/** the same one, but better: any tier above the one it has */
const above = computed(() => (own.value && props.slot.mod!.tier > 1 ? own.value.tiers.slice(0, props.slot.mod!.tier - 1) : []))
const rows = computed(() => {
  const words = find.value.trim().toLowerCase().split(/\s+/)
  return mine.value.filter(s => !props.wants.has(s.key) && s.key !== props.slot.mod?.key && (!source.value || s.source === source.value) && words.every(w => `${s.tiers[0].text.join(' ')} ${s.tags.join(' ')}`.toLowerCase().includes(w)))
    .map(s => ({ s, good: props.gains.get(s.key), w: s.source === 'normal' ? weight(s) : 0 }))
    .sort((a, b) => (b.good?.gain.score ?? 0) - (a.good?.gain.score ?? 0) || b.w - a.w || a.s.tiers[0].text[0].localeCompare(b.s.tiers[0].text[0]))
})
const side = computed(() => (props.slot.side === 'Prefix' ? 'prefisso' : 'suffisso'))
const start = (s: CraftSeries) => props.gains.get(s.key)?.tier ?? Math.min(2, s.tiers.length)
</script>

<template>
  <div class="stack">
    <div class="row spread top"><div><h2>{{ slot.mod ? 'Cosa vuoi al suo posto?' : `Che ${side} vuoi?` }}</h2><p v-if="slot.mod" class="small muted">Oggi: {{ slot.mod.text.join(' / ') }}</p></div><button class="quiet" @click="emit('close')">Chiudi</button></div>
    <div v-if="slot.mod" class="row">
      <button v-if="slot.kind !== 'keep' && own" @click="emit('keep')">Tienilo com'è</button>
      <button v-if="slot.kind !== 'loose'" @click="emit('loose')">Non mi serve, può andare via</button>
      <label v-if="above.length" class="up"><span class="sr">Lo stesso, più alto</span><select value="" @change="emit('choose', own!, Number(($event.target as HTMLSelectElement).value))"><option value="" disabled>Lo stesso, ma più alto…</option><option v-for="(t, i) in above" :key="i" :value="i + 1">T{{ i + 1 }}{{ i ? ' o meglio' : '' }}: {{ t.text.join(' / ') }}</option></select></label>
    </div>
    <p v-if="warn" class="notice" role="alert">{{ warn }}</p>
    <div class="row"><input v-model="find" type="search" class="grow" placeholder="Cerca, es. resistance o speed" aria-label="Cerca un mod" /><label v-if="sources.length > 1"><span class="sr">Da dove viene</span><select v-model="source" aria-label="Da dove viene il mod"><option value="">Tutte le fonti</option><option v-for="x in sources" :key="x" :value="x">{{ FROM[x] }}</option></select></label></div>
    <ul class="list">
      <li v-for="x in all || find ? rows : rows.slice(0, FIRST)" :key="x.s.key"><button class="mod-row" @click="emit('choose', x.s, start(x.s))">
        <span class="what"><span class="mod">{{ x.s.tiers[Math.min(start(x.s), x.s.tiers.length) - 1].text.join(' / ') }}</span><span class="small muted block">{{ x.s.tiers.length > 1 ? `da T1 a T${x.s.tiers.length}, di solito chiedi T${start(x.s)} o meglio` : 'un solo tier' }}{{ x.s.source === 'normal' ? '' : `, ${FROM[x.s.source]}` }}{{ x.s.bench ? ', c\'è anche al banco' : '' }}</span></span>
        <Chips v-if="x.good" class="good" :c="{ ...x.good.gain, life: 0, es: 0 }" />
        <span v-if="x.w" class="num small chance"><b>{{ share(x.w / total) }}</b><span class="muted block">dei {{ side === 'prefisso' ? 'prefissi' : 'suffissi' }}</span></span><span v-else class="num small muted chance">{{ FROM[x.s.source] }}</span>
      </button></li>
    </ul>
    <p v-if="!rows.length" class="muted">Nessun {{ side }} con queste parole.</p>
    <div v-if="!all && !find && rows.length > FIRST" class="row"><button class="quiet" @click="all = true">Mostra tutti i {{ short(rows.length) }}</button></div>
    <p class="small muted">{{ gains.size ? 'In cima quelli che aiutano di più la tua build. ' : '' }}La percentuale è quanto spesso esce, a qualunque tier. Pesi e tier in dettaglio sono in «Tutti i mod».</p>
  </div>
</template>

<style scoped>
.top { flex-wrap: nowrap; align-items: flex-start; } .mod { color: #a9b4f5; font-size: .93rem; } .up { flex: 1 1 13rem; } .up select { width: 100%; }
.mod-row { display: flex; gap: .4rem .8rem; align-items: center; width: 100%; padding: .5rem .6rem; border: 0; border-top: 1px solid var(--line); border-radius: 0; background: none; text-align: left; white-space: normal; } .mod-row:hover { background: var(--raised); } .mod-row:active { transform: none !important; }
.what { flex: 1; min-width: 0; } .chance { flex: none; width: 5.2rem; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
@media (max-width: 560px) { .mod-row { flex-wrap: wrap; } .what { flex-basis: calc(100% - 6rem); } .good { order: 1; flex-basis: 100%; justify-content: flex-start; } }
</style>
