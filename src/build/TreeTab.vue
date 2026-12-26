<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import type { AnointResult, NodeResult, TreeData, TreeDraft, TreeEdit, TreeNode, TwoWay } from '../../shared/types.ts'
import { api, num } from '../lib.ts'
import Board from '../ui/Board.vue'
import Both from '../ui/Both.vue'
import Chips from '../ui/Chips.vue'
import TreeMap from '../ui/TreeMap.vue'
import Wait from '../ui/Wait.vue'
import { useNodeSearch } from '../ui/search.ts'
import { mend } from '../why.ts'
import { NEAR, useAsk, useBuild } from './store.ts'

const b = useBuild(), d = b.draft
const distance = ref(NEAR), byCost = ref(false), open = ref('')
const tree = useAsk(() => [b.entry.value?.id, b.summary.value?.tree], () => api<TreeData>(`/build/tree?id=${b.entry.value!.id}`))

// ---- the tree with the changes made so far
const now = computed(() => d.now.data.value)
const taken = computed(() => now.value?.nodes ?? b.summary.value!.nodes.map(n => n.id))
const has = computed(() => new Set(taken.value))
const byId = computed(() => new Map([...tree.data.value?.nodes ?? [], ...now.value?.grown?.nodes ?? []].map(n => [n.id, n])))
const own = (id: number) => now.value?.own?.[id]
const nameOf = (id: number) => own(id)?.name ?? byId.value.get(id)?.name ?? 'Nodo'
const points = (n: number) => `${n} ${n === 1 ? 'punto' : 'punti'}`
const ascendancy = computed(() => (now.value ? now.value.ascendancies.find(a => a.id === now.value!.ascendancy)?.name : b.summary.value!.ascendancy))
const second = computed(() => now.value?.seconds.find(a => a.id === now.value!.second)?.name)
/** nodes say which ascendancy they belong to by the name of its start, not always the one shown */
const ascendancies = computed(() => { const t = has.value, of = (tree.data.value?.nodes ?? []).filter(n => n.ascendancy && (t.has(n.id) || (n.type === 'AscendClassStart' && [ascendancy.value, second.value].includes(n.name)))); return [...new Set(of.map(n => n.ascendancy!))] })
const start = computed(() => (now.value?.start ? { id: now.value.start, name: now.value.class } : undefined))

/** PoE 2: the attribute of the travel nodes on the way, and which weapon set the points are for */
const NAMES: Record<string, string> = { Strength: 'Forza', Dexterity: 'Destrezza', Intelligence: 'Intelligenza' }
const attribute = ref(''), weapon = ref(0)
watch(() => b.entry.value?.id, () => { const p = b.summary.value?.profile; attribute.value = p && p.LackDex > 0 ? 'Dexterity' : p && p.LackInt > 0 ? 'Intelligence' : 'Strength' }, { immediate: true })
const poe2 = b.game === 'poe2'

const isChoice = (n: TreeNode) => !!n.options && n.type === 'Mastery'
const wants = (n: TreeNode) => !!n.options && !NAMES[String(n.options[0]?.value)]
function editFor(n: TreeNode, value?: string | number): TreeEdit {
  if (has.value.has(n.id)) return { act: 'drop', id: n.id }
  return { act: 'take', id: n.id, ...(value !== undefined ? { value } : {}), ...(poe2 ? { attribute: attribute.value, ...(weapon.value ? { set: weapon.value } : {}) } : {}) }
}
const free = (n: TreeNode) => n.options?.find(o => !Object.values(now.value?.own ?? {}).some(x => x.pick === o.value))?.value
function make(n: TreeNode, edit: TreeEdit) {
  const name = nameOf(n.id)
  return d.add(edit, (after, before) => {
    const p = Math.abs(after.spent - before.spent), pick = after.own?.[n.id]
    if (edit.act === 'drop') return `Tolto ${name}${p > 1 ? `, ${points(p)}` : ''}`
    if (edit.act === 'choose') return `${n.type === 'Mastery' ? `${name}: ` : ''}${pick?.lines.join(', ') ?? ''}`
    return `Preso ${pick?.name ?? name}${p > 1 ? `, ${points(p)}` : ''}${edit.set ? ` (set ${edit.set})` : ''}`
  }, weapon.value ? `Da qui questo nodo non si raggiunge con il set ${weapon.value}: keystone e gioielli valgono sempre per tutti e due.` : 'Da qui questo nodo non si raggiunge.')
}

