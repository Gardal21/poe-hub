<script setup lang="ts">
import { computed } from 'vue'
import type { BuildPlan, PlanWish } from '../../shared/types.ts'
import { short } from '../lib.ts'
import { slotName } from '../why.ts'
import { useBuild } from './store.ts'

/** How the hub thinks the build works, in one line; open, the reasons and the choices to put it right. Every suggestion follows from here. */
const b = useBuild()
const p = computed(() => b.summary.value!.plan!)
const KIND: Record<string, string> = { Physical: 'fisico', Fire: 'fuoco', Cold: 'freddo', Lightning: 'fulmine', Chaos: 'caos' }
const NOT: Record<string, string> = { NotHit: 'vale solo se non ti hanno colpito da poco', Charm: 'vale solo nei pochi secondi in cui un charm è attivo', crit: 'vale solo sui critici' }
const STATE: Record<string, string> = { Chilled: 'rallentato dal freddo (Chill)', Frozen: 'congelato', Shocked: 'sotto Shock', Electrocuted: 'folgorato', Ignited: 'in fiamme' }
const STYLES: [NonNullable<PlanWish['style']>, string][] = [['still', p.value.spell ? 'Lancio da fermo' : 'Attacco da fermo'], ['moving', 'Mi muovo sempre'], ['melee', 'Addosso ai nemici']]
const part = computed(() => (p.value.part && p.value.parts ? p.value.parts[p.value.part - 1] : null))
const what = computed(() => (part.value && part.value.name !== p.value.skill ? `${part.value.name} di ${p.value.skill}` : p.value.skill))
const types = computed(() => p.value.damage.filter(d => d.share >= .05).map(d => (d.share > .97 ? `tutto ${KIND[d.type]}` : `${Math.round(d.share * 100)}% ${KIND[d.type]}`)).join(', '))
const by = (n: BuildPlan['needs'][number]) => n.by.filter(x => !x.idle).map(x => (x.item ? `il terreno in fiamme che lasci con ${x.charm ? `${x.charm} e ${x.item}` : x.item}` : `${x.skill}${x.slot ? ` (${slotName(x.slot).toLowerCase()})` : ''}`)).join(' e ')
const line = computed(() => [
  p.value.area ? 'colpisce un\'area' : '',
  ...p.value.needs.map(n => (n.ok ? `la fa esplodere ${by(n)}` : '')),
  p.value.crit === undefined ? '' : p.value.crit ? 'punta ai critici' : 'niente critici',
  p.value.minion ? 'il danno lo fanno i minion' : { still: p.value.spell ? 'lanci da fermo' : 'attacchi da fermo', moving: 'sei sempre in movimento', melee: 'stai addosso ai nemici', minion: '' }[p.value.style],
].filter(Boolean).join(', '))
const lacks = computed(() => p.value.needs.some(n => !n.ok))
const wish = computed(() => b.entry.value?.prefs.plan ?? {})
/** What agrees with the hub is not kept: should the build change, it can think again. */
function say(change: PlanWish) {
  const w = { ...wish.value, ...change }
  if (w.crit === p.value.critAuto) delete w.crit
  if (w.style === p.value.styleAuto) delete w.style
  void b.prefs({ plan: w })
}
const WHY = { detonator: (s: string) => `con ${s} fa partire il danno`, ground: (s: string) => `con ${s} lascia il terreno in fiamme che fa partire il danno`, copies: (s: string) => `con ${s} moltiplica i proiettili`, skill: (s: string) => `dà ${s}` }
</script>

