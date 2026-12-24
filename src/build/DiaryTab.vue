<script setup lang="ts">
import { computed, ref } from 'vue'
import type { DiaryChange, DiaryEntry } from '../../shared/types.ts'
import LineChart from '../LineChart.vue'
import { api, change, short, tone, when } from '../lib.ts'
import Board from '../ui/Board.vue'
import { STATS, effects, show, slotName } from '../why.ts'
import { useAsk, useBuild } from './store.ts'

const b = useBuild()
const diary = useAsk(() => [b.revision.value, b.said.value], () => (b.entry.value ? api<DiaryEntry[]>(`/diary?id=${b.entry.value.id}`) : Promise.resolve(null)))
const list = computed(() => diary.data.value ?? [])
const old = computed(() => [...list.value].reverse())
const metric = ref('DPS')
const METRICS = ['DPS', 'TotalEHP', 'PhysicalMaximumHitTaken', 'Life', 'EnergyShield', 'ChaosResist', 'EffectiveMovementSpeedMod']
const points = computed(() => old.value.map((d, i) => ({ x: i, y: d.profile[metric.value] ?? 0 })))
/** What moved between an entry and the one before it. */
const moved = (i: number) => {
  const now = list.value[i].profile, was = list.value[i + 1]?.profile
  if (!was) return null
  const diff = Object.keys(STATS).filter(k => k in now && k in was && Math.abs(now[k] - was[k]) > 0.004 * Math.max(1, Math.min(100, Math.abs(was[k])))).map(k => ({ k, a: was[k], b: now[k] }))
  const l = effects(diff)
  return { dps: was.DPS ? (now.DPS / was.DPS - 1) * 100 : 0, ehp: was.TotalEHP ? (now.TotalEHP / was.TotalEHP - 1) * 100 : 0, good: l.filter(e => e.good).slice(0, 4), bad: l.filter(e => !e.good).slice(0, 4) }
}
const KIND: Record<DiaryEntry['kind'], string> = { inizio: 'inizio', modifica: 'modifica', item: 'item', gemme: 'gemme', albero: 'albero', versione: 'versione', ripristino: 'ritorno' }
const what = (c: DiaryChange) => (c.kind === 'item' ? slotName(c.slot!, c.base ? { base: c.base } : null) : c.kind === 'gemme' ? `Gemme di ${c.slot}` : c.kind === 'albero' ? 'Albero' : c.kind === 'livello' ? 'Livello' : 'Abilità principale')
const reload = async () => { diary.data.value = await api<DiaryEntry[]>(`/diary?id=${b.entry.value!.id}`) }
const note = (d: DiaryEntry, v: string) => b.run(async () => { await api('/diary', { id: d.id, note: v }); await reload() })
const restore = (d: DiaryEntry) => { if (confirm(`Riportare la build a «${d.title}» del ${when(d.at)}? La versione attuale resta nel diario.`)) void b.run(async () => { await api('/diary/restore', { id: d.id }); await b.reload(); b.said.value = 'Build riportata indietro. Il ritorno è nel diario.' }) }
const copied = ref(0)
const copy = (d: DiaryEntry) => b.run(async () => { const { code } = await api<{ code: string }>(`/diary/code?id=${d.id}`); await navigator.clipboard.writeText(code); copied.value = d.id })
const first = computed(() => old.value[0]), latest = computed(() => list.value[0])
const PANELS = [{ id: 'log', title: 'Cosa è cambiato', w: 7 }, { id: 'trend', title: 'Come è cresciuta', w: 5 }]
</script>