// ---- looking at a node: what taking it or giving it back would do
const seen = shallowRef<{ id: number; edit: TreeEdit; after: TreeDraft } | null>(null)
let looking: AbortController | null = null, rest = 0
async function look(id: number | null) {
  clearTimeout(rest); looking?.abort(); seen.value = null
  const n = id && byId.value.get(id)
  if (!n || !now.value) return
  const edit = editFor(n, wants(n) ? free(n) : undefined), mine = looking = new AbortController()
  rest = window.setTimeout(async () => {
    try { const after = await d.preview(edit, mine.signal); if (mine === looking && !mine.signal.aborted) seen.value = { id: n.id, edit, after } } catch { /* another node is being looked at */ }
  }, 90)
}
onUnmounted(() => { clearTimeout(rest); looking?.abort() })
const refused = computed(() => !!seen.value?.after.skipped?.includes(d.edits.value.length))
const change = computed(() => {
  if (!seen.value || refused.value) return { add: [] as number[], drop: [] as number[] }
  const after = new Set(seen.value.after.nodes)
  return { add: seen.value.after.nodes.filter(id => !has.value.has(id)), drop: taken.value.filter(id => !after.has(id)) }
})
const cost = computed(() => (seen.value && now.value ? seen.value.after.spent - now.value.spent : 0))

// ---- the node picked: by touch, or because it asks for a choice
const picked = ref<number | null>(null)
const card = computed(() => (picked.value ? byId.value.get(picked.value) ?? null : null))
function pick(id: number, touch: boolean) {
  const n = byId.value.get(id)
  if (!n) return
  open.value = ''
  if (touch || (wants(n) || (n.options && has.value.has(id)))) { picked.value = id; void look(id); return }
  picked.value = null
  void make(n, editFor(n)).then(() => look(null))
}
function doPicked(edit: TreeEdit) { const n = card.value!; picked.value = null; void make(n, edit).then(() => look(null)) }
watch(() => d.edits.value, () => { if (picked.value) void look(picked.value) })
/** each thing the node can become, measured on the tree as it is now */
const values = useAsk(() => [picked.value, d.edits.value, b.revision.value, b.context.value], async signal => {
  const n = card.value
  if (!n?.options) return null
  const edit: TreeEdit = has.value.has(n.id) ? { act: 'choose', id: n.id } : editFor(n)
  return (await d.compare(edit, n.options.map(o => o.value), signal)).list
}, () => picked.value)
const choose = (value: string | number) => doPicked(has.value.has(card.value!.id) ? { act: 'choose', id: card.value!.id, value } : editFor(card.value!, value))
const elsewhere = (value: string | number) => card.value?.type === 'Mastery' && Object.entries(now.value?.own ?? {}).some(([id, o]) => o.pick === value && Number(id) !== card.value!.id)

// ---- search
const map = useTemplateRef('map')
// another tree of the same build: show where it is
let moved = false
const centre = () => { moved = false; void nextTick(() => map.value?.home()) }
watch(() => b.summary.value?.versions?.now.tree, () => { moved = true })
watch(now, v => { if (v && moved) centre() })
const { query, words, found, listed } = useNodeSearch(
  () => { const shown = new Set(ascendancies.value); return [...byId.value.values()].filter(n => n.type !== 'OnlyImage' && !n.type.endsWith('Start') && (!n.ascendancy || shown.has(n.ascendancy))) },
  n => ({ name: nameOf(n.id), lines: [...own(n.id)?.lines ?? n.lines ?? [], ...(wants(n) ? n.options!.flatMap(o => o.lines) : [])] }))
function show(id: number) { picked.value = id; void look(id); map.value?.bring(); map.value?.fit([id], 1) }

