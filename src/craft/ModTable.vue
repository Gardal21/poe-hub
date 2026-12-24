<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { CraftPart, CraftPool, CraftSeries, Game } from '../../shared/types.ts'
import { num, short } from '../lib.ts'
import Art from '../ui/Art.vue'
import { share } from './words.ts'

/** Every modifier of a base with its weight and its odds, tier by tier. */
const props = defineProps<{ game: Game; pool: CraftPool; wants: Map<string, number>; money: (n: number | null) => string }>()
const emit = defineEmits<{ toggle: [s: CraftSeries]; tier: [key: string, tier: number] }>()
const find = ref(''), tag = ref(''), source = ref('normal'), min = ref(0), open = ref(new Set<string>())

const SOURCES: [string, string][] = [['normal', 'Orb'], ['essence', 'Essenze'], ['fossil', 'Fossili'], ['veiled', 'Veiled'], ['elevated', 'Elevati'], ['alloy', 'Alloy'], ['emotion', 'Emozioni'], ['desecrated', 'Abyss'], ['bloodforged', 'Bloodforged'], ['bench', 'Banco'], ['genesis', 'Genesis Tree']]
const ABOUT: Record<string, string> = {
  essence: 'Il mod che ogni essenza garantisce su questa base.', fossil: 'Escono solo usando il loro fossile.', bench: 'Si aggiungono al banco: niente caso, ma i valori sono più bassi.',
  veiled: 'Li danno i Veiled Orb: quando sveli il mod scegli fra tre, estratti con questi pesi. Un item può averne uno solo.', elevated: 'Si ottengono con Orb of Dominance dal mod normale della stessa influenza.', alloy: 'Il mod che ogni Alloy garantisce su questa base, al posto di uno a caso.',
  emotion: 'Il mod che ogni Liquid Emotion garantisce su questo jewel, al posto di uno a caso. È Crafted, e un item ne può avere uno solo.',
  bloodforged: 'Li dà il Bloodvial: segna un suffisso, e al Reforging Bench diventa uno a caso dei suoi, fratturato. Un item ne può avere uno solo, e non insieme ai Forgemark. I pesi non sono pubblici: contano tutti uguali.',
  desecrated: 'Si ottengono con le ossa dell\'Abyss: al Well of Souls scegli fra tre, e almeno uno è di questi. I loro pesi non sono pubblici, quindi la stima li conta tutti uguali. Un item può averne uno solo, a meno di corromperlo con Omen of Putrefaction.', genesis: 'Li dà solo il Genesis Tree di Breach, nessuna orb. La strategia non li considera.',
}
const has = (id: string) => id === 'normal' || (id === 'bench' ? props.pool.bench.length > 0 : id === 'essence' ? props.pool.essences.length > 0 : props.pool.list.some(s => s.source === id))
const sources = computed(() => SOURCES.filter(([id]) => has(id)))
watch(() => props.pool, () => { if (!has(source.value)) source.value = 'normal'; if (!leveled.value) min.value = 0 })
const FAMILIES = ['fire', 'cold', 'lightning', 'chaos', 'physical', 'elemental', 'damage', 'life', 'mana', 'defences', 'defence', 'resource', 'resistance', 'attack', 'caster', 'critical', 'speed', 'attribute', 'minion', 'ailment', 'gem']
const tags = computed(() => FAMILIES.filter(t => props.pool.list.some(s => s.source === source.value && s.tags.includes(t))))
watch(tags, t => { if (!t.includes(tag.value)) tag.value = '' })

