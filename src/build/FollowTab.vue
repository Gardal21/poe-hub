<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { BuildPath, Change, Follow, FollowGems, FollowSlot, FollowSource, FollowWorth, NodeResult, Versions } from '../../shared/types.ts'
import { api, change, short } from '../lib.ts'
import Art from '../ui/Art.vue'
import Bars from '../ui/Bars.vue'
import Board from '../ui/Board.vue'
import Chips from '../ui/Chips.vue'
import GemCard from '../ui/GemCard.vue'
import Wait from '../ui/Wait.vue'
import FollowRow from './FollowRow.vue'
import { useAsk, useBuild } from './store.ts'

/** This build beside another one: a guide at the moment that suits the character, somebody else's build, or another one of the hub. */
const b = useBuild(), me = computed(() => b.summary.value!)
type Stage = Partial<Versions['now']>
const sources = useAsk(() => [b.entry.value?.id, b.summary.value?.key, b.refs.value?.refs.length], signal => (b.entry.value ? api<FollowSource[]>(`/follow/sources?id=${b.entry.value.id}`, undefined, { signal }) : Promise.resolve(null)), () => b.entry.value?.id)
const list = computed(() => sources.data.value ?? [])
const key = computed(() => (list.value.some(s => s.key === b.beside.value) ? b.beside.value : list.value.find(s => s.what !== 'build')?.key ?? ''))
const LISTS = [{ what: 'ref', t: 'Aggiunte da te' }, { what: 'build', t: 'Le altre build nell\'hub' }, { what: 'self', t: 'Questa build, in un\'altra tappa' }] as const

// ---- the moment of the guide: chosen by the hub until the user says otherwise
const place = computed(() => `follow:${b.entry.value?.id}:${key.value}`), stage = ref<Stage | null>(null)
watch(place, p => { try { stage.value = JSON.parse(localStorage.getItem(p) ?? 'null') } catch { stage.value = null } }, { immediate: true, flush: 'sync' })
function go(s: Stage | null) { stage.value = s; if (s) localStorage.setItem(place.value, JSON.stringify(s)); else localStorage.removeItem(place.value) }
const asked = <T,>(path: string) => (signal: AbortSignal) => (key.value && b.entry.value ? api<T>(path, { id: b.entry.value.id, from: key.value, stage: stage.value ?? undefined }, { signal }) : Promise.resolve(null))
const deps = () => [b.revision.value, key.value, JSON.stringify(stage.value)], same = () => `${key.value}/${JSON.stringify(stage.value)}`
const view = useAsk(deps, asked<Follow>('/follow'), same)
// one after the other: the engine answers one question at a time, and what is seen first is asked first
const ready = () => [...deps(), !!view.data.value]
const after = <T,>(path: string) => useAsk(ready, signal => (view.data.value ? asked<T>(path)(signal) : Promise.resolve(null)), same)
const worth = after<FollowWorth>('/follow/worth'), path = after<BuildPath>('/follow/path'), nodes = after<{ add: NodeResult[]; drop: NodeResult[] }>('/follow/nodes')
const f = computed(() => view.data.value), w = computed(() => worth.data.value)
const now = computed(() => f.value?.versions?.tree.find(t => t.id === f.value!.versions!.now.tree))
const stages = computed(() => (f.value?.versions?.tree.length ?? 0) > 1 ? f.value!.versions!.tree : [])
const sets = computed(() => (['items', 'gems'] as const).flatMap(k => { const l = f.value?.versions?.[k] ?? []; return l.length > 1 ? [{ k, t: k === 'items' ? 'Equipaggiamento' : 'Gemme', l, now: f.value!.versions!.now[k] }] : [] }))
/** the set the guide has named for this moment and left without items */
const blank = computed(() => { const v = f.value?.versions, here = now.value?.name.toLowerCase(); return v && here ? v.items.find(x => x.empty && here.includes(x.name.toLowerCase())) && v.items.find(x => x.id === v.now.items && !x.empty) : undefined })
const why = computed(() => {
  const v = f.value
  if (!v || !stages.value.length || !now.value) return ''
  if (stage.value) return `Stai guardando «${now.value.name}».`
  if (v.by === 'next') return `La tappa dopo la tua è «${now.value.name}».`
  return `${v.by === 'level' ? `Sei al livello ${me.value.level}` : `Il tuo albero ha ${v.nodes} nodi`}: la tappa giusta per te è «${now.value.name}».`
})

