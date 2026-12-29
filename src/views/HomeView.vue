<script setup lang="ts">
import { computed, onActivated, ref, shallowRef } from 'vue'
import type { AppState, DiaryEntry, Game, GameState, Market, Strategy } from '../../shared/types.ts'
import Hero from '../build/Hero.vue'
import { createBuild, provideBuild, tierName } from '../build/store.ts'
import { api, change, farmStats, num, pct, tone, when } from '../lib.ts'
import Art from '../ui/Art.vue'
import Board from '../ui/Board.vue'
import Impact from '../ui/Impact.vue'
import { priceOf } from '../ui/request.ts'
import { stars } from '../stars.ts'
import { afterStep, itemName, slotName, weaknesses } from '../why.ts'

const props = defineProps<{ game: Game; state: GameState; app: AppState }>()
const b = createBuild(props.game, () => props.state)
provideBuild(b)
const market = shallowRef<Market | null>(null), strategies = ref<Strategy[]>([]), diary = ref<DiaryEntry[]>([])
/** Runs when the page opens and every time it is shown again. */
onActivated(() => {
  void b.run(async () => { await b.reload(); if (b.entry.value) diary.value = await api<DiaryEntry[]>(`/diary?id=${b.entry.value.id}`) })
  api<Market>(`/market?game=${props.game}`).then(m => { market.value = m }, () => {})
  api<Strategy[]>(`/strategies?game=${props.game}`).then(s => { strategies.value = s }, () => {})
})
const step = computed(() => b.path.value?.steps[0] ?? null)
const weak = computed(() => (b.summary.value ? weaknesses(b.summary.value.profile).filter(w => w.level !== 'muted').slice(0, 4) : []))
/** The favourites come first, whatever they do. Larger jumps come from a first price made by a handful of trades. */
const movers = computed(() => {
  const m = market.value
  if (!m) return []
  const mine = m.rows.filter(r => stars(props.game).has(r.id))
  return [...mine, ...moving(m).filter(r => !mine.includes(r))].slice(0, Math.max(8, Math.min(mine.length, 12)))
})
const moving = (m: Market) => m.rows.filter(r => r.flow >= (m.divPrice ?? 0) * 2 && r.ch1Div !== null && r.ch1Div > -.8 && r.ch1Div < 2).sort((x, y) => Math.abs(y.ch1Div!) - Math.abs(x.ch1Div!)).slice(0, 8)
const top = computed(() => strategies.value.filter(s => !s.archived).map(s => ({ s, st: farmStats(s.sessions, props.state.config.current) })).filter(x => x.st).sort((x, y) => y.st!.perHour - x.st!.perHour).slice(0, 4))
const best = computed(() => Math.max(.001, ...top.value.map(x => Math.abs(x.st!.perHour))))
const PANELS = [{ id: 'build', title: 'La tua build', w: 4 }, { id: 'next', title: 'Prossimo upgrade', w: 4 }, { id: 'market', title: 'Si muove il mercato', w: 4 }, { id: 'weak', title: 'Punti deboli', w: 4 }, { id: 'farming', title: 'Cosa ti rende di più', w: 4 }, { id: 'diary', title: 'Ultimi cambi', w: 4 }]
</script>

