<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import type { GemInfo, GemPick } from '../../shared/types.ts'
import Art from '../ui/Art.vue'
import { useAsk, useBuild } from './store.ts'

/** The gems of a group, free to be changed: levels, quality, swaps, additions. */
const props = defineProps<{ group: number }>()
const b = useBuild(), t = b.trial
const gems = computed(() => t.gemsOf(props.group)), own = computed(() => t.own(props.group))
const about = computed(() => new Map(all.data.value?.list.map(g => [g.name, g])))
const isSupport = (n: string) => about.value.get(n)?.support ?? b.summary.value?.groups.find(g => g.index === props.group)?.gems.find(g => g.name === n)?.support ?? false
const set = (i: number, change: Partial<GemPick>) => t.setGems(props.group, gems.value.map((g, k) => (k === i ? { ...g, ...change } : g)))
const drop = (i: number) => t.setGems(props.group, gems.value.filter((_, k) => k !== i))
const isNew = (g: GemPick) => !own.value.some(o => o.name === g.name)
const moved = (g: GemPick) => { const o = own.value.find(x => x.name === g.name); return !!o && (o.level !== g.level || o.quality !== g.quality || o.on !== g.on) }

// ---- looking for a gem: -1 adds, otherwise takes the place of that one
const at = ref<number | null>(null), find = ref('')
const all = useAsk(() => [b.revision.value], () => b.ask<{ list: GemInfo[] }>('gems', { with: undefined }))
const fits = useAsk(() => [at.value !== null, b.revision.value], async signal => (at.value === null ? null : new Set((await b.ask<{ list: string[] }>('fits', { with: undefined, group: props.group }, { signal })).list)))
async function look(i: number) { if (at.value === i) { at.value = null; return } at.value = i; find.value = ''; await nextTick(); document.getElementById(`gem-find-${props.group}`)?.focus({ preventScroll: true }) }
/** a support takes the place of a support */
const wantsSupport = computed(() => (at.value === null || at.value < 0 ? null : isSupport(gems.value[at.value]?.name)))
const found = computed(() => {
  const q = find.value.trim().toLowerCase(), used = new Set(gems.value.map(g => g.name))
  const list = (all.data.value?.list ?? []).filter(g => !used.has(g.name) && (wantsSupport.value === null || g.support === wantsSupport.value) && (!q || `${g.name} ${g.tags ?? ''}`.toLowerCase().includes(q)))
  const rank = (g: GemInfo) => (g.support && fits.data.value && !fits.data.value.has(g.name) ? 4 : 0) + (g.support ? 0 : 1) + (q && !g.name.toLowerCase().startsWith(q) ? 1 : 0)
  return list.sort((x, y) => rank(x) - rank(y) || x.name.localeCompare(y.name)).slice(0, 40)
})
function choose(g: GemInfo) {
  const pick: GemPick = { name: g.name, level: g.level, quality: b.game === 'poe1' ? 20 : 0, on: true }
  t.setGems(props.group, at.value! < 0 ? [...gems.value, pick] : gems.value.map((x, k) => (k === at.value ? pick : x)))
  at.value = null
}
const n = (e: Event, top: number) => Math.min(top, Math.max(0, Math.round(Number((e.target as HTMLInputElement).value)) || 0))
</script>