/** Lists drawn at random, each from its own pool. */
const weights = computed(() => ['normal', 'veiled', 'desecrated'].includes(source.value))
const LORDS: Record<string, string> = { ulaman: 'Ulaman', amanamu: 'Amanamu', kurgal: 'Kurgal' }
/** An orb with a minimum level skips lower tiers; a type with none left still comes out with its best one. */
const live = (s: CraftSeries) => { const ok = s.source === 'normal' ? s.tiers.filter(t => t.level >= min.value) : s.tiers; return new Set(ok.length ? ok : s.tiers.slice(0, 1)) }
const weight = (s: CraftSeries) => [...live(s)].reduce((n, t) => n + t.weight, 0)
const total = computed(() => {
  const by = { Prefix: 0, Suffix: 0 }
  for (const s of props.pool.list) if (s.source === (weights.value ? source.value : 'normal')) by[s.side] += weight(s)
  return { ...by, all: by.Prefix + by.Suffix }
})
const words = (text: string) => text.toLowerCase().includes(find.value.trim().toLowerCase())
const sides = computed(() => (['Prefix', 'Suffix'] as const).map(side => ({
  side, title: side === 'Prefix' ? 'Prefissi' : 'Suffissi',
  rows: props.pool.list.filter(s => s.side === side && s.source === source.value && (!tag.value || s.tags.includes(tag.value)) && (words(s.tiers[0].text.join(' ')) || s.tiers.some(t => words(t.affix)))).map(s => ({ s, w: weight(s), live: live(s) })).sort((a, b) => b.w - a.w || a.s.tiers[0].text[0].localeCompare(b.s.tiers[0].text[0])),
  bench: props.pool.bench.filter(b => b.side === side && words(b.text)), essences: props.pool.essences.filter(e => e.side === side && (words(e.text) || words(e.name))),
})))
/** The modifiers of jewels have all level 1: better orbs change nothing there. */
const leveled = computed(() => props.pool.list.some(s => s.source === 'normal' && s.tiers.some(t => t.level > 1)))
const wantable = computed(() => source.value !== 'genesis')
const toggle = (key: string) => { const o = new Set(open.value); if (!o.delete(key)) o.add(key); open.value = o }
const weighed = computed(() => weights.value && props.pool.weights.kind !== 'equal' && total.value.all > 0)
const price = (cost: CraftPart[] | null) => (cost ? cost.map(c => `${c.qty} ${c.name}`).join(' + ') : 'costo non trovato')
const LEVELS: [number, string][] = [[0, 'Orb normale'], [35, 'Greater (liv. 35+)'], [44, 'Greater, da magico (liv. 44+)'], [50, 'Perfect (liv. 50+)'], [70, 'Perfect, da magico (liv. 70+)']]
</script>