<template>
  <Board id="home" :panels="PANELS">
    <template #build>
      <div v-if="b.summary.value" class="stack"><Hero compact /><a :href="`#${game}/build`">Apri la build</a></div>
      <p v-else-if="b.busy.value" class="muted" role="status">Path of Building sta calcolando la build…</p>
      <p v-else-if="b.error.value" class="notice">{{ b.error.value }}</p>
      <div v-else class="empty"><p>Importa la tua build: da qui l'hub ricava BiS, upgrade e crafting.</p><p class="gap"><a class="button primary" :href="`#${game}/build`">Importa una build</a></p></div>
    </template>
    <template #next>
      <div v-if="step && b.path.value" class="stack">
        <div class="row"><Art :game="game" :name="step.item.name" :base="step.item.base" :rarity="step.item.rarity" :size="58" /><div><p class="muted small">{{ slotName(step.slot, step.item) }}, spesa «{{ tierName(b.tier.value) }}»</p><p class="name big" :class="`r-${step.item.rarity}`">{{ itemName(step.item) }}</p></div></div>
        <Impact :c="step" :limit="3" />
        <p class="small">{{ afterStep(b.path.value, 0) }}</p>
        <a :href="`#${game}/build/upgrade`">Vedi tutti i {{ b.path.value.steps.length }} passi</a>
      </div>
      <p v-else-if="b.goal.value" class="empty">{{ b.path.value ? 'Sei già al BiS per questa spesa.' : 'Metto in ordine i pezzi…' }}</p>
      <div v-else class="empty"><p>Calcola il BiS della build per sapere cosa cambiare per primo e perché.</p><p v-if="b.entry.value" class="gap"><a class="button" :href="`#${game}/build/upgrade`">Vai agli upgrade</a></p></div>
    </template>
    <template #market>
      <ul v-if="movers.length" class="list lines"><li v-for="r in movers" :key="r.id"><Art :game="game" :name="r.name" :size="28" /><span><a class="plain" :href="`#${game}/mercato`" @click="priceOf = { game, id: r.id }">{{ r.name }}</a><span class="muted small block">{{ num(r.priceDiv >= 1 ? r.priceDiv : r.price) }} {{ r.priceDiv >= 1 ? 'div' : state.config.base.label }}</span></span><b class="num" :class="tone(r.ch1Div)">{{ pct(r.ch1Div) }}</b></li></ul>
      <p v-else class="empty">Ancora nessun prezzo.</p>
      <p class="muted small gap">Variazione in divine nelle ultime 24 ore, {{ stars(game).size ? 'prima i tuoi preferiti, poi' : 'tra' }} gli item più scambiati. <a :href="`#${game}/mercato`">Tutto il mercato</a></p>
    </template>
    <template #weak>
      <ul v-if="weak.length" class="list weak"><li v-for="w in weak" :key="w.title" :class="w.level"><h3>{{ w.title }}</h3><p class="muted small">{{ w.text }}</p></li></ul>
      <p v-else class="empty">{{ b.summary.value ? 'Nessun punto debole evidente.' : 'Compaiono con la build.' }}</p>
    </template>
    <template #farming>
      <ul v-if="top.length" class="list farm"><li v-for="{ s, st } in top" :key="s.id"><span>{{ s.name }}<span class="meter"><i :style="{ width: `${(Math.max(0, st!.perHour) / best) * 100}%` }" /></span></span><b class="num">{{ num(st!.perHour) }} <span class="muted small">div/ora</span></b></li></ul>
      <p v-else class="empty">Registra le sessioni di farming per sapere quale strategia ti rende davvero.</p>
      <p class="gap"><a :href="`#${game}/farming`">Vai al farming</a></p>
    </template>
    <template #diary>
      <ul v-if="diary.length" class="list lines"><li v-for="d in diary.slice(0, 5)" :key="d.id" class="one"><span>{{ d.title }}<span class="muted small block">{{ when(d.at) }}</span></span></li></ul>
      <p v-else class="empty">Il diario parte con la prima build.</p>
      <p v-if="diary.length > 1 && Math.abs(diary[0].profile.DPS / diary[diary.length - 1].profile.DPS - 1) >= .005" class="small gap">Danno dall'inizio: <b :class="tone(diary[0].profile.DPS - diary[diary.length - 1].profile.DPS)">{{ change((diary[0].profile.DPS / diary[diary.length - 1].profile.DPS - 1) * 100) }}</b></p>
      <p v-if="diary.length" class="gap"><a :href="`#${game}/build/diario`">Apri il diario</a></p>
    </template>
  </Board>
</template>

<style scoped>
.big { font-size: 1.35rem; } .gap { margin-top: .7rem; }
.lines li { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: .6rem; padding: .4rem 0; border-top: 1px solid var(--line); } .lines li:first-child { border: 0; } .lines .one { grid-template-columns: minmax(0, 1fr); }
.weak li { padding: .5rem 0 .5rem .9rem; border-left: 3px solid var(--line-strong); color: inherit; } .weak li + li { margin-top: .6rem; } .weak .down { border-color: var(--down); } .weak .warn { border-color: var(--warn); }
.farm li { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 1rem; padding: .5rem 0; border-top: 1px solid var(--line); } .farm li:first-child { border: 0; } .farm .meter { margin-top: .3rem; }
.plain { color: inherit; text-decoration: none; } .plain:hover { text-decoration: underline; }
</style>