// ---- suggestions: on the build as it is saved, or on the changes when asked
const followed = shallowRef<TreeEdit[]>([])
watch(() => b.entry.value?.id, () => { followed.value = [] })
const behind = computed(() => JSON.stringify(followed.value) !== JSON.stringify(d.edits.value))
const deps = () => [b.revision.value, b.context.value, b.goal.value?.madeAt, !!b.target.value]
// before knowing the target gear the question would be another one, asked for nothing
const suggested = <T,>(cmd: string, params: object, signal: AbortSignal) => (b.target.value ? b.ask<T>(cmd, params, { signal }) : Promise.resolve(null))
const nodes = useAsk(() => [...deps(), distance.value, followed.value], signal => suggested<{ add: NodeResult[]; drop: NodeResult[] }>('nodes', { distance: distance.value, ...(followed.value.length ? { edits: followed.value } : {}) }, signal))
// after the nodes, which are looked at first
const anoints = useAsk(() => [...deps(), !nodes.data.value && !nodes.error.value], async signal => (nodes.data.value || nodes.error.value ? suggested<{ list: AnointResult[]; current?: string }>('anoints', {}, signal) : null))
const key = (n: NodeResult) => `${nodes.data.value?.add.includes(n) ? '+' : '-'}${n.id}`
const chosen = computed(() => [...nodes.data.value?.add ?? [], ...nodes.data.value?.drop ?? []].find(n => key(n) === open.value) ?? null)
const isAdd = computed(() => open.value.startsWith('+'))
/** the way to a suggestion, numbered on the map: it goes away while another node is being looked at */
const walk = computed(() => (chosen.value && isAdd.value && !seen.value ? [...chosen.value.steps?.map(x => x.id) ?? [], chosen.value.id] : []))
/** where the way leaves from: a node already taken, next to the first step */
const from0 = (n: NodeResult) => {
  const first = n.steps?.[0]?.id ?? n.id
  const next = tree.data.value?.links.find(([x, y]) => (x === first && has.value.has(y)) || (y === first && has.value.has(x)))
  const id = next && (next[0] === first ? next[1] : next[0])
  if (!id) return ''
  const name = nameOf(id)
  return id === start.value?.id ? 'l\'inizio dell\'albero' : name === 'Attribute' ? 'un nodo attributo che hai già' : name
}
const showWay = (n: NodeResult) => { picked.value = null; void look(null); map.value?.bring(); map.value?.fit(n.path, 1.6) }
const perDiv = (a: AnointResult) => (a.costDiv ? a.score / a.costDiv : 0)
const ranked = computed(() => (anoints.data.value?.list ?? []).filter(a => a.score > 0).sort((x, y) => (byCost.value ? perDiv(y) - perDiv(x) : y.score - x.score)).slice(0, 12))
const adds = computed(() => (nodes.data.value?.add ?? []).filter(n => !has.value.has(n.id)))
const drops = computed(() => (nodes.data.value?.drop ?? []).filter(n => has.value.has(n.id)))
/** points not spent yet; below zero when the build plans ahead of the character's level */
const spare = computed(() => (now.value ? now.value.points - now.value.used : b.summary.value!.points - b.summary.value!.passives))
const over = (n: NodeResult) => n.points - Math.max(0, spare.value)
const nodeOf = (n: NodeResult) => byId.value.get(n.id) ?? { id: n.id, name: n.name, type: n.kind, x: 0, y: 0 }
function doNode(n: NodeResult) { open.value = ''; void make(nodeOf(n), editFor(nodeOf(n))) }
async function doSwap() {
  const { a, give } = swap.value!
  for (const g of give) await make(nodeOf(g), { act: 'drop', id: g.id })
  await make(nodeOf(a), editFor(nodeOf(a)))
}
/** the path to a node must still start from a node that stays */
const reaches = (a: NodeResult, gone: Set<number>) => { const mine = new Set(taken.value.filter(id => !gone.has(id))), path = new Set(a.path); return !tree.data.value || tree.data.value.links.some(([x, y]) => (path.has(x) && mine.has(y)) || (path.has(y) && mine.has(x))) }
/** what a change is worth where it is worth less: today or with the target gear */
const least = (n: NodeResult) => Math.min(n.score, n.now?.score ?? n.score)
/** With no points to spare: the first node worth taking, paid with the ones that give least. */
const swap = computed(() => {
  // the suggestions talk about another tree
  if (behind.value) return null
  const spares = [...drops.value].sort((x, y) => least(y) / y.points - least(x) / x.points)
  for (const a of adds.value) {
    const give: NodeResult[] = [], points = () => give.reduce((n, x) => n + x.points, 0), need = a.points - Math.max(0, spare.value)
    for (const x of spares) {
      if (points() >= need) break
      if (!x.path.some(id => a.path.includes(id) || give.some(g => g.path.includes(id))) && reaches(a, new Set([...give, x].flatMap(g => g.path)))) give.push(x)
    }
    if (give.length && points() >= need && least(a) + give.reduce((n, x) => n + least(x), 0) > .5) return { a, give }
  }
  return null
})
/** the swap as a whole: effects do not simply add up */
const swapped = useAsk(() => [swap.value], async () => (swap.value ? (await b.ask<{ list: TwoWay[] }>('measure', { ...(followed.value.length ? { edits: followed.value } : {}), list: [{ alloc: swap.value.a.id, dealloc: swap.value.give.map(x => x.id) }] })).list[0] : null))