<template>
  <Board id="build-diary" :panels="PANELS">
    <template #log>
      <p v-if="diary.error.value" class="notice" role="alert">{{ diary.error.value }}</p>
      <p v-else-if="diary.loading.value && !list.length" class="muted" role="status">Leggo il diario…</p>
      <template v-else>
        <p class="muted small">{{ b.entry.value?.fromPob ? 'Ogni volta che salvi la build in Path of Building, il diario scrive cosa è cambiato.' : 'Ogni cambio fatto qui finisce nel diario. Se giochi e cambi pezzi in Path of Building, usa «Aggiorna da un codice» in alto.' }}</p>
        <ol class="list log">
          <li v-for="(d, i) in list" :key="d.id">
            <div class="row spread"><div><h3>{{ d.title }}</h3><p class="muted small">{{ when(d.at) }}, livello {{ d.level }}</p></div><span class="tag">{{ KIND[d.kind] }}</span></div>
            <template v-if="moved(i)">
              <div class="row"><span class="tag" :class="tone(moved(i)!.dps)">{{ change(moved(i)!.dps) }} danno</span><span class="tag" :class="tone(moved(i)!.ehp)">{{ change(moved(i)!.ehp) }} soprav.</span>
                <span v-for="e in moved(i)!.good" :key="e.k" class="small"><span class="up" aria-hidden="true">▲</span> {{ e.label }} {{ e.a }} → {{ e.b }}</span><span v-for="e in moved(i)!.bad" :key="e.k" class="small"><span class="down" aria-hidden="true">▼</span> {{ e.label }} {{ e.a }} → {{ e.b }}</span></div>
            </template>
            <details v-if="d.changes.length"><summary class="small">Dettagli</summary>
              <div v-for="(c, j) in d.changes" :key="j" class="ch"><b class="small">{{ what(c) }}</b><p v-if="c.kind !== 'gemme'" class="small">{{ c.from ?? 'vuoto' }} → <span :class="c.rarity && `r-${c.rarity}`">{{ c.to ?? 'vuoto' }}</span><template v-if="c.kind === 'albero'"> punti</template></p>
                <p v-for="l in c.got" :key="`+${l}`" class="small"><span class="up">+</span> {{ l }}</p><p v-for="l in c.lost" :key="`-${l}`" class="small muted"><span class="down">−</span> {{ l }}</p></div>
            </details>
            <input class="note" :value="d.note" placeholder="Scrivi una nota: com'è andata in mappa, quanto hai speso…" :aria-label="`Nota su ${d.title}`" maxlength="2000" @change="note(d, ($event.target as HTMLInputElement).value)" />
            <div class="row"><button v-if="i && !b.entry.value?.fromPob" class="quiet small" :disabled="b.busy.value" @click="restore(d)">Torna a questa versione</button><button class="quiet small" @click="copy(d)">{{ copied === d.id ? 'Codice copiato' : 'Copia il codice PoB' }}</button></div>
          </li>
        </ol>
      </template>
    </template>
    <template #trend-tools><select v-model="metric" aria-label="Quale numero"><option v-for="m in METRICS" :key="m" :value="m">{{ STATS[m].t }}</option></select></template>
    <template #trend>
      <p v-if="list.length < 2" class="empty">Il grafico parte dal primo cambio.</p>
      <template v-else>
        <LineChart :lines="[{ key: metric, label: STATS[metric].t, role: 'main', points }]" :min-x="0" :max-x="old.length - 1" :height="220" :x-label="x => `${when(old[x].at)}: ${old[x].title}`" :x-ticks="[{ x: 0, t: 'Inizio' }, { x: old.length - 1, t: 'Oggi' }]" :format="n => show(metric, n)" :title="`${STATS[metric].t} nel tempo`" dots />
        <table><thead><tr><th>Dall'inizio</th><th class="num">Prima</th><th class="num">Oggi</th></tr></thead><tbody><tr v-for="m in METRICS" :key="m"><td>{{ STATS[m].t }}</td><td class="num muted">{{ show(m, first.profile[m] ?? 0) }}</td><td class="num">{{ show(m, latest.profile[m] ?? 0) }}</td></tr></tbody></table>
        <p class="muted small">Danno: da {{ short(first.profile.DPS) }} a {{ short(latest.profile.DPS) }}.</p>
      </template>
    </template>
  </Board>
</template>

<style scoped>
.log { margin-top: .8rem; } .log > li { position: relative; display: grid; gap: .5rem; padding: 0 0 1.3rem 1.3rem; border-left: 2px solid var(--line); margin-left: .35rem; }
.log > li::before { content: ''; position: absolute; left: -7px; top: .35rem; width: 12px; height: 12px; border-radius: 50%; background: var(--surface); border: 2px solid var(--line-strong); } .log > li:first-child::before { border-color: var(--accent); background: var(--accent); }
.ch { padding: .4rem 0; border-top: 1px solid var(--line); } .note { width: 100%; font-size: .9rem; background: none; border-color: transparent; padding-inline: .5rem; } .note:hover, .note:focus { background: var(--sunk); border-color: var(--line-strong); }
</style>