// ---- pasting one more
const text = ref(''), failed = ref<string[]>([]), adding = ref(false), form = ref(false)
async function add() {
  adding.value = true
  const r = await b.addRefs(text.value)
  adding.value = false
  if (!r) return
  failed.value = r.failed
  if (r.ids.length) { text.value = ''; form.value = false; b.compareWith(`ref:${r.ids.at(-1)}`) }
}

// ---- what makes the difference
const parts = computed(() => {
  const v = w.value
  if (!v) return []
  return ([['gear', 'Equipaggiamento', v.gear], ['gems', `Gemme di ${me.value.skill}`, v.gems], ['tree', 'Albero e gioielli', v.tree]] as [string, string, Change | undefined][]).flatMap(([id, t, c]) => (c ? [{ id, t, c }] : [])).sort((x, y) => y.c.score - x.c.score)
})
const jump = (id: string) => document.querySelector(`[data-panel=${id}]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
const sum = computed(() => {
  const best = parts.value[0], all = w.value?.all
  if (!best || !all) return ''
  if (all.score < 0 && best.c.score < 1) return `Copiata tutta com'è, renderebbe meno della tua di oggi.${path.data.value?.steps.length ? ' Qualche pezzo però ti serve: è qui sotto, in ordine.' : ''}`
  const first = best.c.score < 1 ? 'Nessuna parte migliora la tua build da sola' : `Il grosso della differenza è qui: ${best.t.toLowerCase()} (${[Math.abs(best.c.dps) >= 1 && `${change(best.c.dps)} danno`, Math.abs(best.c.ehp) >= 1 && `${change(best.c.ehp)} sopravvivenza`].filter(Boolean).join(', ')})`
  return `${first}. Seguendola in tutto arrivi a ${change(all.dps)} danno e ${change(all.ehp)} sopravvivenza, con le tue condizioni.`
})

// ---- gear: first what pays off, in order, then the rest
const byStep = computed(() => new Map((path.data.value?.steps ?? []).map((s, i) => [s.slot, { s, n: i + 1 }])))
const differ = computed(() => (f.value?.slots ?? []).filter(s => s.theirs && !s.same))
const ordered = computed(() => differ.value.filter(s => byStep.value.has(s.slot)).sort((x, y) => byStep.value.get(x.slot)!.n - byStep.value.get(y.slot)!.n))
const rest = computed(() => differ.value.filter(s => !byStep.value.has(s.slot) && !s.other))
const aside = computed(() => differ.value.filter(s => s.other && !byStep.value.has(s.slot)))
const alike = computed(() => (f.value?.slots ?? []).filter(s => s.same))
/** the piece that sets off their damage, for who has to give up the one that sets off this one's */
const instead = (s: FollowSlot) => (s.holds && s.holds.why !== 'copies' ? f.value!.slots.find(x => x.slot !== s.slot && x.brings && /detonator|ground/.test(x.brings.why)) : undefined)
const nothing = computed(() => !!f.value && !f.value.slots.some(s => s.theirs))

// ---- gems
const open = ref('')
const picks = (g: FollowGems) => g.theirs.map(x => ({ name: x.name, level: x.level, quality: x.quality, on: true }))
const tryGems = (g: FollowGems) => b.trial.setGems(g.index!, picks(g))
const swapsOf = (g: FollowGems) => (g.main && g.index === me.value.mainGroup ? w.value?.swaps ?? [] : [])
const gemDiffers = (g: FollowGems) => g.missing.length > 0 || g.levels.length > 0
const shared = computed(() => (f.value?.gems ?? []).filter(g => g.index !== undefined)), others = computed(() => (f.value?.gems ?? []).filter(g => g.index === undefined))
const trySwap = (x: { name: string; replaces?: string }) => { const g = f.value!.gems.find(g => g.main)!, gem = picks(g).find(y => y.name === x.name)!; if (x.replaces) b.trial.swapGem(g.index!, x.replaces, gem); else b.trial.setGems(g.index!, [...b.trial.gemsOf(g.index!), gem]) }

