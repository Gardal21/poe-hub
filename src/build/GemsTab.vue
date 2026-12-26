<script setup lang="ts">
import { computed, ref } from 'vue'
import type { BuildSummary, SkippedSupport, SupportResult, WornGem } from '../../shared/types.ts'
import { change, tone } from '../lib.ts'
import Art from '../ui/Art.vue'
import Board from '../ui/Board.vue'
import Both from '../ui/Both.vue'
import Chips from '../ui/Chips.vue'
import GemCard from '../ui/GemCard.vue'
import { mend, setName } from '../why.ts'
import TradeLink from '../ui/TradeLink.vue'
import Wait from '../ui/Wait.vue'
import { useAsk, useBuild } from './store.ts'

type Supports = { add: SupportResult[]; swap: SupportResult[]; present: SupportResult[]; skip: SkippedSupport[]; useful: SupportResult[]; links: number }
const b = useBuild()
const open = ref('')
const toggle = (k: string) => { open.value = open.value === k ? '' : k }
const s = useAsk(() => [b.revision.value, b.context.value, b.goal.value?.madeAt], signal => b.ask<Supports>('supports', {}, { signal }))
const skill = computed(() => b.summary.value?.skill ?? ''), plan = computed(() => b.summary.value?.plan)
const main = computed(() => b.summary.value!.mainGroup)
const mainGems = computed(() => b.summary.value?.groups.find(g => g.index === main.value)?.gems ?? [])
const pick = (name: string) => ({ name, level: 20, quality: b.game === 'poe1' ? 20 : 0, on: true })
const tryGem = (x: SupportResult, replaces = x.replaces) => (replaces ? b.trial.swapGem(main.value, replaces, pick(x.name)) : b.trial.setGems(main.value, [...b.trial.gemsOf(main.value), pick(x.name)]))
const trying = (x: SupportResult) => b.trial.gemsOf(main.value).some(g => g.name === x.name)

/** the main skill first, then what the items give, last what is switched off */
type Group = BuildSummary['groups'][number]
const rank = (g: Group) => (g.index === main.value ? 0 : !g.on ? 3 : g.gems.some(x => x.role === 'detonator') ? 1 : 2)
const groups = computed(() => (b.summary.value?.groups ?? []).filter(g => g.gems.length).sort((x, y) => rank(x) - rank(y) || x.index - y.index))
const part = computed(() => (plan.value?.part ? plan.value.parts?.[plan.value.part - 1]?.name : undefined))
const ROLE: Record<NonNullable<WornGem['role']>, string> = {
  main: 'È l\'abilità con cui fai danno.', detonator: '', curse: 'Maledice i nemici: prendono più danno o ne fanno meno.', move: 'Serve per spostarti.', meta: 'Fa partire da sola le abilità che contiene.',
  minion: 'Evoca chi combatte al posto tuo.', guard: 'Ti protegge per qualche istante.', warcry: 'Potenzia le abilità che usi dopo.', buff: 'Resta attiva: ti dà un bonus continuo.', other: 'Un\'abilità in più, accanto a quella principale.',
}
const roleOf = (x: WornGem) => (x.role === 'detonator' ? `Fa esplodere ${plan.value?.skill}: senza, la build non fa danno.` : x.role ? ROLE[x.role] : '')
/** The game tells which skills are socketed, not which are on: those that reserve Spirit can be switched off here. */
const canSwitch = (x: WornGem, g: Group) => !x.support && (x.spirit || !x.on) && g.index !== main.value && g.source !== 'Item' && !b.entry.value?.fromPob
const flip = (g: Group, i: number) => b.apply({ groups: [{ index: g.index, gems: b.trial.own(g.index).map((x, at) => (at === i ? { ...x, on: !x.on } : x)) }] }, `${g.gems[i].name} è ${g.gems[i].on ? 'spenta' : 'accesa'} nella build.`)
const worth = (x: WornGem, g: Group) => (g.index === main.value && x.support ? s.data.value?.present.find(p => p.name === x.name) : undefined)
/** what the build loses without it, said the other way round: what it is giving */
const lost = (p: SupportResult) => (Math.abs(p.dps) >= .5 ? `${change(p.dps)} danno` : Math.abs(p.ehp) >= .5 ? `${change(p.ehp)} soprav.` : 'non cambia i numeri')
/** the support that gives least: what a useful one would take the place of */
const weakest = computed(() => s.data.value?.present[0]?.name)
const now = (name?: string) => mainGems.value.find(x => x.name === name)
const PANELS = [{ id: 'worn', title: 'Le gemme che hai', w: 6 }, { id: 'swap', title: 'Support da cambiare', w: 6 }, { id: 'useful', title: 'Utili anche senza più danno', w: 6 }, { id: 'skip', title: 'Buone sulla carta, non per te', w: 6 }]
</script>