<template>
  <div class="editor">
    <TransitionGroup tag="ul" name="rows" class="list">
      <li v-for="(g, i) in gems" :key="g.name + i" :class="{ off: !g.on, fresh: isNew(g), moved: moved(g) }">
        <button class="gem" :class="{ support: isSupport(g.name) }" :aria-expanded="at === i" :title="`Cambia ${g.name}`" @click="look(i)"><Art :game="b.game" :name="g.name" :size="isSupport(g.name) ? 28 : 36" /><span>{{ g.name }}</span></button>
        <label title="Livello">liv.<input type="number" inputmode="numeric" min="1" max="40" :value="g.level" :aria-label="`Livello di ${g.name}`" @change="set(i, { level: Math.max(1, n($event, 40)) })" /></label>
        <label title="Qualità">qual.<input type="number" inputmode="numeric" min="0" max="50" :value="g.quality" :aria-label="`Qualità di ${g.name}`" @change="set(i, { quality: n($event, 50) })" /></label>
        <input type="checkbox" :checked="g.on" :aria-label="`${g.name} accesa`" @change="set(i, { on: !g.on })" />
        <button class="quiet x" :aria-label="`Togli ${g.name}`" @click="drop(i)">✕</button>
      </li>
    </TransitionGroup>
    <div class="row"><button class="small" :aria-expanded="at === -1" @click="look(-1)">Aggiungi una gemma</button><button v-if="t.state.value.gems[group]" class="quiet small" @click="t.setGems(group, own)">Rimetti le tue</button></div>
    <div v-if="at !== null" class="finder">
      <p class="muted small">{{ at < 0 ? 'Nuova gemma nel gruppo.' : `Al posto di ${gems[at]?.name}.` }}{{ wantsSupport !== false ? ' Prima le support che funzionano con questa abilità.' : '' }}</p>
      <input :id="`gem-find-${group}`" v-model="find" type="search" placeholder="Nome o tipo, in inglese" aria-label="Cerca una gemma" @keydown.esc="at = null" @keydown.enter.prevent="found[0] && choose(found[0])" />
      <ul class="list found"><li v-for="g in found" :key="g.name"><button :title="g.about" :class="{ dim: g.support && fits.data.value && !fits.data.value.has(g.name) }" @click="choose(g)"><Art :game="b.game" :name="g.name" :size="28" /><span>{{ g.name }}<span class="muted small block about">{{ g.support && fits.data.value && !fits.data.value.has(g.name) ? 'non funziona con questa abilità' : g.about ?? g.tags }}</span></span></button></li></ul>
    </div>
  </div>
</template>

<style scoped>
.editor { display: grid; gap: .6rem; }
li { display: grid; grid-template-columns: minmax(0, 1fr) auto auto auto auto; align-items: center; gap: .5rem; padding: .22rem .3rem; border-radius: 8px; transition: background .2s, opacity .2s; } li.off { opacity: .5; } li.fresh { background: color-mix(in srgb, var(--accent) 14%, transparent); } li.moved { background: color-mix(in srgb, var(--accent) 7%, transparent); }
.gem { display: flex; align-items: center; gap: .6rem; min-width: 0; padding: .1rem .3rem; text-align: left; white-space: normal; background: none; border-color: transparent; font-weight: 600; } .gem.support { font-weight: 400; } .gem:hover { background: var(--raised); }
label { display: flex; align-items: center; gap: .3rem; } input[type='number'] { width: 3.4rem; padding: .2rem .35rem; text-align: right; font-size: .9rem; } .x { padding: .1rem .35rem; }
.finder { display: grid; gap: .5rem; padding: .7rem; border: 1px solid var(--line-strong); border-radius: 9px; background: var(--sunk); } .finder input { width: 100%; }
.found { max-height: 260px; overflow: auto; overscroll-behavior: contain; } .found li { display: block; padding: 0; } .found button { width: 100%; display: flex; align-items: center; gap: .6rem; padding: .35rem .4rem; text-align: left; white-space: normal; background: none; border: 0; } .found button:hover { background: var(--raised); } .dim { opacity: .5; }
.about { display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden; }
@media (max-width: 560px) { li { grid-template-columns: minmax(0, 1fr) auto auto; row-gap: 0; } .gem { grid-column: 1; } li > label { grid-row: 2; } li > label:first-of-type { grid-column: 1; justify-self: end; } li > label:last-of-type { grid-column: 2 / -1; } li > input { grid-row: 1; grid-column: 2; } .x { grid-row: 1; grid-column: 3; } .found li { display: block; } }
</style>