// ---- tree
const big = (l: { kind: string }[]) => l.filter(n => /Notable|Keystone/.test(n.kind)).length
/** what a list shows before being asked for all of it */
const SOME = 8, all = ref({ add: false, drop: false })
const take = computed(() => nodes.data.value?.add ?? [])
/** a node that holds up a branch of the tree is no spare point */
const leave = computed(() => (nodes.data.value?.drop ?? []).filter(n => n.points <= 12).sort((x, y) => y.score / y.points - x.score / x.points))
const onMap = () => b.run(async () => {
  const v = f.value!
  await b.draft.add({ act: 'import', value: v.tree.value }, d => `Albero di ${v.source.name}${now.value && stages.value.length ? ` («${now.value.name}»)` : ''}, ${d.used} punti`)
  location.hash = `${b.game}/build/albero`
})
const PANELS = [{ id: 'with', title: 'Con chi ti confronti', w: 12 }, { id: 'gear', title: 'Equipaggiamento: cosa cambiare, in ordine', w: 7 }, { id: 'numbers', title: 'Tu e loro', w: 5 }, { id: 'gems', title: 'Gemme', w: 6 }, { id: 'tree', title: 'Albero', w: 6 }]
</script>

<template>
  <Board id="build-follow" :panels="PANELS">
    <template #with>
      <div class="stack">
        <div class="row">
          <label v-if="list.length" class="inline grow"><span class="muted small">Confronta con</span><select :value="key" @change="b.compareWith(($event.target as HTMLSelectElement).value)"><option v-if="!key" value="">Scegli una build</option><template v-for="l in LISTS" :key="l.what"><optgroup v-if="list.some(s => s.what === l.what)" :label="l.t"><option v-for="s in list.filter(s => s.what === l.what)" :key="s.key" :value="s.key">{{ s.name }}{{ s.stages > 1 ? `, ${s.stages} tappe` : '' }}</option></optgroup></template></select></label>
          <button v-if="list.length" :aria-expanded="form" @click="form = !form">Aggiungi una build o una guida</button>
        </div>
        <p v-if="f?.source.what === 'build' && (me.versions?.tree.length ?? 0) > 1" class="notice">Qui la guida è la build attiva. Per seguirla fai il contrario: scegli il tuo personaggio dal menu Build, poi confrontalo con questa.</p>
        <form v-if="form || (sources.data.value && !key)" class="stack tight" @submit.prevent="add">
          <label>Link pobb.in o codice di Path of Building<textarea v-model="text" rows="3" spellcheck="false" placeholder="https://pobb.in/…" /></label>
          <div class="row"><button class="primary" :disabled="adding || !text.trim()">{{ adding ? 'Leggo la build…' : 'Confronta' }}</button><span class="muted small">Se è una guida con più alberi, uno per ogni fase, l'hub sceglie quello per il tuo livello.</span></div>
          <ul v-if="failed.length" class="list small down"><li v-for="x in failed" :key="x">{{ x }}</li></ul>
        </form>
        <p v-if="view.error.value" class="notice" role="alert">{{ view.error.value }}</p>
        <Wait v-else-if="key && !f" :rows="3">Leggo l'altra build e la metto accanto alla tua…</Wait>
        <template v-else-if="f">
          <div v-if="stages.length" class="stack tight">
            <h3>Le tappe della guida</h3>
            <div class="stages" role="group" aria-label="Tappe della guida"><button v-for="t in stages" :key="t.id" :aria-pressed="t.id === f.versions!.now.tree" :disabled="view.loading.value" @click="go({ tree: t.id })"><b>{{ t.name }}</b><span class="muted small">{{ t.nodes }} nodi</span></button></div>
            <p class="small"><b>{{ why }}</b> <template v-if="f.later && !stage">Quando ci sei arrivato passa a «{{ f.later.name }}».</template><button v-if="stage" class="quiet small" @click="go(null)">Torna a quella per il tuo livello</button></p>
          </div>
          <div v-if="sets.length" class="row"><label v-for="s in sets" :key="s.k" class="inline small"><span class="muted">{{ s.t }}</span><select :value="s.now" :disabled="view.loading.value" @change="go({ ...f.versions!.now, [s.k]: Number(($event.target as HTMLSelectElement).value) })"><option v-for="x in s.l" :key="x.id" :value="x.id">{{ x.name }}{{ x.empty ? ' (vuoto)' : '' }}</option></select></label></div>
          <p v-if="blank" class="small">Per questa tappa la guida ha lasciato vuoto l'equipaggiamento: vedi quello di «{{ blank.name }}».</p>
          <p>{{ f.them.ascendancy === 'None' ? f.them.class : f.them.ascendancy }} di livello {{ f.them.level }} con {{ f.them.skill }}, {{ f.them.passives }} punti nell'albero.</p>
          <p v-if="!f.sameSkill" class="notice"><b>Loro fanno danno con {{ f.them.skill }}, tu con {{ me.skill }}.</b> Quanto rendono i loro pezzi è misurato sulla tua abilità, quindi dice poco: per seguirla davvero devi prima passare a {{ f.them.skill }}.</p>
          <p v-if="!f.sameClass" class="notice">{{ f.them.class === me.class ? `Ha un'altra ascendancy: ${f.them.ascendancy}.` : `È un'altra classe (${f.them.class}): il loro albero parte da un altro punto della mappa.` }}</p>
          <p v-if="f.moved" class="muted small">Il loro albero era della {{ f.moved.from.replace('_', '.') }}: l'ho portato su quello di oggi{{ f.moved.lost ? `, dove ${f.moved.lost} punti non ci sono più` : '' }}.</p>
          <section class="stack tight" :class="{ stale: worth.loading.value && !!w }">
            <h3>Cosa ti separa da loro</h3>
            <p v-if="worth.error.value" class="notice" role="alert">{{ worth.error.value }}</p>
            <Wait v-else-if="!w" :rows="2">Metto i loro pezzi sulla tua build…</Wait>
            <template v-else>
              <p v-if="f.sameSkill">{{ sum }}</p>
              <div class="parts"><button v-for="(p, i) in parts" :key="p.id" class="part" @click="jump(p.id)"><b>{{ p.t }}</b><Chips :c="p.c" /><span v-if="!i && p.c.score >= 1 && f.sameSkill" class="tag up">comincia da qui</span></button><div v-if="w.all" class="part all"><b>Tutto insieme</b><Chips :c="w.all" /></div></div>
              <p class="muted small">Ogni parte è provata sulla tua build di oggi, con le tue condizioni: sono numeri che puoi confrontare. Da sola una parte può rendere poco e pagare insieme alle altre.</p>
            </template>
          </section>
        </template>
      </div>
    </template>

    <template #gear>
      <p v-if="!f" class="empty">Scegli una build con cui confrontarti: qui vedi slot per slot cosa hai tu, cosa hanno loro e quale pezzo cambiare per primo.</p>
      <p v-else-if="nothing" class="empty">In questa tappa la guida non ha messo l'equipaggiamento.{{ sets.some(s => s.k === 'items') ? ' Prova a sceglierne un altro qui sopra.' : '' }}</p>
      <div v-else class="stack">
        <p v-if="path.error.value" class="notice" role="alert">{{ path.error.value }}</p>
        <Wait v-else-if="!path.data.value" art :rows="6">Metto i loro pezzi in ordine, da quello che ti dà di più…</Wait>
        <template v-else>
          <p v-if="ordered.length" class="muted small">Uno alla volta, dal più utile: ogni passo conta quelli prima.</p>
          <p v-else-if="rest.length" class="muted">Nessuno dei loro pezzi migliora la tua build da solo.</p>
          <ol v-if="ordered.length" class="list"><FollowRow v-for="s in ordered" :key="s.slot + s.raw" :s="s" :n="byStep.get(s.slot)!.n" :step="byStep.get(s.slot)!.s" :instead="instead(s)" /></ol>
          <template v-if="rest.length"><h3>Diversi, ma oggi non ti conviene cambiarli</h3><ul class="list"><FollowRow v-for="s in rest" :key="s.slot + s.raw" :s="s" :alone="w?.slots[s.slot]" :instead="instead(s)" /></ul></template>
        </template>
        <template v-if="aside.length"><h3>Fuori dai numeri</h3><ul class="list"><FollowRow v-for="s in aside" :key="s.slot + s.raw" :s="s" /></ul></template>
        <template v-if="alike.length"><h3>Uguali ai tuoi</h3><ul class="list"><FollowRow v-for="s in alike" :key="s.slot + s.raw" :s="s" /></ul></template>
      </div>
    </template>

    <template #numbers>
      <p v-if="!f" class="empty">Compare insieme al confronto.</p>
      <div v-else class="stack"><Bars :a="me.profile" :z="f.them.profile" :names="['Tu', 'Loro']" apart /><p class="muted small">Questi sono i numeri di ognuno come sono scritti in Path of Building: la loro può avere accese condizioni che nella tua non ci sono. Per sapere cosa guadagni guarda «Cosa ti separa da loro».</p></div>
    </template>

    <template #gems>
      <p v-if="!f" class="empty">Compare insieme al confronto.</p>
      <p v-else-if="!f.gems.length" class="empty">In questa tappa la guida non ha messo le gemme.</p>
      <div v-else class="stack">
        <section v-for="g in shared" :key="g.skill" class="gem">
          <div class="row spread"><h3 class="row"><Art :game="b.game" :name="g.skill.split(', ')[0]" :size="34" />{{ g.skill }}</h3><button v-if="gemDiffers(g)" @click="tryGems(g)">Prova le loro</button><span v-else class="small up">{{ g.extra.length ? 'Hai tutte le loro' : 'Uguale alla tua' }}</span></div>
          <ul v-if="swapsOf(g).length" class="list"><li v-for="x in swapsOf(g)" :key="x.name" class="swap"><Art :game="b.game" :name="x.name" :size="30" /><span><b>{{ x.name }}</b><span class="muted small block">{{ x.replaces ? `al posto di ${x.replaces}` : 'in un collegamento in più' }}</span></span><Chips :c="x" /><button class="small" @click="trySwap(x)">Provala</button></li></ul>
          <p v-else-if="g.missing.length" class="small"><b>Ti mancano:</b> {{ g.missing.map(x => x.name).join(', ') }}.</p>
          <p v-if="g.extra.length" class="muted small">Tu ci hai messo {{ g.extra.map(x => x.name).join(', ') }}, loro no.</p>
          <p v-if="g.levels.length" class="muted small">{{ g.levels.map(l => `${l.name}: loro livello ${l.theirs}, tu ${l.mine}`).join('. ') }}.</p>
        </section>
        <section v-if="others.length" class="stack tight"><h3>Abilità che usano e tu no</h3><ul class="list"><li v-for="g in others" :key="g.skill">
          <button class="line" :aria-expanded="open === g.skill" @click="open = open === g.skill ? '' : g.skill"><Art :game="b.game" :name="g.skill.split(', ')[0]" :size="34" /><span><b>{{ g.skill }}</b><span class="muted small block">{{ g.theirs.filter(x => x.support).map(x => x.name).join(', ') || 'senza support' }}</span></span></button>
          <div v-if="open === g.skill" class="more"><GemCard v-for="x in g.theirs.filter(x => !x.support)" :key="x.name" :about="x.about" :text="x.text" /></div>
        </li></ul></section>
        <p v-if="f.spare.length" class="muted small">Tu hai in più: {{ [...new Set(f.spare)].join(', ') }}.</p>
      </div>
    </template>

    <template #tree>
      <p v-if="!f" class="empty">Compare insieme al confronto.</p>
      <div v-else class="stack">
        <p>{{ f.tree.take.length ? `Loro hanno ${f.tree.take.length} nodi che tu non hai, ${big(f.tree.take)} importanti` : 'Hai già tutti i loro nodi' }}{{ f.tree.leave.length ? `. Tu ne hai ${f.tree.leave.length} che loro non prendono` : '' }}.</p>
        <p v-if="f.them.passives > me.points" class="muted small">Il loro albero usa {{ f.them.passives }} punti, al tuo livello ne hai {{ me.points }}: finisci di riempirlo salendo.</p>
        <div v-if="f.tree.take.length" class="row"><button class="primary" :disabled="b.busy.value" @click="onMap">Prova il loro albero sulla mappa</button><span class="muted small">Il tuo non cambia finché non lo salvi.</span></div>
        <p v-if="nodes.error.value" class="notice" role="alert">{{ nodes.error.value }}</p>
        <Wait v-else-if="!nodes.data.value" :rows="4">Misuro i loro nodi sulla tua build…</Wait>
        <template v-else>
          <div v-if="take.length" class="stack tight"><h3>Da prendere, dal più utile</h3><ul class="list"><li v-for="n in all.add ? take : take.slice(0, SOME)" :key="n.id">
            <button class="line two" :aria-expanded="open === `n${n.id}`" @click="open = open === `n${n.id}` ? '' : `n${n.id}`"><span><b>{{ n.name }}</b><span class="muted small block">{{ n.points === 1 ? '1 punto' : `${n.points} punti` }} dal tuo albero</span></span><Chips v-if="n.score > .05" :c="n" /><span v-else class="muted small">per te non rende</span></button>
            <ul v-if="open === `n${n.id}`" class="list small more"><li v-for="l in n.lines" :key="l">{{ l }}</li><li v-if="n.cost" class="warn">{{ n.cost }}</li></ul>
          </li></ul><button v-if="take.length > SOME" class="quiet small" @click="all.add = !all.add">{{ all.add ? 'Mostra meno' : `Altri ${take.length - SOME}` }}</button></div>
          <div v-if="leave.length" class="stack tight"><h3>I tuoi che loro non hanno, prima quelli che valgono meno</h3><ul class="list"><li v-for="n in all.drop ? leave : leave.slice(0, SOME)" :key="n.id">
            <button class="line two" :aria-expanded="open === `n${n.id}`" @click="open = open === `n${n.id}` ? '' : `n${n.id}`"><span><b>{{ n.name }}</b><span class="muted small block">liberi {{ n.points === 1 ? '1 punto' : `${n.points} punti` }}</span></span><span v-if="Math.abs(n.dps) < .5 && Math.abs(n.ehp) < .5" class="muted small">non cambia i numeri</span><Chips v-else :c="n" /></button>
            <ul v-if="open === `n${n.id}`" class="list small more"><li v-for="l in n.lines" :key="l">{{ l }}</li></ul>
          </li></ul><button v-if="leave.length > SOME" class="quiet small" @click="all.drop = !all.drop">{{ all.drop ? 'Mostra meno' : `Altri ${leave.length - SOME}` }}</button></div>
        </template>
      </div>
    </template>
  </Board>