<template>
  <Board id="build-gems-2" :panels="PANELS">
    <template #worn-tools><a class="small" :href="`#${b.game}/build/prova`">Cambiale nella pagina Prova</a></template>
    <template #worn>
      <div class="stack">
        <p class="muted small">Apri una gemma per vedere cosa fa al livello che hai{{ s.data.value ? ' e cosa perdi senza' : '' }}.</p>
        <section v-for="g in groups" :key="g.index" class="group" :class="{ off: !g.on, main: g.index === main }">
          <ul class="list"><li v-for="(x, i) in g.gems" :key="i" :class="{ dim: !x.on }">
            <button class="line gem" :class="{ support: x.support }" :aria-expanded="open === `w${g.index}/${i}`" @click="toggle(`w${g.index}/${i}`)">
              <Art :game="b.game" :name="x.name" :size="x.support ? 30 : 42" />
              <span><span :class="{ strong: !x.support }">{{ x.name }}</span><span v-if="!x.support" class="muted small block">{{ g.source === 'Item' ? 'dall\'equipaggiamento, ' : '' }}livello {{ x.text?.level ?? x.level }}<template v-if="x.quality">, qualità {{ x.quality }}%</template><template v-if="x.spirit">, riserva {{ Math.round(x.spirit) }} Spirit</template></span></span>
              <span v-if="worth(x, g)" class="tag" :class="tone(-worth(x, g)!.dps)" title="Cosa perdi togliendola">senza: {{ lost(worth(x, g)!) }}</span><span v-else-if="g.index === main && !x.support" class="tag">principale</span><span v-else-if="!x.on || !g.on" class="tag">spenta</span><span v-else-if="x.role === 'detonator'" class="tag up">fa esplodere</span>
              <span v-if="!i && g.set && b.summary.value?.mainSet && g.set !== b.summary.value.mainSet" class="tag" title="La usi con l'altro set di armi">set {{ setName(g.set) }}</span>
            </button>
            <div v-if="open === `w${g.index}/${i}`" class="stack more tight">
              <p v-if="roleOf(x)" class="small">{{ roleOf(x) }}</p>
              <p v-if="worth(x, g)?.good" class="small up">{{ worth(x, g)!.good }}.</p>
              <p v-if="worth(x, g)?.cost" class="small warn">{{ worth(x, g)!.cost }}.</p>
              <GemCard :about="x.about" :text="x.text" :part="x.role === 'main' ? part : undefined" />
              <div v-if="canSwitch(x, g)" class="row"><button :disabled="b.busy.value" @click="flip(g, i)">{{ x.on ? 'In gioco la tengo spenta' : 'Riaccendila' }}</button></div>
              <template v-if="worth(x, g)"><h4>Cosa succede se la togli</h4><Both :c="worth(x, g)!" :limit="4" quiet /></template>
            </div>
          </li></ul>
        </section>
      </div>
    </template>
    <template #swap>
      <p v-if="s.error.value" class="notice" role="alert">{{ s.error.value }}</p>
      <Wait v-else-if="s.loading.value && !s.data.value" art :rows="6">Provo tutte le support compatibili con {{ skill }}…</Wait>
      <template v-else-if="s.data.value">
        <p class="muted small">Su {{ skill }}, per come giochi: il bonus delle support con una condizione conta solo per quanto la rispetti davvero.</p>
        <p v-if="!s.data.value.swap.length" class="empty">Nessuna sostituzione migliora il gruppo.</p>
        <ul class="list"><li v-for="x in s.data.value.swap.slice(0, 10)" :key="x.name">
          <button class="line" :aria-expanded="open === x.name" @click="toggle(x.name)"><Art :game="b.game" :name="x.name" :size="36" /><span><b>{{ x.name }}</b><span class="muted small block">al posto di {{ x.replaces }}<template v-if="x.lineage">, è una lineage: si trova o si compra</template></span><span v-if="x.cost" class="small block warn">{{ x.cost }}</span></span><Chips :c="x" /></button>
          <div v-if="open === x.name" class="stack more">
            <p v-if="x.share" class="small muted">Path of Building la dà a {{ change(x.paper!) }} danno; ne conto il {{ Math.round(x.share * 100) }}%, perché la condizione non è sempre vera.</p>
            <p v-else-if="x.far" class="small muted">Misurata dalla distanza da cui spari di solito, circa sei metri. Da vicino vale meno.</p>
            <p v-else-if="x.last !== undefined" class="small muted">Contro un nemico a vita bassa sono {{ change(x.last) }} danno: conto quel pezzo di combattimento, circa un terzo.</p>
            <div class="pair"><div><h4>Con {{ x.name }}</h4><GemCard :about="x.about" :text="x.text" /></div><div v-if="now(x.replaces)"><h4>Oggi, {{ x.replaces }}</h4><GemCard :about="now(x.replaces)!.about" :text="now(x.replaces)!.text" /></div></div>
            <Both :c="x" /><p v-if="x.problems.length" class="notice">{{ mend(x.problems, b.goal.value, '') }}.</p>
            <div class="row"><button :disabled="trying(x)" @click="tryGem(x)">{{ trying(x) ? 'In prova' : 'Provala' }}</button><TradeLink :game="b.game" :league="b.state().config.current" :gem="{ name: x.name, support: true }" /><button v-if="!b.entry.value?.fromPob" class="quiet" :disabled="b.busy.value" @click="b.apply({ gem: { name: x.name, replaces: x.replaces } }, `${x.name} è al posto di ${x.replaces}.`)">Cambiala nella build</button></div>
          </div>
        </li></ul>
        <details v-if="s.data.value.links < 6 && s.data.value.add.length" class="extra"><summary>Con un collegamento in più</summary><ul class="list"><li v-for="x in s.data.value.add.slice(0, 6)" :key="x.name" class="line"><Art :game="b.game" :name="x.name" :size="32" /><span>{{ x.name }}</span><span class="row"><Chips :c="x" /><button class="small" :disabled="trying(x)" @click="tryGem(x)">Provala</button></span></li></ul></details>
      </template>
    </template>
    <template #useful>
      <p v-if="!s.data.value" class="muted" role="status">Guardo cosa serve alla build…</p>
      <p v-else-if="!s.data.value.useful?.length" class="empty">Per questa abilità non ho niente da segnalare oltre ai numeri.</p>
      <template v-else>
        <p class="muted small">Il loro effetto non si vede nel danno contro un bersaglio solo: decidi tu se ti serve.</p>
        <ul class="list"><li v-for="x in s.data.value.useful" :key="x.name">
          <button class="line" :aria-expanded="open === `u${x.name}`" @click="toggle(`u${x.name}`)"><Art :game="b.game" :name="x.name" :size="34" /><span><b>{{ x.name }}</b><span class="small block">{{ x.good }}</span><span v-if="x.cost" class="small block warn">{{ x.cost }}</span></span><span class="muted small">{{ Math.abs(x.dps) < .5 ? 'danno uguale' : `${change(x.dps)} danno` }}</span></button>
          <div v-if="open === `u${x.name}`" class="stack more"><GemCard :about="x.about" :text="x.text" /><div class="row"><button :disabled="trying(x)" @click="tryGem(x, weakest)">{{ trying(x) ? 'In prova' : weakest ? `Provala al posto di ${weakest}` : 'Provala' }}</button><TradeLink :game="b.game" :league="b.state().config.current" :gem="{ name: x.name, support: true }" /></div></div>
        </li></ul>
      </template>
    </template>
    <template #skip>
      <p v-if="!s.data.value" class="muted" role="status">Controllo le condizioni…</p>
      <p v-else-if="!s.data.value.skip?.length" class="empty">Nessuna: quelle che alzano il numero funzionano anche per come giochi.</p>
      <template v-else>
        <p class="muted small">Path of Building conta il loro bonus come se la condizione fosse sempre vera. Con questa build non lo è, quindi non le propongo.</p>
        <ul class="list"><li v-for="x in s.data.value.skip" :key="x.name">
          <button class="line" :aria-expanded="open === `s${x.name}`" @click="toggle(`s${x.name}`)"><Art :game="b.game" :name="x.name" :size="34" /><span><b>{{ x.name }}</b><span class="small block warn">{{ x.cost }}</span></span><span class="muted small">sulla carta {{ change(x.dps) }}</span></button>
          <div v-if="open === `s${x.name}`" class="stack more"><GemCard :about="x.about" :text="x.text" /></div>
        </li></ul>
        <p class="muted small">Se giochi in un altro modo, cambialo in «Come fa danno», qui sopra.</p>
      </template>
    </template>
  </Board>
</template>

<style scoped>
.list > li { border-top: 1px solid var(--line); } .group .list > li:first-child { border: 0; }
.line { width: 100%; display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: .7rem; text-align: left; white-space: normal; background: none; border: 0; border-radius: 6px; padding: .45rem .35rem; }
button.line:hover, .line[aria-expanded='true'] { background: var(--raised); } .more { padding: .4rem .35rem 1rem; } .extra { margin-top: .8rem; }
.group { padding: .35rem .5rem; border: 1px solid var(--line); border-radius: 9px; } .group.main { border-color: var(--accent); } .gem.support { padding-left: .9rem; font-size: .94rem; } .strong { font-weight: 600; } .off, .dim { opacity: .6; }
.pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(14rem, 100%), 1fr)); gap: .8rem; } .pair > div { display: grid; gap: .4rem; align-content: start; }
.warn { color: var(--warn); }
</style>