// ---- keeping the changes
const code = ref(''), copied = ref(false)
watch(() => d.edits.value, () => { code.value = '' })
const total = computed(() => (d.steps.value.length ? now.value?.total ?? null : null))
const problems = computed(() => {
  const n = now.value
  if (!n) return []
  return [
    n.used > n.points && !b.summary.value!.autoLevel ? `${points(n.used - n.points)} in più di quelli che hai al livello ${b.summary.value!.level}` : '',
    n.ascendancyUsed > n.ascendancyPoints ? `${points(n.ascendancyUsed - n.ascendancyPoints)} ascendancy di troppo` : '',
    ...(n.setUsed ?? []).map((u, i) => (u > n.setPoints! ? `${points(u - n.setPoints!)} di troppo nel set ${i + 1}` : '')),
  ].filter(Boolean)
})
async function save() {
  const n = d.steps.value.length
  await b.apply({ edits: d.edits.value }, n === 1 ? `${d.steps.value[0].text}.` : `Albero cambiato con ${n} modifiche.`)
  if (!b.error.value) d.clear()
}
const saveCopy = () => b.run(async () => {
  const made = await api<{ id: number }>('/build/copy', { id: b.entry.value!.id, edits: d.edits.value })
  d.clear()
  await api('/builds/edit', { id: made.id, active: true })
  await b.reload()
  b.said.value = 'Copia creata con l\'albero modificato: ora stai guardando quella.'
})
const copyCode = () => b.run(async () => {
  code.value = (await api<{ code: string }>('/build/code', { id: b.entry.value!.id, edits: d.edits.value })).code
  try { await navigator.clipboard.writeText(code.value); copied.value = true; setTimeout(() => { copied.value = false }, 2500) } catch { copied.value = false }
})
const ascend = (act: 'ascend' | 'second', e: Event) => {
  const value = Number((e.target as HTMLSelectElement).value), list = act === 'ascend' ? now.value!.ascendancies : now.value!.seconds
  void d.add({ act, value }, () => (value ? `Ascendancy: ${list.find(a => a.id === value)!.name}` : 'Senza seconda ascendancy'), 'Questa ascendancy non si può scegliere.')
}
// ---- only the tree of a link or of another build, tried on this one like any other change
const from = ref(''), reading = ref(false), note = ref('')
watch(() => d.steps.value.at(-1)?.edit.act, act => { if (act !== 'import') note.value = '' })
async function bring() {
  reading.value = true; note.value = ''; d.error.value = ''
  try {
    const t = await api<{ value: string; name: string; of: number }>('/build/tree-from', { id: b.entry.value!.id, text: from.value })
    let lost = 0, grown = 0, joined: TreeDraft['joined'] = []
    await d.add({ act: 'import', value: t.value, ...(poe2 ? { attribute: attribute.value } : {}) }, after => {
      lost = after.lost ?? 0; grown = after.lostGrown ?? 0; joined = after.joined ?? []
      return `Albero importato${t.name ? ` «${t.name}»` : ''}: ${after.ascendancies.find(a => a.id === after.ascendancy)?.name ?? after.class}, ${points(after.used)}`
    }, `Quell'albero non va su questa build: quasi nessun nodo esiste qui. Controlla che sia di PoE ${poe2 ? 2 : 1} e della stessa lega.`)
    if (d.error.value) return
    centre()
    from.value = ''
    note.value = [
      t.of > 1 ? `Il codice aveva ${t.of} alberi: ho preso quello attivo${t.name ? `, «${t.name}»` : ''}.` : '',
      ...joined.map(j => `Mancava un nodo di passaggio, «${j.name}»: l'ho aggiunto, o ${j.nodes} nodi restavano staccati.`),
      lost - grown ? `${lost - grown === 1 ? '1 nodo non esiste' : `${lost - grown} nodi non esistono`} nell'albero di questa build, o non si raggiunge${lost - grown === 1 ? '' : 'no'}.` : '',
      grown ? `${grown === 1 ? '1 nodo era' : `${grown} nodi erano`} su cluster jewel che qui non hai: metti prima gli stessi gioielli.` : '',
      poe2 && !t.value.startsWith('<') ? `Il link non dice gli attributi scelti né i punti dei set di armi: i nodi di attributo nuovi sono ${NAMES[attribute.value]}, gli altri punti valgono per tutti e due i set.` : '',
    ].filter(Boolean).join(' ')
  } catch (e) { d.error.value = (e as Error).message } finally { reading.value = false }
}
const onKey = (e: KeyboardEvent) => {
  if (!(e.ctrlKey || e.metaKey) || (e.target as HTMLElement).closest('input, textarea, select')) return
  const k = e.key.toLowerCase()
  if (k === 'z' && !e.shiftKey) { e.preventDefault(); d.undo() } else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); d.redo() }
}
const PANELS = [{ id: 'map', title: 'Il tuo albero', w: 8 }, { id: 'draft', title: 'Le tue modifiche', w: 4 }, { id: 'add', title: 'Punti da prendere', w: 4 }, { id: 'drop', title: 'Punti che rendono meno', w: 4 }, { id: 'anoint', title: 'Anoint sull\'amuleto', w: 4 }]
</script>