</template>

<style scoped>
.grow { flex: 1 1 20rem; } .grow select { flex: 1; min-width: 0; }
.stages { display: flex; gap: .5rem; overflow-x: auto; padding-bottom: .3rem; scrollbar-width: thin; } .stages button { display: grid; flex: 0 0 auto; justify-items: start; line-height: 1.3; } .stages [aria-pressed='true'] { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
.parts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 13rem), 1fr)); gap: .6rem; } .part { display: grid; align-content: start; justify-items: start; gap: .4rem; padding: .7rem .9rem; border: 1px solid var(--line); border-radius: 9px; background: var(--sunk); text-align: left; white-space: normal; } button.part:hover { border-color: var(--accent); } .part :deep(.chips) { justify-content: flex-start; } .all { border-style: dashed; }
.stale { opacity: .55; }
.gem { display: grid; gap: .4rem; padding-bottom: .9rem; border-bottom: 1px solid var(--line); } .gem h3 { gap: .5rem; }
.swap { display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto; align-items: center; gap: .3rem .7rem; padding: .4rem 0; border-top: 1px solid var(--line); }
.line { width: 100%; display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: .7rem; text-align: left; background: none; border: 0; border-top: 1px solid var(--line); border-radius: 0; padding: .45rem .3rem; white-space: normal; } .two { grid-template-columns: minmax(0, 1fr) auto; } .line:hover, .line[aria-expanded='true'] { background: var(--raised); } .more { padding: .5rem .3rem .9rem; }
@media (max-width: 560px) { .swap { grid-template-columns: auto minmax(0, 1fr) auto; } .swap .chips { grid-column: 2 / -1; grid-row: 2; justify-content: flex-start; } }
</style>
