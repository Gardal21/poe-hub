<script setup lang="ts">
import { computed } from 'vue'
import type { Version } from '../../shared/types.ts'
import { api } from '../lib.ts'
import { useBuild } from './store.ts'

/** Codes from a guide often carry several trees, each with its gear and gems: this chooses the ones to look at. */
const b = useBuild(), v = computed(() => b.summary.value?.versions)
const PARTS = [{ id: 'tree', t: 'Albero' }, { id: 'items', t: 'Equipaggiamento' }, { id: 'gems', t: 'Gemme' }] as const
type Part = typeof PARTS[number]['id']
const parts = computed(() => PARTS.filter(p => (v.value?.[p.id].length ?? 0) > 1))
const leagues = computed(() => new Set(v.value?.tree.map(x => x.tree)).size > 1)
const label = (p: Part, x: Version) => (p === 'tree' ? `${x.name}, ${x.nodes} nodi${leagues.value && x.tree ? `, ${x.tree}` : ''}` : x.name)
const nameOf = (p: Part, id: number) => v.value![p].find(x => x.id === id)?.name ?? ''

const apart = computed(() => v.value?.apart?.map(p => (p === 'items' ? 'l\'equipaggiamento' : 'le gemme')).join(' e ') ?? '')
async function choose(p: Part, e?: Event) {
  const el = e?.target as HTMLSelectElement | undefined, id = el ? Number(el.value) : v.value!.now[p], name = nameOf(p, id), draft = !!el && p === 'tree' && b.draft.steps.value.length > 0, trial = b.trial.size.value > 0
  const lost = [draft ? 'le modifiche all\'albero' : '', trial ? 'quello che hai nella scheda Prova' : ''].filter(Boolean).join(' e ')
  if (lost && !confirm(`Cambiando versione perdi ${lost}, che non hai salvato. Continuare?`)) { if (el) el.value = String(v.value!.now[p]); return }
  b.said.value = ''
  await b.run(async () => {
    const { followed } = await api<{ followed: string[] }>('/builds/version', { id: b.entry.value!.id, [p]: id })
    if (draft) b.draft.clear()
    if (trial) b.trial.clear()
    await b.reload()
    const with_ = [followed.includes('items') ? 'l\'equipaggiamento' : '', followed.includes('gems') ? 'le gemme' : ''].filter(Boolean).join(' e ')
    b.said.value = p !== 'tree' ? `Ora usi ${p === 'items' ? 'l\'equipaggiamento' : 'le gemme'} «${name}».`
      : `Ora vedi l'albero «${name}»${with_ ? `, con ${with_} che gli corrispondono` : parts.value.length > 1 ? '. Equipaggiamento e gemme sono quelli di prima: se serve, cambiali qui accanto' : ''}.`
  })
  // refused: back to the one in use
  if (b.error.value && el) el.value = String(v.value!.now[p])
}
</script>

<template>
  <div v-if="v" class="card versions" role="group" aria-label="Versioni della build">
    <label v-for="p in parts" :key="p.id" class="inline"><span class="muted small">{{ p.t }}</span><select :value="v.now[p.id]" :disabled="b.busy.value" @change="choose(p.id, $event)"><option v-for="x in v[p.id]" :key="x.id" :value="x.id">{{ label(p.id, x) }}</option></select></label>
    <p v-if="apart && !b.busy.value" class="small row"><span class="muted">Per questo albero il codice ha {{ v.apart!.length > 1 ? 'altro equipaggiamento e altre gemme' : v.apart![0] === 'items' ? 'altro equipaggiamento' : 'altre gemme' }}.</span><button @click="choose('tree')">Usa {{ apart }} dell'albero</button></p>
    <span v-if="b.busy.value" class="muted small" role="status">Calcolo…</span>
  </div>
</template>

<style scoped>
.versions { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem 1.4rem; padding: .6rem 1rem; } .versions label { min-width: 0; } .versions select { min-width: 0; max-width: 22rem; }
@media (max-width: 760px) { .versions label { width: 100%; display: grid; grid-template-columns: 8rem minmax(0, 1fr); } .versions select { width: 100%; } }
</style>