<template>
  <div class="stack">
    <div class="segmented scroll" role="group" aria-label="Da dove viene il mod"><button v-for="[id, title] in sources" :key="id" :aria-pressed="source === id" @click="source = id">{{ title }}</button></div>
    <div class="row filters">
      <input v-model="find" type="search" placeholder="Cerca un mod, es. maximum Life" aria-label="Cerca un mod" class="grow" />
      <label v-if="tags.length">Tipo <select v-model="tag"><option value="">Tutti</option><option v-for="t in tags" :key="t">{{ t }}</option></select></label>
      <label v-if="game === 'poe2' && source === 'normal' && leveled">Percentuali con <select v-model.number="min"><option v-for="[v, t] in LEVELS" :key="v" :value="v">{{ t }}</option></select></label>
    </div>
    <p v-if="ABOUT[source]" class="muted small">{{ ABOUT[source] }}</p>
    <p v-if="source === 'normal'" class="small" :class="pool.weights.kind === 'equal' ? 'notice' : 'muted'">
      <template v-if="pool.weights.kind === 'game'">I pesi sono quelli dei dati di gioco.</template>
      <template v-else-if="pool.weights.kind === 'estimate'">In PoE 2 i pesi veri non sono pubblici: questi sono le stime di <a :href="pool.weights.url" target="_blank" rel="noreferrer">poe2db</a> (CC BY-NC-SA 3.0). Con "?" manca anche la stima, e c'è un peso tipico.<template v-if="pool.weights.tuned"> Su questa base ho aggiunto i ritocchi della patch {{ pool.weights.tuned }}, che poe2db non ha ancora.</template></template>
      <template v-else-if="pool.weights.url">In PoE 2 i pesi veri non sono pubblici, e per questa base nemmeno <a :href="pool.weights.url" target="_blank" rel="noreferrer">poe2db</a> ha ancora stime. Ogni tier conta uguale: percentuali e costi sono solo indicativi.</template>
      <template v-else>I pesi stimati di poe2db non sono arrivati, quindi ogni tier conta uguale: le percentuali sono solo indicative. Riprova tra qualche minuto.</template>
    </p>
    <div class="sides">
      <section v-for="x in sides" :key="x.side">
        <h3>{{ x.title }}<span v-if="weighed" class="muted small sub">{{ share(total[x.side] / total.all) }} delle volte</span></h3>
        <template v-if="source === 'bench'">
          <ul class="list plain"><li v-for="(b, i) in x.bench" :key="i"><span class="mod">{{ b.text }}</span><span class="muted small">{{ price(b.cost) }}</span></li></ul>
          <p v-if="!x.bench.length" class="muted small">Nessun mod trovato.</p>
        </template>
        <template v-else>
          <div v-if="x.rows.length && weights" class="head muted small"><span>Mod</span><span>Peso</span><span>Chance</span></div>
          <ul v-if="x.rows.length" class="list rows">
            <li v-for="{ s, w, live: on } in x.rows" :key="s.key" :class="{ chosen: wants.has(s.key) }">
              <div class="line">
                <button class="mod-name" :aria-expanded="open.has(s.key)" @click="toggle(s.key)"><i class="arrow" aria-hidden="true">▸</i><span><span class="mod">{{ s.tiers[0].text.join(' / ') }}</span><span class="tags"><template v-if="s.by">{{ s.by.map(b => LORDS[b] ?? b).join(', ') }} · </template>{{ s.tiers.length }} tier<template v-for="t in s.tags.filter(t => FAMILIES.includes(t))" :key="t"> · {{ t }}</template></span></span></button>
                <template v-if="weights"><span class="num small muted">{{ short(w) }}{{ s.tiers.some(t => t.guess) ? '?' : '' }}</span><span class="num chance"><b>{{ share(w / total[s.side]) }}</b><span class="meter"><i :style="{ width: `${Math.min(100, w / total[s.side] * 400)}%` }" /></span></span></template>
                <button v-if="wantable" class="pick" :aria-pressed="wants.has(s.key)" :aria-label="`${wants.has(s.key) ? 'Togli' : 'Voglio'} ${s.tiers[0].text[0]}`" @click="emit('toggle', s)">{{ wants.has(s.key) ? '✓' : '+' }}</button>
              </div>
              <div v-if="open.has(s.key)" class="scroll"><table>
                <thead><tr><th>Tier</th><th>Mod</th><th>Livello</th><th v-if="weights">Peso</th><th v-if="weights">{{ x.title }}</th><th v-if="weights" class="all">Tutti i mod</th></tr></thead>
                <tbody>
                  <tr v-for="t in s.above" :key="`a${t.level}${t.affix}`" class="off"><td>–</td><td><span class="mod">{{ t.text.join(' / ') }}</span><span class="small muted block">{{ t.affix }}</span></td><td class="num">{{ t.level }}</td><td v-if="weights" colspan="3" class="small">serve un item di livello {{ t.level }}</td></tr>
                  <tr v-for="(t, i) in s.tiers" :key="i" :class="{ off: !on.has(t), in: i < (wants.get(s.key) ?? 0) }">
                    <td><button v-if="wantable" class="quiet tier" :title="`Voglio T${i + 1} o meglio`" @click="wants.has(s.key) || emit('toggle', s); emit('tier', s.key, i + 1)">T{{ i + 1 }}</button><template v-else>T{{ i + 1 }}</template></td>
                    <td><span class="mod">{{ t.text.join(' / ') }}</span><span class="small muted block">{{ t.affix }}</span></td><td class="num">{{ t.level }}</td>
                    <template v-if="weights"><td class="num">{{ on.has(t) ? num(t.weight) : 0 }}{{ t.guess ? '?' : '' }}</td><td class="num">{{ on.has(t) ? share(t.weight / total[s.side]) : '–' }}</td><td class="num all">{{ on.has(t) ? share(t.weight / total.all) : '–' }}</td></template>
                  </tr>
                </tbody>
              </table></div>
            </li>
          </ul>
          <ul v-if="source === 'essence' && x.essences.length" class="list plain"><li v-for="e in x.essences" :key="e.name"><span class="ess"><Art :game="game" :name="e.name" :size="28" /><span>{{ e.name }}<span class="mod block">{{ e.text }}</span></span></span><span class="muted small">{{ money(e.price) }}</span></li></ul>
          <p v-if="!x.rows.length && !(source === 'essence' && x.essences.length)" class="muted small">Nessun mod trovato.</p>
        </template>
      </section>
    </div>
  </div>