<template>
  <details class="card how" :class="{ lacks }">
    <summary><span><b>Come fa danno:</b> {{ what }}<template v-if="types && !p.minion"> ({{ types }})</template>; {{ line }}.</span> <span class="fix">Controlla o correggi</span></summary>
    <div class="rows">
      <section v-if="p.parts">
        <h4>Il danno che conto</h4>
        <div class="segmented wrap" role="group" aria-label="Quale parte dell'abilità misurare"><button v-for="(x, i) in p.parts" :key="x.name + i" :aria-pressed="p.part === i + 1" :disabled="b.busy.value" @click="say({ part: i + 1, skill: p.skill })">{{ x.name }} <span class="muted">{{ x.dps ? short(x.dps) : '0' }}</span></button></div>
        <p v-if="p.auto" class="muted small">Importata dal gioco, la build misurava {{ p.parts[0].name }}: ho scelto {{ part?.name }} perché è quella che fa il danno.</p>
      </section>
      <section v-if="p.crit !== undefined">
        <h4>Critici</h4>
        <div class="segmented" role="group" aria-label="La build punta ai critici?"><button :aria-pressed="!p.crit" :disabled="b.busy.value" @click="say({ crit: false })">Non contarli</button><button :aria-pressed="p.crit" :disabled="b.busy.value" @click="say({ crit: true })">La build ci punta</button></div>
        <p v-if="p.critWhy" class="muted small">{{ p.critWhy.nodes ? `${p.critWhy.nodes} nodi di critico su ${p.critWhy.points}` : `Nessun nodo di critico su ${p.critWhy.points}` }}{{ p.critWhy.gem ? `, e tra le support c'è ${p.critWhy.gem}` : '' }}: oggi fai critico {{ Math.round(p.critWhy.now) }} volte su 100.{{ p.crit ? '' : ' Mod e gemme per i critici non vengono proposti.' }}</p>
      </section>
      <section v-if="!p.minion">
        <h4>Come giochi</h4>
        <div class="segmented wrap" role="group" aria-label="Come giochi"><button v-for="[id, t] in STYLES" :key="id" :aria-pressed="p.style === id" :disabled="b.busy.value" @click="say({ style: id })">{{ t }}</button></div>
        <p v-if="p.styleWhy && p.style === 'melee'" class="muted small">Tra le support c'è {{ p.styleWhy }}, che vale solo da vicino: penso che combatti lì.</p>
        <p class="muted small">Serve per le gemme che chiedono di muoversi, stare fermi, essere vicini o lontani.</p>
      </section>
      <section v-for="n in p.needs" :key="n.what">
        <h4>Chi la fa esplodere</h4>
        <p v-if="n.ok" class="up">{{ by(n)[0].toUpperCase() + by(n).slice(1) }}</p>
        <p v-if="n.by.some(x => x.item)" class="muted small">Resta solo dove passi, mentre ti muovi: esplode quello che cade lì.</p>
        <p v-else class="notice">{{ p.skill }} esplode solo se la colpisce un'altra abilità (Detonator) o del fuoco a terra, e nella build non ne vedo. Senza, il danno qui sopra non c'è.</p>
        <p v-for="x in n.by.filter(x => x.idle)" :key="x.node" class="muted small">Hai anche {{ x.node }}, ma serve un'altra abilità di fuoco ad area per usarlo.</p>
      </section>
      <section v-if="p.pieces.length">
        <h4>Pezzi su cui si regge</h4>
        <ul class="list small"><li v-for="x in p.pieces" :key="x.slot"><span class="name r-UNIQUE">{{ x.item }}</span> {{ WHY[x.why](x.skill) }}</li></ul>
        <p class="muted small">Il BiS li tiene. Per farli cambiare lo stesso, togli la spunta «Tieni questo pezzo» nello slot.</p>
      </section>
      <section v-if="p.ignored.length">
        <h4>Quello che non conto</h4>
        <ul class="list small"><li v-for="(x, i) in p.ignored" :key="i">{{ x.state ? `Nella configurazione il nemico è ${STATE[x.state]}, ma la build non fa danno da ${KIND[x.asks]}` : `«${x.line}» su ${x.item}: ${NOT[x.asks] ?? `serve danno da ${KIND[x.asks]}, che la build non fa`}` }}</li></ul>
      </section>
    </div>
  </details>
</template>

<style scoped>
.how { padding: 0; } .how.lacks { border-color: var(--warn); }
summary { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: .2rem 1.2rem; padding: .75rem 1.1rem; cursor: pointer; list-style: none; } summary::-webkit-details-marker { display: none; } summary > span:first-child { flex: 1 1 24rem; } .fix { color: var(--accent); font-size: .9rem; }
.rows { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(19rem, 100%), 1fr)); gap: 1.1rem 1.8rem; padding: .3rem 1.1rem 1.2rem; } section { display: grid; gap: .45rem; align-content: start; justify-items: start; min-width: 0; } .wrap { flex-wrap: wrap; } li { padding: .2rem 0; }
</style>