<template>
  <Board id="build-tree-2" :panels="PANELS" @keydown="onKey">
    <template #map-tools><span class="muted small nowrap" :class="{ warn: spare < 0 }">{{ now?.used ?? b.summary.value!.passives }} punti su {{ now?.points ?? b.summary.value!.points }}</span></template>
    <template #map>
      <p v-if="tree.error.value" class="notice" role="alert">{{ tree.error.value }}</p>
      <div v-else-if="tree.data.value" class="stack tight">
        <div class="bar">
          <input v-model="query" type="search" placeholder="Cerca un nodo o un effetto" aria-label="Cerca nell'albero" />
          <div v-if="poe2" class="segmented" role="group" aria-label="A cosa servono i punti che prendi"><button v-for="s in [0, 1, 2]" :key="s" :aria-pressed="weapon === s" @click="weapon = s"><i v-if="s" class="dot" :class="`s${s}`" />{{ s ? `Set ${s}` : 'Sempre' }}</button></div>
          <label v-if="poe2" class="inline small muted">Nodi attributo <select v-model="attribute"><option v-for="(t, k) in NAMES" :key="k" :value="k">{{ t }}</option></select></label>
          <span class="row hist"><button :disabled="!d.steps.value.length" @click="d.undo()">Annulla</button><button :disabled="!d.undone.value.length" @click="d.redo()">Ripeti</button></span>
        </div>
        <p v-if="!words.length && !d.steps.value.length" class="small muted">Clicca un nodo per prenderlo o toglierlo: i nodi per arrivarci si prendono da soli. Trascina per spostarti, rotella o due dita per lo zoom.</p>
        <p v-if="words.length" class="small muted hits">{{ found.length ? `${found.length} ${found.length === 1 ? 'nodo' : 'nodi'}` : 'Nessun nodo con queste parole.' }} <button v-for="n in listed" :key="n.id" class="tag" @click="show(n.id)">{{ n.name }}</button></p>
        <div class="frame"><TreeMap
          ref="map" :tree="tree.data.value" label="Albero dei talenti con i punti presi: clicca un nodo per prenderlo o toglierlo" :taken="taken" :own="now?.own" :sets="now?.sets" :grown="now?.grown" :start="start" :ascendancies="ascendancies" :found="found"
          :add="seen ? change.add : chosen && isAdd ? chosen.path : []" :drop="seen ? change.drop : chosen && !isAdd ? chosen.path : []" :walk="walk" :focus="chosen?.id ?? picked" @pick="pick" @hover="id => { if (!picked) look(id) }"
        ><template #tip="{ node }">
          <div v-if="wants(node) && !has.has(node.id)" class="small opts"><p v-for="o in node.options" :key="o.value" class="muted">{{ o.lines.join(', ') || o.name }}</p><p>Clicca per scegliere.</p></div>
          <p v-else-if="seen?.id !== node.id" class="small muted effect">Calcolo…</p>
          <div v-else-if="seen" class="small effect"><p v-if="refused" class="muted">Da qui non si raggiunge.</p><template v-else><p>{{ has.has(node.id) ? `Clicca per toglierlo${cost ? `: liberi ${points(-cost)}` : ''}` : `Clicca per prenderlo${cost ? `: ${points(cost)}` : ''}` }}</p><Chips v-if="seen.after.step" :c="seen.after.step" /></template></div>
        </template></TreeMap>
          <div v-if="card" class="cardbox" role="group" :aria-label="nameOf(card.id)">
            <div class="row spread top"><p><b>{{ nameOf(card.id) }}</b> <span class="muted small">{{ has.has(card.id) ? 'preso' : seen?.id === card.id && !refused ? points(cost) : '' }}</span></p><button class="quiet" aria-label="Chiudi" @click="picked = null; look(null)">✕</button></div>
            <p v-if="!isChoice(card) || has.has(card.id)" class="small mods"><span v-for="l in own(card.id)?.lines ?? card.lines" :key="l">{{ l }}</span></p>
            <p v-if="seen?.id !== card.id" class="muted small" role="status">Calcolo cosa cambia…</p>
            <p v-else-if="refused" class="muted small">Da qui non si raggiunge{{ weapon ? ` con il set ${weapon}` : '' }}.</p>
            <ul v-else-if="card.options" class="list"><li v-for="(o, i) in card.options" :key="o.value">
              <button class="line" :aria-pressed="own(card.id)?.pick === o.value" :disabled="elsewhere(o.value) || own(card.id)?.pick === o.value" @click="choose(o.value)"><span><span v-if="o.name && o.lines[0] !== o.name" class="block">{{ NAMES[o.name] ?? o.name }}</span><span class="small mods"><span v-for="l in o.lines" :key="l">{{ l }}</span></span><span v-if="elsewhere(o.value)" class="muted small">già preso in un'altra maestria</span><span v-else-if="own(card.id)?.pick === o.value" class="up small">scelto</span></span><Chips v-if="values.data.value?.[i] && own(card.id)?.pick !== o.value" :c="values.data.value[i] as TwoWay" /></button>
            </li></ul>
            <div v-if="seen?.id === card.id && !refused && (!card.options || has.has(card.id))" class="row"><button class="primary" @click="doPicked(editFor(card))">{{ has.has(card.id) ? `Togli${cost < -1 ? ` e libera ${points(-cost)}` : ''}` : `Prendi${cost ? ` per ${points(cost)}` : ''}` }}</button><Chips v-if="seen.after.step" :c="seen.after.step" /></div>
            <p v-if="card.type === 'Socket' && !has.has(card.id)" class="muted small">Il castone conta vuoto: il gioiello lo scegli dopo aver salvato, in Equipaggiamento.</p>
          </div>
        </div>
        <p v-if="d.error.value" class="notice" role="alert">{{ d.error.value }}</p>
        <div v-if="now && (now.ascendancies.length > 1 || now.seconds.length)" class="row asc">
          <label class="inline small muted">Ascendancy <select :value="now.ascendancy" @change="ascend('ascend', $event)"><option v-if="!now.ascendancy" :value="0">Nessuna</option><option v-for="a in now.ascendancies" :key="a.id" :value="a.id">{{ a.name }}</option></select> <span :class="{ warn: now.ascendancyUsed > now.ascendancyPoints }">{{ now.ascendancyUsed }} su {{ now.ascendancyPoints }}</span></label>
          <label v-if="now.seconds.length" class="inline small muted">Bloodline <select :value="now.second" @change="ascend('second', $event)"><option :value="0">Nessuna</option><option v-for="a in now.seconds" :key="a.id" :value="a.id">{{ a.name.replace(' Bloodline', '') }}</option></select></label>
          <span v-if="now.setUsed" class="small muted">Punti dei set d'arma: {{ now.setUsed.join(' e ') }} su {{ now.setPoints }}</span>
        </div>
      </div>
      <Wait v-else :rows="1" card>Disegno l'albero…</Wait>
    </template>

    <template #draft>
      <p v-if="d.busy.value && !d.steps.value.length" class="muted" role="status">Calcolo cosa cambia…</p>
      <p v-else-if="!d.steps.value.length" class="empty">Clicca un nodo sulla mappa per prenderlo o toglierlo: qui vedi cosa cambia. La build resta com'è finché non salvi.</p>
      <div v-else class="stack">
        <Both v-if="total" :c="total" :limit="4" :class="{ stale: d.now.loading.value || d.busy.value > 0 }" />
        <p v-if="problems.length" class="notice small">Hai speso {{ problems.join(', ') }}.</p>
        <p v-if="b.summary.value!.autoLevel && spare < 0" class="muted small">Questa build ha il livello automatico: salvando passa a quello che serve per {{ points(now!.used) }}.</p>
        <div class="row">
          <button v-if="!b.entry.value?.fromPob" class="primary" :disabled="b.busy.value || d.busy.value > 0" @click="save">Salva nella build</button>
          <button :disabled="b.busy.value || d.busy.value > 0" @click="saveCopy">Salva come copia</button>
          <button class="quiet" @click="copyCode">{{ copied ? 'Codice copiato' : 'Copia il codice' }}</button>
        </div>
        <p v-if="b.entry.value?.fromPob" class="muted small">Questa build è un file di Path of Building: salvane una copia, oppure incolla il codice in Path of Building.</p>
        <textarea v-if="code && !copied" readonly rows="3" :value="code" aria-label="Codice di Path of Building" @focus="($event.target as HTMLTextAreaElement).select()" />
        <ol class="list steps"><li v-for="(s, i) in [...d.steps.value].reverse()" :key="d.steps.value.length - i"><span>{{ s.text }}</span></li></ol>
        <div class="row"><button class="quiet" @click="d.clear()">Scarta tutto</button></div>
      </div>
      <p v-if="note" class="notice small bring" role="status">{{ note }}</p>
      <form class="stack tight bring" @submit.prevent="bring">
        <label>Importa solo l'albero <input v-model="from" spellcheck="false" autocomplete="off" :placeholder="poe2 ? 'Codice, link pobb.in o link dell\'albero' : 'Link dell\'albero, pobb.in o codice'" /></label>
        <div class="row"><button :disabled="!from.trim() || reading || d.busy.value > 0">{{ reading || (d.busy.value > 0 && from) ? 'Leggo…' : 'Provalo' }}</button></div>
        <p class="muted small"><template v-if="poe2">Va bene il codice di un'altra build: prendo solo i punti.</template><template v-else>Va bene un link dell'<a href="https://www.pathofexile.com/passive-skill-tree" target="_blank" rel="noopener noreferrer">albero ufficiale</a> o il codice di un'altra build: prendo solo i punti.</template> Equipaggiamento e gemme restano i tuoi.</p>
      </form>
    </template>

    <template #add-tools><label class="inline small muted">entro <select v-model.number="distance" aria-label="Distanza massima"><option v-for="n in [3, 5, 7, 9]" :key="n" :value="n">{{ n }} punti</option></select></label></template>
    <template #add>
      <p v-if="nodes.error.value" class="notice" role="alert">{{ nodes.error.value }}</p>
      <Wait v-else-if="!nodes.data.value">Provo i notable vicini al tuo albero…</Wait>
      <template v-else>
        <div v-if="behind" class="row spread behind"><span class="muted small">{{ d.steps.value.length ? 'Calcolati prima delle tue ultime modifiche.' : 'Calcolati con modifiche che hai scartato.' }}</span><button @click="followed = [...d.edits.value]">Ricalcola</button></div>
        <p v-if="!adds.length" class="empty">Nessun notable vicino migliora la build con questo obiettivo.</p>
        <template v-else>
          <p class="muted small">Prima chi rende di più per punto speso, percorso compreso{{ b.context.value ? ', con tutto il BiS addosso' : '' }}.</p>
          <p v-if="spare > 0 && over(adds[0]) <= 0" class="next"><b>Prossimo passo.</b> Hai {{ spare }} {{ spare === 1 ? 'punto libero' : 'punti liberi' }}: prendi {{ adds[0].name }}.</p>
          <div v-else-if="swap" class="next stack tight"><p><b>Prossimo passo.</b> {{ spare > 0 ? `Hai solo ${spare} ${spare === 1 ? 'punto libero' : 'punti liberi'}` : `Al livello ${b.summary.value!.level} non hai punti liberi` }}: questo scambio non ne chiede altri.</p>
            <ul class="list small trade"><li v-for="g in swap.give" :key="g.id"><span class="down">Lascia</span><span><b>{{ g.name }}</b> <span class="muted">{{ g.lines.join('; ') }}</span></span></li><li><span class="up">Prendi</span><span><b>{{ swap.a.name }}</b>, {{ points(swap.a.points) }} <span class="muted">{{ swap.a.lines.join('; ') }}</span></span></li></ul>
            <Both v-if="swapped.data.value" :c="swapped.data.value" :limit="3" />
            <p class="muted small">Path of Building non calcola tutto: leggi le righe che lasci e, se ti servono in gioco, tienile.</p>
            <div class="row"><button :disabled="d.busy.value > 0" @click="doSwap">Fai questo scambio</button></div></div>
          <ul class="list"><li v-for="n in adds.slice(0, 12)" :key="n.id">
            <button class="line" :aria-expanded="open === key(n)" @click="open = open === key(n) ? '' : key(n)"><span><b>{{ n.name }}</b><span class="muted small block">{{ points(n.points) }}</span></span><Chips :c="n" /></button>
          <div v-if="open === key(n)" class="stack more"><p class="small mods"><span v-for="l in n.lines" :key="l">{{ l }}</span></p><p v-if="n.cost" class="small warn">Attenzione: {{ n.cost }}.</p><p v-if="n.unknown?.length" class="muted small">Path of Building non conta: {{ n.unknown.join('; ') }}.</p>
            <div class="stack tight"><div class="row spread"><h4>Il percorso</h4><button class="small" @click="showWay(n)">Mostra sulla mappa</button></div>
              <ol class="way small"><li v-if="from0(n)" class="muted from">Parti da {{ from0(n) }}</li><li v-for="(x, i) in n.steps" :key="x.id"><span class="n">{{ i + 1 }}</span><span>{{ NAMES[x.name] ?? x.name }}<span v-if="x.lines?.length" class="muted">: {{ x.lines.join('; ') }}</span></span></li><li><span class="n">{{ (n.steps?.length ?? 0) + 1 }}</span><b>{{ n.name }}</b></li></ol></div>
            <h4>Cosa cambia, percorso compreso</h4><Both :c="n" /><p v-if="n.choices" class="muted small">Sul percorso {{ n.choices === 1 ? 'c\'è un nodo attributo, contato' : `ci sono ${n.choices} nodi attributo, contati` }} come {{ ({ Strength: 'Forza', Dexterity: 'Destrezza', Intelligence: 'Intelligenza' } as Record<string, string>)[n.attribute!] }}.</p><p v-if="n.problems.length" class="notice">{{ mend(n.problems, b.goal.value, '') }}.</p><p v-if="over(n) > 0" class="notice">Ti mancano {{ over(n) }} {{ over(n) === 1 ? 'punto' : 'punti' }}: libera qualcosa o sali di livello, altrimenti la build va oltre il tuo personaggio.</p><div class="row"><button :disabled="d.busy.value > 0" @click="doNode(n)">Prendilo</button></div></div>
          </li></ul>
        </template>
      </template>
    </template>
    <template #drop>
      <p v-if="!nodes.data.value && !nodes.error.value" class="muted" role="status">Provo a toglierli…</p>
      <p v-else-if="!drops.length" class="empty">Nessun punto di cui fare a meno senza rompere qualcosa.</p>
      <template v-else>
        <p class="muted small">Cosa perdi togliendoli. Path of Building non calcola tutto: un nodo a zero può servirti per area, durata o comodità.</p>
        <ul class="list"><li v-for="n in drops.slice(0, 8)" :key="n.id">
          <button class="line" :aria-expanded="open === key(n)" @click="open = open === key(n) ? '' : key(n)"><span><b>{{ n.name }}</b><span class="muted small block">libera {{ points(n.points) }}</span></span><Chips :c="n" /></button>
          <div v-if="open === key(n)" class="stack more"><p class="small mods"><span v-for="l in n.lines" :key="l">{{ l }}</span></p><Both :c="n" /><div class="row"><button :disabled="d.busy.value > 0" @click="doNode(n)">Toglilo</button></div></div>
        </li></ul>
      </template>
    </template>
    <template #anoint-tools><label class="inline small muted"><input v-model="byCost" type="checkbox" /> Resa a divine</label></template>
    <template #anoint>
      <p v-if="anoints.error.value" class="muted">{{ anoints.error.value }}</p>
      <p v-else-if="!anoints.data.value" class="muted" role="status">Provo tutti gli anoint…</p>
      <template v-else-if="anoints.data.value">
        <p v-if="anoints.data.value.current" class="muted small">{{ b.context.value ? 'L\'amuleto del BiS ha' : 'Ora hai' }} {{ anoints.data.value.current }}: i valori sono il guadagno sostituendolo{{ b.context.value ? ', con tutto il BiS addosso' : '' }}.</p>
        <p v-if="!ranked.length" class="empty">{{ b.context.value ? 'Nessun anoint fa meglio di quello del BiS.' : 'Nessun anoint migliora quello che hai.' }}</p>
        <ul class="list"><li v-for="a in ranked" :key="a.id">
          <button class="line" :aria-expanded="open === `a${a.id}`" @click="open = open === `a${a.id}` ? '' : `a${a.id}`"><span><b>{{ a.name }}</b><span class="muted small block">{{ a.recipe.join(', ') }}<template v-if="a.costDiv != null">: {{ num(a.costDiv) }} div</template></span></span><Chips :c="a" /></button>
          <div v-if="open === `a${a.id}`" class="stack more"><p class="small mods"><span v-for="l in a.lines" :key="l">{{ l }}</span></p><Both :c="a" /><div v-if="!b.entry.value?.fromPob" class="row"><button :disabled="b.busy.value" @click="b.apply({ anoint: a.name }, `Anoint cambiato in ${a.name}.`)">Mettilo nella build</button></div></div>
        </li></ul>
      </template>
    </template>
  </Board>
</template>
<style scoped>
.way { display: grid; gap: .25rem; padding: 0; margin: 0; list-style: none; } .way li { display: grid; grid-template-columns: 1.5rem minmax(0, 1fr); gap: .5rem; align-items: start; border: 0; } .way .from { display: block; } .way .n { display: grid; place-items: center; width: 1.35rem; height: 1.35rem; border-radius: 50%; background: var(--series-1); color: var(--sunk); font-weight: 700; font-size: .78rem; }
.trade li { display: grid; grid-template-columns: 3.4rem minmax(0, 1fr); padding: .2rem 0; }
.more { padding: .4rem .35rem 1rem; }
.next { margin: .6rem 0; padding: .6rem .8rem; border-radius: 8px; background: color-mix(in srgb, var(--accent) 9%, transparent); border: 1px solid color-mix(in srgb, var(--accent) 30%, transparent); }
.bring { margin-top: 1rem; } form.bring { padding-top: .8rem; border-top: 1px solid var(--line); }
.steps li { padding: .35rem 0; font-size: .9rem; } .behind { margin-bottom: .5rem; } .stale { opacity: .55; transition: opacity .15s; } .asc { gap: .4rem 1.2rem; }
</style>
<style scoped src="../ui/tree.css"></style>
