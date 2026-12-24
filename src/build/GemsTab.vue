<script setup lang="ts">
import { computed, ref } from 'vue'
import type { SupportResult } from '../../shared/types.ts'
import { change, tone } from '../lib.ts'
import Art from '../ui/Art.vue'
import Board from '../ui/Board.vue'
import Both from '../ui/Both.vue'
import Chips from '../ui/Chips.vue'
import { mend } from '../why.ts'
import TradeLink from '../ui/TradeLink.vue'
import Wait from '../ui/Wait.vue'
import { useAsk, useBuild } from './store.ts'

const b = useBuild()
const open = ref('')
const s = useAsk(() => [b.revision.value, b.context.value, b.goal.value?.madeAt], signal => b.ask<{ add: SupportResult[]; swap: SupportResult[]; present: SupportResult[]; links: number }>('supports', {}, { signal }))
const main = computed(() => b.summary.value!.mainGroup)
const pick = (name: string) => ({ name, level: 20, quality: b.game === 'poe1' ? 20 : 0, on: true })
const tryGem = (x: SupportResult) => (x.replaces ? b.trial.swapGem(main.value, x.replaces, pick(x.name)) : b.trial.setGems(main.value, [...b.trial.gemsOf(main.value), pick(x.name)]))
const trying = (x: SupportResult) => b.trial.gemsOf(main.value).some(g => g.name === x.name)
const groups = computed(() => (b.summary.value?.groups ?? []).filter(g => g.gems.length))
const most = computed(() => Math.max(1, ...(s.data.value?.present ?? []).map(p => Math.abs(p.dps) + Math.abs(p.ehp))))
const PANELS = [{ id: 'swap', title: 'Support da cambiare', w: 7 }, { id: 'worth', title: 'Quanto vale ogni support', w: 5 }, { id: 'groups', title: 'Le tue abilità', w: 12 }]
</script>

<template>
  <Board id="build-gems" :panels="PANELS">
    <template #swap>
      <p v-if="s.error.value" class="notice" role="alert">{{ s.error.value }}</p>
      <Wait v-else-if="s.loading.value && !s.data.value" art :rows="6">Provo tutte le support compatibili con {{ b.summary.value?.skill }}…</Wait>
      <template v-else-if="s.data.value">
        <p class="muted small">Su {{ b.summary.value?.skill }}. Path of Building dà per vere le condizioni impostate nella build: leggi cosa chiede la support e controlla che succeda davvero mentre giochi.</p>
        <p v-if="!s.data.value.swap.length" class="empty">Nessuna sostituzione migliora il gruppo.</p>
        <ul class="list"><li v-for="x in s.data.value.swap.slice(0, 10)" :key="x.name">
          <button class="line" :aria-expanded="open === x.name" @click="open = open === x.name ? '' : x.name"><Art :game="b.game" :name="x.name" :size="36" /><span><b>{{ x.name }}</b><span class="muted small block">al posto di {{ x.replaces }}</span></span><Chips :c="x" /></button>
          <div v-if="open === x.name" class="stack more"><p v-if="x.about" class="small mods">{{ x.about }}</p><Both :c="x" /><p v-if="x.problems.length" class="notice">{{ mend(x.problems, b.goal.value, '') }}.</p><div class="row"><button :disabled="trying(x)" @click="tryGem(x)">{{ trying(x) ? 'In prova' : 'Provala' }}</button><TradeLink :game="b.game" :league="b.state().config.current" :gem="{ name: x.name, support: true }" /><button v-if="!b.entry.value?.fromPob" class="quiet" :disabled="b.busy.value" @click="b.apply({ gem: { name: x.name, replaces: x.replaces } }, `${x.name} è al posto di ${x.replaces}.`)">Cambiala nella build</button></div></div>
        </li></ul>
        <details v-if="s.data.value.links < 6 && s.data.value.add.length" class="extra"><summary>Con un collegamento in più</summary><ul class="list"><li v-for="x in s.data.value.add.slice(0, 6)" :key="x.name" class="line"><Art :game="b.game" :name="x.name" :size="32" /><span>{{ x.name }}</span><span class="row"><Chips :c="x" /><button class="small" :disabled="trying(x)" @click="tryGem(x)">Provala</button></span></li></ul></details>
      </template>
    </template>
    <template #worth>
      <p class="muted small">Cosa perdi togliendola.</p>
      <ul class="list"><li v-for="x in s.data.value?.present" :key="x.name" class="worth"><Art :game="b.game" :name="x.name" :size="32" /><span>{{ x.name }}<span class="meter"><i :style="{ width: `${((Math.abs(x.dps) + Math.abs(x.ehp)) / most) * 100}%` }" /></span></span><span class="num small"><span :class="tone(x.dps)">{{ change(x.dps) }}</span> danno<br /><span :class="tone(x.ehp)">{{ change(x.ehp) }}</span> soprav.</span></li></ul>
    </template>
    <template #groups-tools><a class="small" :href="`#${b.game}/build/prova`">Cambiale nella pagina Prova</a></template>
    <template #groups>
      <div class="groups"><section v-for="g in groups" :key="g.index" :class="{ off: !g.on, main: g.index === b.summary.value?.mainGroup }">
        <div v-for="(x, i) in g.gems" :key="i" class="gem" :class="{ support: x.support, off: !x.on }" :title="x.about"><Art :game="b.game" :name="x.name" :size="x.support ? 28 : 42" /><span><span :class="{ strong: !x.support }">{{ x.name }}</span><span v-if="!x.support" class="muted small block">livello {{ x.level }}<template v-if="x.quality">, qualità {{ x.quality }}%</template></span></span></div>
        <span v-if="g.index === b.summary.value?.mainGroup" class="tag">principale</span><span v-else-if="!g.on" class="tag">spenta</span>
      </section></div>
    </template>
  </Board>
</template>

<style scoped>
.list > li { border-top: 1px solid var(--line); } .line { width: 100%; display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: .7rem; text-align: left; white-space: normal; background: none; border: 0; border-radius: 6px; padding: .45rem .35rem; }
button.line:hover, .line[aria-expanded='true'] { background: var(--raised); } .more { padding: .4rem .35rem 1rem; } .mods { color: #a9b4f5; } .extra { margin-top: .8rem; }
.worth { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: .7rem; padding: .45rem 0; } .worth .meter { margin-top: .3rem; }
.groups { display: grid; grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr)); gap: .8rem; } .groups section { position: relative; display: grid; gap: .35rem; align-content: start; padding: .8rem; border: 1px solid var(--line); border-radius: 9px; background: var(--sunk); } .groups .main { border-color: var(--accent); }
.gem { display: flex; align-items: center; gap: .6rem; } .gem.support { padding-left: .5rem; font-size: .9rem; color: var(--muted); } .strong { font-weight: 600; } .off { opacity: .5; } .groups .tag { position: absolute; top: .6rem; right: .6rem; }
</style>
