<script setup lang="ts">
import { computed } from 'vue'
import type { CraftItem, Game, LineWorth } from '../../shared/types.ts'
import Art from '../ui/Art.vue'
import { lineReason } from '../why.ts'
import { rule, type Slot } from './slots.ts'
import { brief } from './words.ts'

/** The item in the middle of the page: every place can be touched to keep, change or fill it. */
const props = defineProps<{ game: Game; base: string; name: string; note: string; rarity: string; item: CraftItem; most: number; slots: Slot[]; /** the place being chosen */ open: string; worth: LineWorth[] | null; /** unique, corrupted or mirrored: only to be read */ lines?: string[] }>()
const emit = defineEmits<{ open: [slot: Slot]; undo: [slot: Slot]; tier: [key: string, tier: number] }>()
const sides = computed(() => (['Prefix', 'Suffix'] as const).map(side => { const list = props.slots.filter(s => s.side === side); return { side, title: side === 'Prefix' ? 'Prefissi' : 'Suffissi', list, has: list.filter(s => s.mod).length } }))
const why = (s: Slot) => { const w = s.at === undefined ? undefined : props.worth?.[s.at]; return !w || s.kind === 'swap' ? null : w.score < .5 && !w.needed?.length ? { text: 'non serve alla build', tone: '' } : lineReason(w) }
const act = (s: Slot) => ({ keep: 'Cambia', up: 'Cambia', swap: 'Cambia', loose: 'Cambia', new: 'Cambia', free: '', fixed: '' })[s.kind]
const about = (s: Slot) => (s.mod ? `Cambia ${s.mod.text[0]}` : s.want ? `Cambia ${s.want.tiers[0].text[0]}` : `Scegli un ${s.side === 'Prefix' ? 'prefisso' : 'suffisso'}`)
</script>

<template>
  <article class="item" :class="`b-${rarity}`">
    <header><Art :game="game" :name="name" :base="base" :rarity="rarity" :size="52" /><div class="grow"><p class="name" :class="`r-${rarity}`">{{ name }}</p><p class="muted small">{{ note }}</p></div><slot name="head" /></header>
    <ul v-if="lines" class="list fixed-lines"><li v-for="(l, i) in lines" :key="i" class="mod">{{ l }}</li></ul>
    <section v-for="x in sides" v-else :key="x.side">
      <h4>{{ x.title }} <span class="count">{{ x.has }}/{{ most }}</span></h4>
      <div v-for="s in x.list" :key="s.id" class="slot" :class="[s.kind, { on: open === s.id }]">
        <button class="hit" :disabled="s.kind === 'fixed'" :aria-label="about(s)" :aria-expanded="open === s.id" @click="emit('open', s)">
          <template v-if="s.mod"><span class="tier" :class="{ best: s.mod.tier === 1 }">{{ s.mod.tier ? `T${s.mod.tier}` : '?' }}</span><span class="what"><span class="mod" :class="{ gone: s.kind === 'swap' || s.kind === 'loose' }">{{ s.mod.text.join(' / ') }}</span>
            <span v-if="s.kind === 'fixed'" class="muted small block">fratturato: non si tocca</span><span v-else-if="s.kind === 'loose'" class="muted small block">{{ s.mod.tier ? 'può andare via' : 'non lo riconosco: può andare via' }}</span><span v-else-if="why(s)" class="small block" :class="why(s)!.tone || 'muted'">{{ why(s)!.text }}</span></span><span class="act small">{{ act(s) }}</span></template>
          <template v-else-if="s.kind === 'free'"><span class="plus" aria-hidden="true">+</span><span class="muted">Scegli un {{ s.side === 'Prefix' ? 'prefisso' : 'suffisso' }}</span></template>
          <template v-else><span class="tier new">✦</span><span class="what mod want">{{ brief(s.want!.tiers[0].text) }}</span></template>
        </button>
        <div v-if="s.want && ['swap', 'up', 'new'].includes(s.kind)" class="to">
          <span v-if="s.kind !== 'new'" class="want"><span aria-hidden="true">→</span> {{ s.kind === 'up' ? 'lo stesso, più alto' : brief(s.want.tiers[0].text) }}</span>
          <select :value="s.tier" :aria-label="`Tier minimo di ${s.want.tiers[0].text[0]}`" @change="emit('tier', s.want!.key, Number(($event.target as HTMLSelectElement).value))"><option v-for="(t, i) in s.want.tiers" :key="i" :value="i + 1" :disabled="s.kind === 'up' && i + 1 >= s.mod!.tier">T{{ i + 1 }}{{ i ? ' o meglio' : '' }}: {{ t.text.join(' / ') }}</option></select>
          <button class="quiet" :aria-label="`Annulla ${s.want.tiers[0].text[0]}`" @click="emit('undo', s)">✕</button>
        </div>
      </div>
    </section>
    <p v-if="!lines && rule(item, most, game)" class="small rule"><b>Regola:</b> {{ rule(item, most, game) }}</p>
    <slot />
  </article>
</template>

<style scoped>
.item { --edge: var(--normal); display: grid; gap: .8rem; padding: .9rem; background: var(--sunk); border: 1px solid color-mix(in srgb, var(--edge) 40%, var(--line)); border-radius: 10px; }
header { display: flex; align-items: center; gap: .7rem; } header .grow { min-width: 0; } .name { font-size: 1.2rem; overflow-wrap: anywhere; }
section { display: grid; gap: .35rem; } .count { font-weight: 400; font-variant-numeric: tabular-nums; }
.slot { border-radius: 8px; background: var(--raised); border: 1px solid transparent; } .slot.free { background: none; border: 1px dashed var(--line-strong); } .slot.swap, .slot.new, .slot.up { border-color: color-mix(in srgb, var(--accent) 55%, transparent); } .slot.on { border-color: var(--accent); border-style: solid; box-shadow: 0 0 0 1px var(--accent); }
.hit { display: flex; gap: .55rem; align-items: baseline; width: 100%; padding: .5rem .65rem; border: 0; background: none; text-align: left; white-space: normal; } .hit:disabled { opacity: 1; } .hit:active:not(:disabled) { transform: none; }
.what { flex: 1; min-width: 0; } .mod { color: #a9b4f5; font-size: .93rem; } .gone { text-decoration: line-through; opacity: .6; } .want { color: var(--accent); font-weight: 600; font-size: .93rem; }
.tier { flex: none; min-width: 1.5rem; font-size: .8rem; font-weight: 600; color: var(--muted); } .tier.best, .tier.new { color: var(--accent); } .plus { min-width: 1.5rem; color: var(--accent); font-weight: 700; }
.act { flex: none; color: var(--muted); } .hit:hover .act { color: var(--accent); }
.to { display: flex; flex-wrap: wrap; align-items: center; gap: .3rem .5rem; padding: 0 .4rem .5rem 2.7rem; } .to select { flex: 1 1 8rem; width: 0; max-width: 100%; padding: .2rem .4rem; font-size: .85rem; } .to .want { flex: 1 1 100%; }
.rule { padding: .5rem .65rem; border-left: 3px solid var(--accent); background: color-mix(in srgb, var(--accent) 7%, transparent); border-radius: 0 7px 7px 0; }
.fixed-lines li { padding: .35rem 0; border-top: 1px solid var(--line); } .need { color: var(--warn); } .unknown { color: var(--muted); }
</style>