</template>

<style scoped>
.filters { align-items: end; } .sides { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1.4rem; align-items: start; } .sides > section { min-width: 0; container-type: inline-size; } .sub { margin-left: .5rem; font-weight: 400; }
.rows, .plain { max-height: 640px; overflow: auto; overscroll-behavior: contain; } .rows li { border-top: 1px solid var(--line); border-left: 3px solid transparent; } .rows .chosen { background: color-mix(in srgb, var(--accent) 12%, transparent); border-left-color: var(--accent); }
.line, .head { display: grid; grid-template-columns: minmax(0, 1fr) 3.4rem 4rem 2.4rem; gap: .5rem; align-items: center; } .head { padding: .3rem .4rem .3rem 1.4rem; } .head span + span { text-align: right; }
.line { padding: .15rem .3rem .15rem 0; } .rows .line:not(:has(.chance)) { grid-template-columns: minmax(0, 1fr) 2.4rem; }
.mod { color: #a9b4f5; font-size: .9rem; } .mod-name { display: flex; gap: .4rem; align-items: baseline; min-width: 0; padding: .35rem .3rem; border: 0; background: none; text-align: left; white-space: normal; } .mod-name:hover { background: var(--raised); }
.tags { display: block; font-size: .76rem; color: var(--muted); overflow-wrap: anywhere; } .arrow { font-style: normal; color: var(--muted); transition: transform .15s; } [aria-expanded='true'] .arrow { transform: rotate(90deg); }
.line .num { text-align: right; } .chance .meter { height: 3px; margin-top: .2rem; } .pick { padding: 0; width: 2.2rem; height: 2.2rem; font-size: 1.05rem; } .pick[aria-pressed='true'] { background: var(--accent); color: var(--bg); border-color: var(--accent); }
table { width: 100%; font-size: .86rem; margin: 0 0 .6rem; } th, td { padding: .3rem .45rem; text-align: left; vertical-align: top; } th { font-weight: 500; color: var(--muted); white-space: nowrap; } td.num { text-align: right; } .off { opacity: .45; } .in td:first-child { box-shadow: inset 3px 0 var(--accent); } .tier { padding: .1rem .4rem; } td:nth-child(2) { min-width: 8rem; }
@container (max-width: 440px) { .all { display: none; } th, td { padding: .3rem .3rem; } }
.plain li { display: flex; justify-content: space-between; gap: .8rem; align-items: center; padding: .4rem .2rem; border-top: 1px solid var(--line); } .plain li > :last-child { text-align: right; flex: none; max-width: 45%; } .ess { display: flex; gap: .5rem; align-items: center; font-size: .9rem; }
@media (max-width: 700px) { .sides { grid-template-columns: minmax(0, 1fr); } .rows, .plain { max-height: 420px; } }
</style>
