<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { CraftItem, CraftMod, CraftPlay, CraftWay, Game, Want } from '../../shared/types.ts'
import { api, num, short } from '../lib.ts'
import Art from '../ui/Art.vue'
import { odds } from './words.ts'

/** Crafts a pretend item: omens to switch on, orbs to click, everything that can be used now from the most convenient, and what has been spent. */
const props = defineProps<{ game: Game; base: string; most: number; request: Record<string, unknown>; start: CraftItem; route: string; /** the actions of that strategy: the bench may have never seen it */ steps?: string[]; /** changes when the costs of every next step are known */ known?: string; money: (n: number | null) => string }>()
const emit = defineEmits<{ redo: [item: CraftItem]; start: [item: CraftItem] }>()
interface Shot { play: CraftPlay; spent: Map<string, { qty: number; price: number | null }>; used: number; log: CraftPlay['log'] }
const now = ref<Shot | null>(null), past = ref<Shot[]>([]), error = ref(''), busy = ref(false), refused = ref('')
let ticket = 0
const body = () => ({ ...props.request, route: props.route, steps: props.steps })
async function ask(action?: string) {
  const mine = ++ticket, from = action ? now.value : null
  busy.value = true; refused.value = ''
  try {
    const play = await api<CraftPlay>('/craft/play', { ...body(), item: from?.play.item ?? props.start, action }, { quiet: !action || action !== 'auto' })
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
/** What to do next depends on the goal and on the route: asks again without touching the item. */
async function refresh() {
  if (!now.value) return ask()
  const mine = ++ticket
  busy.value = false
  try { const play = await api<CraftPlay>('/craft/play', { ...body(), item: now.value.play.item }, { quiet: true }); if (mine === ticket && now.value) now.value = { ...now.value, play } } catch (e) { if (mine === ticket) error.value = (e as Error).message }
}
// another base or another item to start from begins again; another goal does not throw away what is on the bench
const place = computed(() => { const { base, ilvl, influences, later } = props.request; return JSON.stringify([base, ilvl, influences, later, props.start]) })
watch(place, restart, { immediate: true })
watch(() => JSON.stringify([props.request.wants, props.request.prices, props.request.basePrice, props.route, props.steps, props.known]), refresh)

const item = computed(() => now.value?.play.item)
const total = computed(() => { let n = 0; for (const s of now.value?.spent.values() ?? []) if (s.price === null) return null; else n += s.qty * s.price; return n })
const cap = computed(() => (item.value?.rarity === 2 ? props.most : item.value?.rarity ?? 0))
const sides = computed(() => (['Prefix', 'Suffix'] as const).map(side => { const mods = (item.value?.mods ?? []).filter(m => m.side === side); return { side, mods, free: Math.max(0, cap.value - mods.length) } }))
const wants = computed(() => (props.request.wants ?? []) as Want[])
const hit = (m: CraftMod) => m.tier > 0 && wants.value.some(w => w.key === m.key && m.tier <= w.tier)
/** what the last action brought */
const last = computed(() => (now.value?.play.used ? now.value.log[0] : null)), fresh = (m: CraftMod) => !!last.value?.added.includes(m.text.join(' / '))
const RARITY = ['Bianco', 'Magico', 'Raro'], EDGE = ['', 'b-MAGIC', 'b-RARE'], label = (n: string) => (n === 'base' ? 'Base nuova' : n)

// ---- what is convenient now, among everything that exists
const ways = computed(() => now.value?.play.ways ?? [])
const advised = computed(() => now.value?.play.advice?.way.id)
const ranked = computed(() => ways.value.filter(w => w.place).sort((a, b) => Number(b.id === advised.value) - Number(a.id === advised.value) || a.place! - b.place!))
const all = ref(false), shown = computed(() => (all.value ? ranked.value : ranked.value.slice(0, 7)))
const sure = computed(() => ranked.value.some(w => w.total !== undefined))
const art = (w: CraftWay) => (w.id === 'base' ? { base: props.base } : { name: w.parts[0]?.name ?? '' })
const each = (w: CraftWay) => w.parts.reduce<number | null>((n, p) => (n === null || p.price === null ? null : n + p.price * p.qty), w.apart ?? 0)

// ---- the orbs, as they are in the stash: the omens switched on change what they do
const OMEN = /^Omen of /
const EXTRA = / (con 20% di qualità .*|with 20% .* quality|(?:su|on) \d.*)$/
const omensOf = (w: CraftWay) => w.parts.map(p => p.name).filter(n => OMEN.test(n))
const bare = (w: CraftWay) => w.label.replace(/ \+ Omen of .*?(?= \+ | con | with |$)/g, '')
/** the sizes of an essence, from the smallest */
const SIZES = ['Whispering', 'Muttering', 'Weeping', 'Wailing', 'Screaming', 'Shrieking', 'Deafening', 'Lesser', '', 'Greater', 'Perfect'], SIZE = new RegExp(`^(${SIZES.filter(Boolean).join('|')}) (?=Essence of )`), sized = (w: CraftWay) => w.family === 'Essenze' && !/, poi /.test(w.label)
/** what is chosen inside a tile: the size of an essence, the type of quality, or which modifiers are marked */
const kind = (w: CraftWay) => (sized(w) ? w.label.match(SIZE)?.[1] : bare(w).match(EXTRA)?.[1]) ?? ''
const tileOf = (w: CraftWay) => (sized(w) ? bare(w).replace(SIZE, '') : bare(w).replace(EXTRA, ''))
const on = ref(new Set<string>()), choice = ref<Record<string, string>>({})
const RIVALS: string[][] = [['Omen of the Sovereign', 'Omen of the Liege', 'Omen of the Blackblooded'], ['Omen of Homogenising Exaltation', 'Omen of Catalysing Exaltation']]
const opposite = (n: string) => (/Sinistral/.test(n) ? n.replace('Sinistral', 'Dextral') : n.replace('Dextral', 'Sinistral'))
function flip(n: string) {
  const s = new Set(on.value)
  if (!s.delete(n)) { for (const x of [opposite(n), ...RIVALS.find(r => r.includes(n)) ?? []]) s.delete(x); s.add(n) }
  on.value = s
}
/** The omens that do something to the item as it is, and those already on. */
const omens = computed(() => { const m = new Map<string, boolean>(); for (const w of ways.value) for (const n of omensOf(w)) m.set(n, m.get(n) || !w.off); return [...m].filter(([n, useful]) => useful || on.value.has(n)).map(([n, useful]) => ({ name: n, useful })) })
const wide = ref(new Set<string>())
const families = computed(() => {
  const tiles = new Map<string, CraftWay[]>()
  for (const w of ways.value) tiles.set(tileOf(w), [...tiles.get(tileOf(w)) ?? [], w])
  const out = new Map<string, { name: string; way: CraftWay; kinds: CraftWay[]; with: string[] }[]>()
  for (const [name, list] of tiles) {
    // like in the game: an orb takes all the omens that concern it, and ignores the others
    const fits = list.filter(w => omensOf(w).every(n => on.value.has(n))), top = Math.max(...fits.map(w => omensOf(w).length).concat(0)), kinds = fits.filter(w => omensOf(w).length === top)
    // the largest size first
    if (sized(list[0])) kinds.sort((a, b) => SIZES.indexOf(kind(b)) - SIZES.indexOf(kind(a)))
    if (!kinds.length) continue
    const way = kinds.find(w => kind(w) === choice.value[name]) ?? kinds.find(w => !w.off) ?? kinds[0], family = /Orb|Catalizz/.test(list[0].family) ? 'Orb' : list[0].family
    out.set(family, [...out.get(family) ?? [], { name, way, kinds, with: omensOf(way) }])
  }
  return [...out].map(([name, tiles]) => {
    // the orbs are always all there, of the rest only what can be used, until somebody asks
    const idle = name === 'Orb' ? 0 : tiles.filter(t => t.way.off).length, whole = idle < 3 || wide.value.has(name)
    return { name, tiles: whole ? tiles : tiles.filter(t => !t.way.off), idle: whole ? 0 : idle }
  })
})
function use(w: CraftWay) { if (w.off) refused.value = `${w.label}: ${w.off}.`; else if (!busy.value) void ask(w.id) }
</script>

<template>
  <div class="bench">
    <p v-if="error" class="notice" role="alert">{{ error }}</p>
    <div v-if="now && item" class="cols">
      <div class="stack side">
        <div class="target" :class="EDGE[item.rarity]">
          <div class="row"><Art :game="game" :base="base" :size="50" /><div><p class="name" :class="`r-${['NORMAL', 'MAGIC', 'RARE'][item.rarity]}`">{{ base }}</p><p class="muted small">{{ RARITY[item.rarity] }}{{ item.influenced ? ', con l\'influenza' : '' }}{{ item.corrupted ? ', corrotto' : '' }}</p></div></div>
          <p v-if="!item.rarity" class="muted small">Una base bianca non ha mod: comincia da un Orb of Transmutation, per farla magica, o da un Orb of Alchemy, per farla subito rara.</p>
          <template v-else><div v-for="s in sides" :key="s.side"><h4>{{ s.side === 'Prefix' ? 'Prefissi' : 'Suffissi' }}</h4>
            <ul class="list"><li v-for="m in s.mods" :key="m.key + m.tier" :class="{ hit: hit(m), fresh: fresh(m) }"><span class="small muted">{{ m.tier && !m.crafted ? `T${m.tier}` : '' }}</span><span class="mod">{{ m.text.join(' / ') }}</span><span v-if="m.fractured || m.crafted || m.special" class="tag">{{ m.fractured ? 'fratturato' : m.crafted ? (game === 'poe2' ? 'Crafted' : 'banco') : game === 'poe2' ? 'dissacrato' : 'svelato' }}</span><span v-if="hit(m)" class="tag up">lo vuoi</span></li><li v-for="i in s.free" :key="i" class="free muted small">libero</li></ul>
          </div></template>
        </div>
        <div v-if="last" class="small last" role="status"><b>{{ last.name }}</b><span v-for="(o, j) in last.offered" :key="`o${j}`" class="muted block">{{ j ? 'poi' : 'scelta fra' }}: {{ o.join('; ') }}</span><span v-for="a in last.added" :key="a" class="up block">+ {{ a }}</span><span v-for="r in last.removed" :key="r" class="down block">− {{ r }}</span><span v-if="!last.added.length && !last.removed.length" class="muted block">Nessun mod è cambiato.</span></div>
        <p v-if="now.play.done" class="notice ok" role="status">Fatto: ha tutti i mod che vuoi.</p>
        <div class="row">
          <button :disabled="!past.length" @click="undo">Annulla</button>
          <button class="quiet" @click="restart">Ricomincia</button>
          <button v-if="now.play.advice" class="quiet" :disabled="busy" @click="ask('auto')">{{ busy ? 'Un momento…' : 'Fallo finire a me' }}</button>
        </div>
        <p class="small"><b>{{ short(now.used) }}</b> {{ now.used === 1 ? 'uso' : 'usi' }}, spesi <b>{{ money(total) }}</b></p>
        <details v-if="now.spent.size" class="small spent"><summary>Cosa hai usato</summary><ul class="list"><li v-for="[n, s] in [...now.spent].sort((a, b) => b[1].qty - a[1].qty)" :key="n"><span>{{ label(n) }}</span><span class="num">{{ num(s.qty) }}×</span></li></ul></details>
        <details v-if="now.log.length > 1" class="small"><summary>Ultimi usi</summary><ul class="list log"><li v-for="(l, i) in now.log" :key="i"><b>{{ l.name }}</b><span v-for="a in l.added" :key="a" class="up block">+ {{ a }}</span><span v-for="r in l.removed" :key="r" class="down block">− {{ r }}</span></li></ul></details>
        <div v-if="item.mods.length" class="row"><button class="quiet" @click="emit('start', item)">Usalo come item di partenza</button><button v-if="item.mods.some(m => m.tier || m.crafted)" class="quiet" :disabled="busy" @click="emit('redo', item)">Come rifarlo al meglio</button></div>
      </div>

      <div class="stack tools">
        <section class="stack tight">
          <h3>Cosa conviene usare adesso</h3>
          <p v-if="!wants.length" class="muted small">Scegli i mod che vuoi in «Crafta» o in «Tutti i mod» e qui metto in ordine tutti i metodi, dal più conveniente. Intanto puoi provare gli orb qui sotto come vuoi.</p>
          <p v-else-if="now.play.done" class="muted small">Niente: l'item è finito.</p>
          <p v-else-if="!ranked.length" class="muted small">Su questo item non si può più usare niente.</p>
          <template v-else>
            <p class="muted small">{{ sure ? 'In ordine di quanto spendi in media per finire l\'item, se usi quello adesso e poi scegli sempre bene.' : 'In ordine di costo per ogni mod che vuoi. Sto ancora calcolando quanto si spende fino in fondo…' }}</p>
            <ol class="list ranked"><li v-for="w in shown" :key="w.id" :class="{ best: w.id === advised }"><button class="line" @click="use(w)">
              <Art :game="game" v-bind="art(w)" :size="34" />
              <span><b>{{ w.label }}</b><span v-if="w.id === advised" class="tag up">consigliato</span><span class="muted small block">{{ w.gain ? `un mod che vuoi: ${odds(w.gain)}` : 'non dà subito un mod che vuoi' }}{{ w.lose ? `, ne perdi uno: ${odds(w.lose)}` : '' }}{{ w.id === 'base' ? '' : `, ${money(each(w))} l'uno` }}</span></span>
              <span class="num small">{{ w.total === undefined ? (sure ? (each(w) === null ? 'manca il prezzo' : 'non ci arriva') : '') : money(w.total) }}</span>
            </button></li></ol>
            <button v-if="ranked.length > 7" class="quiet small" @click="all = !all">{{ all ? 'Mostra solo i primi' : `Mostra tutti i ${ranked.length} metodi possibili adesso` }}</button>
          </template>
        </section>

        <section class="stack tight">
          <h3>Prova quello che vuoi</h3>
          <div v-if="omens.length" class="omens"><h4>Omen da accendere</h4><p class="muted small">Accendili prima dell'orb, come nel gioco. Restano accesi finché non li spegni.</p>
            <div class="chips"><button v-for="o in omens" :key="o.name" class="chip" :class="{ dim: !o.useful }" :aria-pressed="on.has(o.name)" @click="flip(o.name)"><Art :game="game" :name="o.name" :size="24" />{{ o.name.replace(OMEN, '') }}</button></div></div>
          <p v-if="refused" class="notice small" role="status">{{ refused }}</p>
          <div v-for="f in families" :key="f.name"><h4>{{ f.name }}</h4>
            <div class="tiles"><div v-for="t in f.tiles" :key="t.name" class="tile" :class="{ off: t.way.off }">
              <button :title="t.way.off ? `Adesso no: ${t.way.off}` : t.way.note" :aria-disabled="!!t.way.off" @click="use(t.way)"><Art :game="game" v-bind="art(t.way)" :size="34" /><span>{{ t.name }}<span class="muted small block">{{ t.way.off ? t.way.off : t.way.id === 'base' ? 'ricomincia da bianca' : money(each(t.way)) }}</span><span v-if="t.with.length" class="small block with">con {{ t.with.map(n => n.replace(OMEN, '')).join(' e ') }}</span></span></button>
              <select v-if="t.kinds.length > 1" :value="kind(t.way)" :aria-label="`Come usare ${t.name}`" @change="choice = { ...choice, [t.name]: ($event.target as HTMLSelectElement).value }"><option v-for="w in t.kinds" :key="w.id" :value="kind(w)">{{ kind(w) || (sized(w) ? 'normale' : 'da solo') }}</option></select>
            </div></div>
            <button v-if="f.idle" class="quiet small" @click="wide = new Set([...wide, f.name])">{{ f.tiles.length ? 'Mostra anche' : 'Mostra' }} {{ f.idle }} che adesso non si possono usare</button>
          </div>
        </section>
      </div>
    </div>
    <p v-else-if="!error" class="muted" role="status">Preparo il banco…</p>
  </div>
</template>

<style scoped>
.bench { container-type: inline-size; } .cols { display: grid; gap: 1.2rem 1.6rem; } @container (min-width: 760px) { .cols { grid-template-columns: minmax(17rem, 4fr) minmax(0, 8fr); align-items: start; } .side { position: sticky; top: .8rem; } } .stack { min-width: 0; align-content: start; } .tight { gap: .6rem; }
.target { display: grid; gap: .7rem; padding: .8rem; border-radius: 9px; background: var(--sunk); border: 1px solid color-mix(in srgb, var(--edge, #888) 45%, var(--line)); align-content: start; } .b-MAGIC { --edge: #8888ff; }
.target li { display: flex; gap: .6rem; align-items: baseline; padding: .3rem .4rem; border-top: 1px solid var(--line); } .target li > :first-child:not(:only-child) { flex: none; width: 1.6rem; } .mod { color: #a9b4f5; font-size: .9rem; flex: 1; } .hit .mod { color: var(--up); }
.free { border: 1px dashed var(--line-strong) !important; border-radius: 6px; margin-top: .25rem; } .fresh { animation: flash 1.1s ease-out; } @keyframes flash { from { background: color-mix(in srgb, var(--accent) 38%, transparent); } }
.last { padding: .5rem .7rem; border-left: 3px solid var(--line-strong); }
.ranked li { border-top: 1px solid var(--line); } .ranked .best { border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--line)); border-radius: 8px; background: color-mix(in srgb, var(--accent) 8%, transparent); }
.line { width: 100%; display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: .7rem; text-align: left; white-space: normal; background: none; border: 0; border-radius: 6px; padding: .45rem .5rem; } .line:hover { background: var(--raised); } .line .tag { margin-left: .5rem; } .line > .num { max-width: 6.5rem; text-align: right; }
.chips { display: flex; flex-wrap: wrap; gap: .35rem; margin-top: .4rem; } .chip { display: inline-flex; align-items: center; gap: .35rem; padding: .2rem .6rem .2rem .35rem; font-size: .86rem; } .chip[aria-pressed='true'] { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 16%, transparent); } .dim { opacity: .55; }
.tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(12.5rem, 100%), 1fr)); gap: .45rem; margin-top: .35rem; } .tile { display: grid; align-content: start; gap: .25rem; } .tile > button { width: 100%; display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: .6rem; text-align: left; white-space: normal; padding: .4rem .55rem; font-size: .9rem; } .tile.off > button { opacity: .5; } .with { color: var(--accent); } .tile select { font-size: .84rem; padding: .2rem .4rem; }
summary { cursor: pointer; color: var(--muted); } .spent li { display: flex; justify-content: space-between; } .log { max-height: 260px; overflow: auto; } .log li { padding: .35rem 0; border-top: 1px solid var(--line); }
@container (max-width: 759px) { .side { display: contents; } .target { position: sticky; top: 0; z-index: 3; box-shadow: 0 8px 20px rgb(0 0 0 / .45); } .target li { padding: .15rem .4rem; } .tiles { grid-template-columns: repeat(auto-fill, minmax(9.5rem, 1fr)); } .cols { gap: .8rem; } }
</style>
