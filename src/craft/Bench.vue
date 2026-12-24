<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { CraftItem, CraftPlay, CraftWay, Game } from '../../shared/types.ts'
import { api, num, short } from '../lib.ts'
import Art from '../ui/Art.vue'
import { odds } from './words.ts'

/** Crafts a pretend item, one orb at a time or following the strategy, and counts what it costs. */
const props = defineProps<{ game: Game; base: string; request: Record<string, unknown>; start: CraftItem; route: string; /** the actions of that strategy: the bench may have never seen it */ steps?: string[]; money: (n: number | null) => string }>()
const emit = defineEmits<{ redo: [item: CraftItem] }>()
interface Shot { play: CraftPlay; spent: Map<string, { qty: number; price: number | null }>; used: number; log: CraftPlay['log'] }
const now = ref<Shot | null>(null), past = ref<Shot[]>([]), error = ref(''), busy = ref(false), choice = ref<Record<string, string>>({})
let ticket = 0
async function ask(action?: string) {
  const mine = ++ticket, from = action ? now.value : null
  busy.value = true
  try {
    const play = await api<CraftPlay>('/craft/play', { ...props.request, route: props.route, steps: props.steps, item: from?.play.item ?? props.start, action }, { quiet: !action || action !== 'auto' })
    if (mine !== ticket) return
    const spent = new Map(from?.spent ?? [])
    for (const p of play.spent) spent.set(p.name, { qty: (spent.get(p.name)?.qty ?? 0) + p.qty, price: p.price })
    if (from) past.value = [...past.value.slice(-49), from]
    now.value = { play, spent, used: (from?.used ?? 0) + play.used, log: [...play.log].reverse().concat(from?.log ?? []).slice(0, 30) }
    error.value = ''
  } catch (e) { if (mine === ticket) error.value = (e as Error).message } finally { if (mine === ticket) busy.value = false }
}
const restart = () => { past.value = []; now.value = null; return ask() }
const undo = () => { ticket++; busy.value = false; now.value = past.value.at(-1) ?? now.value; past.value = past.value.slice(0, -1); void refresh() }
/** The advice belongs to a route: asks again without touching the item. */
async function refresh() {
  if (!now.value) return ask()
  const mine = ++ticket
  try { const play = await api<CraftPlay>('/craft/play', { ...props.request, route: props.route, steps: props.steps, item: now.value.play.item }, { quiet: true }); if (mine === ticket && now.value) now.value = { ...now.value, play } } catch (e) { if (mine === ticket) error.value = (e as Error).message }
}
watch(() => JSON.stringify([props.request, props.start]), restart, { immediate: true })
watch(() => [props.route, props.steps?.join('|')].join('|'), refresh)

const families = computed(() => { const m = new Map<string, CraftWay[]>(); for (const w of now.value?.play.ways ?? []) m.set(w.family, [...m.get(w.family) ?? [], w]); return [...m].map(([name, ways]) => ({ name, ways })) })
const picked = (f: { name: string; ways: CraftWay[] }) => f.ways.find(w => w.id === choice.value[f.name]) ?? f.ways[0]
const total = computed(() => { let n = 0; for (const s of now.value?.spent.values() ?? []) if (s.price === null) return null; else n += s.qty * s.price; return n })
const mods = computed(() => (['Prefix', 'Suffix'] as const).flatMap(side => (now.value?.play.item.mods ?? []).filter(m => m.side === side)))
const RARITY = ['Bianco', 'Magico', 'Raro'], EDGE = ['', 'b-MAGIC', 'b-RARE'], label = (n: string) => (n === 'base' ? 'Base nuova' : n)
</script>

