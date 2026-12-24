<script setup lang="ts">
import { computed, ref } from 'vue'
import type { AnointResult, NodeResult, TreeData, TwoWay } from '../../shared/types.ts'
import { api, num } from '../lib.ts'
import Board from '../ui/Board.vue'
import Both from '../ui/Both.vue'
import Chips from '../ui/Chips.vue'
import TreeMap from '../ui/TreeMap.vue'
import Wait from '../ui/Wait.vue'
import { mend } from '../why.ts'
import { useAsk, useBuild } from './store.ts'

const b = useBuild()
const distance = ref(5), byCost = ref(false), open = ref('')
const tree = useAsk(() => [b.entry.value?.id, b.summary.value?.tree], () => api<TreeData>(`/build/tree?id=${b.entry.value!.id}`))
const deps = () => [b.revision.value, b.context.value, b.goal.value?.madeAt]
const nodes = useAsk(() => [...deps(), distance.value], signal => b.ask<{ add: NodeResult[]; drop: NodeResult[] }>('nodes', { distance: distance.value }, { signal }))
const anoints = useAsk(deps, signal => b.ask<{ list: AnointResult[]; current?: string }>('anoints', {}, { signal }))
const taken = computed(() => b.summary.value!.nodes.map(n => n.id))
const chosen = computed(() => [...nodes.data.value?.add ?? [], ...nodes.data.value?.drop ?? []].find(n => key(n) === open.value) ?? null)
const key = (n: NodeResult) => `${nodes.data.value?.add.includes(n) ? '+' : '-'}${n.id}`
const isAdd = computed(() => open.value.startsWith('+'))
const perDiv = (a: AnointResult) => (a.costDiv ? a.score / a.costDiv : 0)
const ranked = computed(() => (anoints.data.value?.list ?? []).filter(a => a.score > 0).sort((x, y) => (byCost.value ? perDiv(y) - perDiv(x) : y.score - x.score)).slice(0, 12))
/** points not spent yet; below zero when the build plans ahead of the character's level */
const spare = computed(() => b.summary.value!.points - b.summary.value!.passives)
const over = (n: NodeResult) => n.points - Math.max(0, spare.value)
const doSwap = () => b.apply({ alloc: swap.value!.a.id, dealloc: swap.value!.give.map(d => d.id) }, `Hai preso ${swap.value!.a.name} al posto di ${swap.value!.give.map(d => d.name).join(', ')}.`)
/** the path to a node must still start from a node that stays */
const reaches = (a: NodeResult, gone: Set<number>) => { const mine = new Set(taken.value.filter(id => !gone.has(id))), path = new Set(a.path); return !tree.data.value || tree.data.value.links.some(([x, y]) => (path.has(x) && mine.has(y)) || (path.has(y) && mine.has(x))) }
/** what a change is worth where it is worth less: today or with the target gear */
const least = (n: NodeResult) => Math.min(n.score, n.now?.score ?? n.score)
/** With no points to spare: the first node worth taking, paid with the ones that give least. */
const swap = computed(() => {
  const spares = [...nodes.data.value?.drop ?? []].sort((x, y) => least(y) / y.points - least(x) / x.points)
  for (const a of nodes.data.value?.add ?? []) {
    const give: NodeResult[] = [], points = () => give.reduce((n, x) => n + x.points, 0), need = a.points - Math.max(0, spare.value)
    for (const d of spares) {
      if (points() >= need) break
      if (!d.path.some(id => a.path.includes(id) || give.some(g => g.path.includes(id))) && reaches(a, new Set([...give, d].flatMap(g => g.path)))) give.push(d)
    }
    if (give.length && points() >= need && least(a) + give.reduce((n, x) => n + least(x), 0) > .5) return { a, give }
  }
  return null
})
/** the swap as a whole: effects do not simply add up */
const swapped = useAsk(() => [swap.value], async () => (swap.value ? (await b.ask<{ list: TwoWay[] }>('measure', { list: [{ alloc: swap.value.a.id, dealloc: swap.value.give.map(d => d.id) }] })).list[0] : null))
const PANELS = [{ id: 'map', title: 'Il tuo albero', w: 7, h: 560 }, { id: 'add', title: 'Punti da prendere', w: 5 }, { id: 'drop', title: 'Punti che rendono meno', w: 5 }, { id: 'anoint', title: 'Anoint sull\'amuleto', w: 7 }]
</script>

