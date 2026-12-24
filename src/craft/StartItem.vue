<script setup lang="ts">
import { computed, ref } from 'vue'
import type { CraftItem, CraftMod, CraftPool, CraftSeries, Game, GearItem } from '../../shared/types.ts'
import { itemName, slotName } from '../why.ts'
import Art from '../ui/Art.vue'
import { brief } from './words.ts'

/** The item the craft starts from: one of those already owned, one pasted from the game, or written here modifier by modifier. */
const props = defineProps<{ game: Game; base: string; pool: CraftPool | null; item: CraftItem; wants: Map<string, number>; gear: GearItem[] | null; picked: string; error: string }>()
const emit = defineEmits<{ change: [item: CraftItem]; pick: [key: string]; paste: [text: string]; want: [key: string, tier: number] }>()
const text = ref(''), keyOf = (g: GearItem, i: number) => `${i}|${g.slot}`
const groups = computed(() => [...Map.groupBy((props.gear ?? []).map((g, i) => ({ g, key: keyOf(g, i) })), x => (x.g.kept ? 'Da valutare' : 'Addosso'))])
const most = computed(() => props.pool?.most ?? 3), cap = computed(() => (props.item.rarity === 2 ? most.value : props.item.rarity)), room = (side: string) => props.item.mods.filter(m => m.side === side).length < cap.value
const set = (mods: CraftMod[], rarity = props.item.rarity) => emit('change', { ...props.item, rarity, mods })
const series = (m: CraftMod) => props.pool?.list.find(s => s.key === m.key)
function tier(at: number, n: number) { const s = series(props.item.mods[at])!, t = s.tiers[n - 1]; set(props.item.mods.map((m, i) => (i === at ? { ...m, tier: n, level: t.level, affix: t.affix, text: t.text } : m))) }
const drop = (at: number) => set(props.item.mods.filter((_, i) => i !== at))
/** Fractured: one modifier at most in PoE 1, any number in PoE 2 thanks to Forgemarks. */
const lock = (at: number) => set(props.item.mods.map((m, i) => { const { fractured, ...rest } = m; return i === at ? (fractured ? rest : { ...rest, fractured: true }) : props.game === 'poe2' ? m : rest }))
function rarity(r: 0 | 1 | 2) {
  const cap = r === 2 ? most.value : r, count = { Prefix: 0, Suffix: 0 }
  set(props.item.mods.filter(m => ++count[m.side] <= cap), r)
}
const free = computed(() => (['Prefix', 'Suffix'] as const).filter(room).map(side => ({
  side, title: side === 'Prefix' ? 'Prefissi' : 'Suffissi',
  list: (props.pool?.list ?? []).filter(s => s.side === side && s.source !== 'genesis' && !props.item.mods.some(m => m.group === s.group && m.side === side)).map(s => ({ s, name: brief(s.tiers[0].text) })).sort((a, b) => Number(b.s.source === 'normal') - Number(a.s.source === 'normal') || a.name.localeCompare(b.name)),
})))
function add(v: string) {
  const s = props.pool?.list.find(x => x.key === v), side = v === 'other-Prefix' ? 'Prefix' : v === 'other-Suffix' ? 'Suffix' : s?.side
  if (!side) return
  const made = (s: CraftSeries): CraftMod => ({ key: s.key, side: s.side, group: s.group, tier: 1, level: s.tiers[0].level, affix: s.tiers[0].affix, text: s.tiers[0].text, ...(s.source === 'veiled' || s.source === 'desecrated' ? { special: true } : {}), ...(s.source === 'bloodforged' ? { fractured: true } : {}), ...(s.source === 'emotion' ? { crafted: true } : {}) })
  let n = 0
  while (props.item.mods.some(m => m.key === `altro-m${n}`)) n++
  set([...props.item.mods, s ? made(s) : { key: `altro-m${n}`, side, group: `altro-m${n}`, tier: 0, level: 1, affix: '', text: [side === 'Prefix' ? 'un prefisso qualunque' : 'un suffisso qualunque'] }])
}
const kept = (m: CraftMod) => props.wants.has(m.key) && m.tier > 0 && m.tier <= props.wants.get(m.key)!
</script>