<template>
  <div class="stack">
    <p v-if="error" class="notice" role="alert">{{ error }}</p>
    <template v-if="now">
      <div class="target" :class="EDGE[now.play.item.rarity]">
        <div class="row"><Art :game="game" :base="base" :size="50" /><div><p class="name">{{ base }}</p><p class="muted small">{{ RARITY[now.play.item.rarity] }}, {{ mods.length === 1 ? '1 mod' : `${mods.length} mod` }}{{ now.play.item.influenced ? ', con l\'influenza' : '' }}{{ now.play.item.corrupted ? ', corrotto' : '' }}</p></div></div>
        <TransitionGroup tag="ul" name="rows" class="list"><li v-for="m in mods" :key="m.key + m.tier"><span class="small muted">{{ m.side === 'Prefix' ? 'P' : 'S' }}{{ m.tier && !m.crafted ? ` T${m.tier}` : '' }}</span><span class="mod">{{ m.text.join(' / ') }}</span><span v-if="m.fractured || m.crafted || m.special" class="tag">{{ m.fractured ? 'fratturato' : m.crafted ? (game === 'poe2' ? 'Crafted' : 'banco') : game === 'poe2' ? 'dissacrato' : 'svelato' }}</span></li></TransitionGroup>
      </div>
      <p v-if="now.play.done" class="notice ok" role="status">Fatto: ha tutti i mod che vuoi.</p>
      <div v-else-if="now.play.advice" class="advice">
        <Art :game="game" v-bind="now.play.advice.way.id === 'base' ? { base } : { name: now.play.advice.way.parts[0].name }" :size="38" />
        <div class="grow"><p class="muted small">Adesso conviene</p><b>{{ now.play.advice.way.label }}</b><p v-if="now.play.advice.way.apart !== undefined" class="small muted">Con un item preparato a parte: circa {{ money(now.play.advice.way.apart) }}.</p><p class="small muted">{{ odds(now.play.advice.chance) === 'sicuro' ? 'Esito sicuro' : `Ti avvicina: ${odds(now.play.advice.chance)}` }}. Da qui servono in media {{ money(now.play.advice.left) }}.</p></div>
        <button class="primary" :disabled="busy" @click="ask(now.play.advice.way.id)">Usa</button>
      </div>
      <p v-else-if="!steps && (request.wants as unknown[]).length" class="muted small">Premi «Trova la strategia migliore» e qui trovi cosa conviene usare a ogni passo.</p>
      <div class="row">
        <button v-if="now.play.advice" :disabled="busy" @click="ask('auto')">{{ busy ? 'Un momento…' : 'Segui la strategia fino in fondo' }}</button>
        <button class="quiet" :disabled="!past.length || busy" @click="undo">Annulla</button>
        <button class="quiet" :disabled="busy" @click="restart">Ricomincia</button>
        <button v-if="mods.some(m => m.tier || m.crafted)" :disabled="busy" @click="emit('redo', now.play.item)">Come rifarlo al meglio</button>
      </div>
      <div class="small"><b>{{ short(now.used) }}</b> {{ now.used === 1 ? 'uso' : 'usi' }}, spesi <b>{{ money(total) }}</b><details v-if="now.spent.size" class="spent"><summary>Dettaglio</summary><ul class="list"><li v-for="[n, s] in [...now.spent].sort((a, b) => b[1].qty - a[1].qty)" :key="n"><span>{{ label(n) }}</span><span class="num">{{ num(s.qty) }}×</span></li></ul></details></div>
      <div class="ways"><h4>Usa altro</h4>
        <div v-for="f in families" :key="f.name" class="way">
          <Art :game="game" v-bind="picked(f).id === 'base' ? { base } : { name: picked(f).parts[0].name }" :size="28" />
          <select v-if="f.ways.length > 1" :value="picked(f).id" :aria-label="f.name" @change="choice = { ...choice, [f.name]: ($event.target as HTMLSelectElement).value }"><option v-for="w in f.ways" :key="w.id" :value="w.id">{{ w.label }}</option></select><span v-else>{{ picked(f).label }}</span>
          <button :disabled="busy" :aria-label="`Usa ${picked(f).label}`" @click="ask(picked(f).id)">Usa</button>
        </div>
      </div>
      <details v-if="now.log.length" class="small"><summary>Ultimi usi</summary><ul class="list log"><li v-for="(l, i) in now.log" :key="i"><b>{{ l.name }}</b><span v-for="(o, j) in l.offered" :key="`o${j}`" class="muted block">{{ j ? 'poi' : 'scelta fra' }}: {{ o.join('; ') }}</span><span v-for="a in l.added" :key="a" class="up block">+ {{ a }}</span><span v-for="r in l.removed" :key="r" class="down block">− {{ r }}</span></li></ul></details>
    </template>
    <p v-else-if="!error" class="muted" role="status">Preparo il banco…</p>
  </div>
</template>

<style scoped>
.target { display: grid; gap: .5rem; padding: .8rem; border-radius: 9px; background: var(--sunk); border: 1px solid color-mix(in srgb, var(--edge, #888) 40%, var(--line)); min-height: 15.5rem; align-content: start; } .b-MAGIC { --edge: #8888ff; }
.target li { display: flex; gap: .6rem; align-items: baseline; padding: .28rem 0; border-top: 1px solid var(--line); } .target li > :first-child { flex: none; width: 2.6rem; } .mod { color: #a9b4f5; font-size: .9rem; flex: 1; }
.advice { display: flex; gap: .7rem; align-items: center; padding: .7rem .8rem; border-radius: 9px; border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--line)); background: color-mix(in srgb, var(--accent) 8%, transparent); } .advice .grow { min-width: 0; }
.ways { display: grid; gap: .4rem; } .way { display: grid; grid-template-columns: 28px minmax(0, 1fr) auto; gap: .6rem; align-items: center; } .way select { min-width: 0; width: 100%; }
summary { cursor: pointer; color: var(--muted); } .spent { display: block; } .spent li { display: flex; justify-content: space-between; } .log { max-height: 260px; overflow: auto; } .log li { padding: .35rem 0; border-top: 1px solid var(--line); }
</style>