<template>
  <Board id="build-tree" :panels="PANELS">
    <template #map-tools><span class="muted small">{{ b.summary.value!.passives }} punti su {{ b.summary.value!.points }}</span></template>
    <template #map>
      <p v-if="tree.error.value" class="notice" role="alert">{{ tree.error.value }}</p>
      <TreeMap v-else-if="tree.data.value" :tree="tree.data.value" :taken="taken" :add="chosen && isAdd ? chosen.path : []" :drop="chosen && !isAdd ? chosen.path : []" :focus="chosen?.id ?? null" />
      <Wait v-else :rows="1" card>Disegno l'albero…</Wait>
    </template>
    <template #add-tools><label class="inline small muted">entro <select v-model.number="distance" aria-label="Distanza massima"><option v-for="n in [3, 5, 7, 9]" :key="n" :value="n">{{ n }} punti</option></select></label></template>
    <template #add>
      <p v-if="nodes.error.value" class="notice" role="alert">{{ nodes.error.value }}</p>
      <Wait v-else-if="nodes.loading.value && !nodes.data.value">Provo i notable vicini al tuo albero…</Wait>
      <p v-else-if="!nodes.data.value?.add.length" class="empty">Nessun notable vicino migliora la build con questo obiettivo.</p>
      <template v-else>
        <p class="muted small">Prima chi rende di più per punto speso, percorso compreso{{ b.context.value ? ', con tutto il BiS addosso' : '' }}.</p>
        <p v-if="spare > 0 && over(nodes.data.value.add[0]) <= 0" class="next"><b>Prossimo passo.</b> Hai {{ spare }} {{ spare === 1 ? 'punto libero' : 'punti liberi' }}: prendi {{ nodes.data.value.add[0].name }}.</p>
        <div v-else-if="swap" class="next stack tight"><p><b>Prossimo passo.</b> {{ spare > 0 ? `Hai solo ${spare} ${spare === 1 ? 'punto libero' : 'punti liberi'}` : `Al livello ${b.summary.value!.level} non hai punti liberi` }}: questo scambio non ne chiede altri.</p>
          <ul class="list small trade"><li v-for="d in swap.give" :key="d.id"><span class="down">Lascia</span><span><b>{{ d.name }}</b> <span class="muted">{{ d.lines.join('; ') }}</span></span></li><li><span class="up">Prendi</span><span><b>{{ swap.a.name }}</b>, {{ swap.a.points }} {{ swap.a.points === 1 ? 'punto' : 'punti' }} <span class="muted">{{ swap.a.lines.join('; ') }}</span></span></li></ul>
          <Both v-if="swapped.data.value" :c="swapped.data.value" :limit="3" />
          <p class="muted small">Path of Building non calcola tutto: leggi le righe che lasci e, se ti servono in gioco, tienile.</p>
          <div v-if="!b.entry.value?.fromPob" class="row"><button :disabled="b.busy.value" @click="doSwap">Fai questo scambio</button></div></div>
        <ul class="list"><li v-for="n in nodes.data.value.add.slice(0, 12)" :key="n.id">
          <button class="line" :aria-expanded="open === key(n)" @click="open = open === key(n) ? '' : key(n)"><span><b>{{ n.name }}</b><span class="muted small block">{{ n.points }} {{ n.points === 1 ? 'punto' : 'punti' }}</span></span><Chips :c="n" /></button>
          <div v-if="open === key(n)" class="stack more"><p class="small mods"><span v-for="l in n.lines" :key="l">{{ l }}</span></p><Both :c="n" /><p v-if="n.choices" class="muted small">Sul percorso {{ n.choices === 1 ? 'c\'è un nodo attributo, contato' : `ci sono ${n.choices} nodi attributo, contati` }} come {{ ({ Strength: 'Forza', Dexterity: 'Destrezza', Intelligence: 'Intelligenza' } as Record<string, string>)[n.attribute!] }}.</p><p v-if="n.problems.length" class="notice">{{ mend(n.problems, b.goal.value, '') }}.</p><p v-if="over(n) > 0" class="notice">Ti mancano {{ over(n) }} {{ over(n) === 1 ? 'punto' : 'punti' }}: libera qualcosa o sali di livello, altrimenti la build va oltre il tuo personaggio.</p><div v-if="!b.entry.value?.fromPob" class="row"><button :disabled="b.busy.value" @click="b.apply({ alloc: n.id }, `Hai preso ${n.name}.`)">Prendilo nella build</button></div></div>
        </li></ul>
      </template>
    </template>
    <template #drop>
      <p v-if="nodes.loading.value" class="muted" role="status">Provo a toglierli…</p>
      <p v-else-if="!nodes.data.value?.drop.length" class="empty">Nessun punto di cui fare a meno senza rompere qualcosa.</p>
      <template v-else>
        <p class="muted small">Cosa perdi togliendoli. Path of Building non calcola tutto: un nodo a zero può servirti per area, durata o comodità.</p>
        <ul class="list"><li v-for="n in nodes.data.value.drop.slice(0, 8)" :key="n.id">
          <button class="line" :aria-expanded="open === key(n)" @click="open = open === key(n) ? '' : key(n)"><span><b>{{ n.name }}</b><span class="muted small block">libera {{ n.points }} {{ n.points === 1 ? 'punto' : 'punti' }}</span></span><Chips :c="n" /></button>
          <div v-if="open === key(n)" class="stack more"><p class="small mods"><span v-for="l in n.lines" :key="l">{{ l }}</span></p><Both :c="n" /><div v-if="!b.entry.value?.fromPob" class="row"><button :disabled="b.busy.value" @click="b.apply({ dealloc: n.id }, `Hai lasciato ${n.name}.`)">Toglilo dalla build</button></div></div>
        </li></ul>
      </template>
    </template>
    <template #anoint-tools><label class="inline small muted"><input v-model="byCost" type="checkbox" /> Resa a divine</label></template>
    <template #anoint>
      <p v-if="anoints.error.value" class="muted">{{ anoints.error.value }}</p>
      <p v-else-if="anoints.loading.value" class="muted" role="status">Provo tutti gli anoint…</p>
      <template v-else-if="anoints.data.value">
        <p v-if="anoints.data.value.current" class="muted small">Ora hai {{ anoints.data.value.current }}: i valori sono il guadagno sostituendolo.</p>
        <p v-if="!ranked.length" class="empty">Nessun anoint migliora quello che hai.</p>
        <ul class="list"><li v-for="a in ranked" :key="a.id">
          <button class="line" :aria-expanded="open === `a${a.id}`" @click="open = open === `a${a.id}` ? '' : `a${a.id}`"><span><b>{{ a.name }}</b><span class="muted small block">{{ a.recipe.join(', ') }}<template v-if="a.costDiv != null">: {{ num(a.costDiv) }} div</template></span></span><Chips :c="a" /></button>
          <div v-if="open === `a${a.id}`" class="stack more"><p class="small mods"><span v-for="l in a.lines" :key="l">{{ l }}</span></p><Both :c="a" /><div v-if="!b.entry.value?.fromPob" class="row"><button :disabled="b.busy.value" @click="b.apply({ anoint: a.name }, `Anoint cambiato in ${a.name}.`)">Mettilo nella build</button></div></div>
        </li></ul>
      </template>
    </template>
  </Board>
</template>

<style scoped>
.trade li { display: grid; grid-template-columns: 3.4rem minmax(0, 1fr); padding: .2rem 0; }
li { border-top: 1px solid var(--line); } .line { width: 100%; display: flex; justify-content: space-between; align-items: center; gap: .8rem; text-align: left; white-space: normal; background: none; border: 0; border-radius: 6px; padding: .5rem .35rem; }
.line:hover, .line[aria-expanded='true'] { background: var(--raised); }
.more { padding: .4rem .35rem 1rem; } .mods { display: grid; color: #a9b4f5; }
.next { margin: .6rem 0; padding: .6rem .8rem; border-radius: 8px; background: color-mix(in srgb, var(--accent) 9%, transparent); border: 1px solid color-mix(in srgb, var(--accent) 30%, transparent); }
</style>