<template>
  <div class="stack tight">
    <label>Scegli un item che hai già
      <select :value="picked" @change="emit('pick', ($event.target as HTMLSelectElement).value)">
        <option value="">{{ gear ? (gear.length ? 'Nessuno, lo scrivo io' : 'Nella build non ci sono item da craftare') : 'Leggo gli item della build…' }}</option>
        <optgroup v-for="[name, list] in groups" :key="name" :label="name"><option v-for="x in list" :key="x.key" :value="x.key" :disabled="x.g.corrupted">{{ slotName(x.g.slot, x.g.item) }}: {{ itemName(x.g.item) }}{{ itemName(x.g.item) === x.g.item.base ? '' : `, ${x.g.item.base}` }}{{ x.g.corrupted ? ' (corrotto)' : '' }}</option></optgroup>
      </select>
    </label>
    <details class="small"><summary>Oppure incollalo dal gioco</summary><div class="stack tight"><textarea v-model="text" rows="3" placeholder="Item Class: …" aria-label="Testo dell'item" /><div class="row"><button :disabled="!text.trim()" @click="emit('paste', text)">Leggi l'item</button><span class="muted">Copialo con Ctrl+Alt+C.</span></div></div></details>
    <p v-if="error" class="notice" role="alert">{{ error }}</p>
    <div class="have" :class="['', 'b-MAGIC', 'b-RARE'][item.rarity]">
      <div class="row"><Art :game="game" :base="base" :size="38" /><b class="grow">{{ base }}</b><label class="small">Rarità <select :value="item.rarity" @change="rarity(Number(($event.target as HTMLSelectElement).value) as 0 | 1 | 2)"><option :value="0">Bianco</option><option :value="1">Magico</option><option :value="2">Raro</option></select></label></div>
      <ul v-if="item.mods.length" class="list">
        <li v-for="(m, i) in item.mods" :key="m.key">
          <p><span class="mod">{{ m.text.join(' / ') }}</span><span class="muted small block">{{ m.side === 'Prefix' ? 'Prefisso' : 'Suffisso' }}{{ m.crafted ? (game === 'poe2' ? ', Crafted' : ', dal banco') : '' }}{{ m.special ? (game === 'poe2' ? ', dissacrato' : ', svelato') : '' }}{{ m.fractured ? ', fratturato' : '' }}{{ m.tier || m.crafted ? '' : ', conta come mod che non serve' }}</span></p>
          <div class="acts">
            <select v-if="series(m) && m.tier" :value="m.tier" :aria-label="`Tier di ${m.text[0]}`" @change="tier(i, Number(($event.target as HTMLSelectElement).value))"><option v-for="(_, n) in series(m)!.tiers" :key="n" :value="n + 1">T{{ n + 1 }}</option></select>
            <button v-if="series(m) && m.tier" :aria-pressed="kept(m)" :title="kept(m) ? 'Fa parte dell\'item che vuoi' : 'Aggiungilo a quelli che vuoi'" @click="emit('want', m.key, m.tier)">{{ kept(m) ? 'Tenuto' : 'Tieni' }}</button>
            <button class="quiet" :aria-pressed="!!m.fractured" :aria-label="`${m.fractured ? 'Non è' : 'È'} fratturato: ${m.text[0]}`" @click="lock(i)">Fratt.</button>
            <button class="quiet" :aria-label="`Togli ${m.text[0]}`" @click="drop(i)">✕</button>
          </div>
        </li>
      </ul>
      <select v-if="free.length" class="add" value="" aria-label="Aggiungi un mod che ha già" @change="add(($event.target as HTMLSelectElement).value); ($event.target as HTMLSelectElement).value = ''">
        <option value="">+ Aggiungi un mod che ha già</option>
        <optgroup v-for="x in free" :key="x.side" :label="x.title"><option :value="`other-${x.side}`">{{ x.side === 'Prefix' ? 'Un prefisso qualunque' : 'Un suffisso qualunque' }}</option><option v-for="{ s, name } in x.list" :key="s.key" :value="s.key">{{ name }}</option></optgroup>
      </select>
    </div>
    <p v-if="picked && item.mods.length" class="muted small">Path of Building non dice i mod, li ricavo dai valori: se uno è sbagliato, correggilo qui.</p>
    <p v-if="item.mods.length && !item.mods.some(kept)" class="muted small">Con «Tieni» un mod entra tra quelli che vuoi. Quelli che mancano aggiungili dalla tabella.</p>
  </div>
</template>

<style scoped>
.tight { gap: .6rem; } textarea { width: 100%; } summary { cursor: pointer; color: var(--muted); }
.have { display: grid; gap: .5rem; padding: .7rem; border-radius: 9px; background: var(--sunk); border: 1px solid color-mix(in srgb, var(--edge, #888) 40%, var(--line)); } .b-MAGIC { --edge: #8888ff; }
.have li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: .3rem .6rem; align-items: center; padding: .4rem 0; border-top: 1px solid var(--line); } .mod { color: #a9b4f5; font-size: .92rem; }
.acts { display: flex; gap: .3rem; align-items: center; } .acts select { padding: .2rem .4rem; font-size: .85rem; } .acts button { padding: .25rem .5rem; font-size: .82rem; } .acts button[aria-pressed='true'] { border-color: var(--accent); color: var(--accent); }
.add { width: 100%; }
@container (max-width: 460px) { .have li { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 480px) { .have li { grid-template-columns: minmax(0, 1fr); } }
</style>
