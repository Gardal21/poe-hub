<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Change, Compared, FollowSlot, PathStep } from '../../shared/types.ts'
import { isUnique } from '../../shared/slots.ts'
import { num } from '../lib.ts'
import Art from '../ui/Art.vue'
import Chips from '../ui/Chips.vue'
import Impact from '../ui/Impact.vue'
import ItemCard from '../ui/ItemCard.vue'
import TradeLink from '../ui/TradeLink.vue'
import { brings, itemName, mend, setName, slotInText, slotName } from '../why.ts'
import { useAsk, useBuild } from './store.ts'
import WornCard from './WornCard.vue'

/** One slot of two builds: what is worn here, what the other one wears, what they do not share and what theirs would do here. */
const props = defineProps<{ s: FollowSlot; n?: number; step?: PathStep; alone?: Change; /** the piece that does for them what the one worn here does */ instead?: FollowSlot }>()
const b = useBuild(), league = b.state().config.current, open = ref(false)
const name = computed(() => slotName(props.s.slot, props.s.theirs ?? props.s.mine))
const c = computed(() => props.step ?? props.alone ?? null)
const counts = computed(() => !props.s.other && !props.s.same)
const seen = useAsk(() => [open.value, props.s.raw, b.revision.value], async signal => (open.value && counts.value && props.s.raw ? (await b.ask<{ list: Compared[] }>('compare', { with: undefined, slot: props.s.slot, items: [{ raw: props.s.raw, slot: props.s.slot }], explain: true }, { signal })).list[0]?.slots?.[0]?.gives ?? null : null), () => props.s.raw)
const trying = computed(() => b.trial.state.value.items[props.s.slot]?.raw === props.s.raw)
const tryIt = () => { if (props.step) b.tryStep(props.step); else b.trial.setItem(props.s.slot, props.s.raw!, props.s.theirs!) }
const more = computed(() => props.s.gaps.filter(g => g.theirs !== undefined && (g.mine === undefined || g.theirs > g.mine)))
const less = computed(() => props.s.gaps.filter(g => g.mine !== undefined && (g.theirs === undefined || g.theirs < g.mine)))
const HOLDS = { ground: (k: string) => `lascia il terreno in fiamme che fa esplodere ${k}`, detonator: (k: string) => `fa esplodere ${k}`, copies: (k: string) => `moltiplica i proiettili di ${k}`, skill: () => 'dà un\'abilità in più' }
const skill = computed(() => b.summary.value?.plan?.skill ?? '')
const early = computed(() => (props.s.theirs && props.s.theirs.level > b.summary.value!.level ? props.s.theirs.level : 0))
const brief = computed(() => {
  const s = props.s
  if (!s.theirs) return 'Loro lo lasciano vuoto'
  if (s.same) return more.value.length || less.value.length ? 'Ce l\'hai già, cambiano i roll' : 'Ce l\'hai già'
  if (s.from) return `Ce l'hai già: loro lo tengono nel set ${setName(s.slot.endsWith('Swap') ? 2 : 1)}`
  if (s.holds && s.holds.why !== 'copies') return `Attenzione: il tuo ${HOLDS[s.holds.why](skill.value)}`
  if (counts.value && c.value?.problems.length) return `Da solo non basta: ${c.value.problems.join(', ')}`
  const fills = props.step && brings(props.step.diff)
  if (fills) return fills
  if (s.brings && s.brings.why !== 'skill') return `Da loro ${HOLDS[s.brings.why](skill.value)}`
  if (early.value) return `Serve il livello ${early.value}`
  const best = more.value.slice(0, 2).map(g => g.text)
  return isUnique(s.theirs) || !best.length ? '' : `Hanno in più ${best.join(', ')}`
})
</script>

<template>
  <li class="fr" :class="{ open }">
    <button class="head" :aria-expanded="open" @click="open = !open">
      <span class="n" :class="{ none: !n }">{{ n ?? '' }}</span>
      <span class="pics"><Art v-if="s.mine" :game="b.game" :name="s.mine.name" :base="s.mine.base" :rarity="s.mine.rarity" :size="38" /><span v-else class="hole" aria-hidden="true" /><span class="muted" aria-hidden="true">→</span><Art v-if="s.theirs" :game="b.game" :name="s.theirs.name" :base="s.theirs.base" :rarity="s.theirs.rarity" :size="38" /><span v-else class="hole" aria-hidden="true" /></span>
      <span class="what"><span class="muted small">{{ name }}</span><span><span v-if="s.theirs" class="name" :class="`r-${s.theirs.rarity}`">{{ itemName(s.theirs) }}</span><span v-if="!s.same" class="muted small for">{{ s.mine ? `al posto di ${itemName(s.mine)}` : 'al posto di niente' }}</span></span><span v-if="brief" class="small" :class="s.same || s.from ? 'up' : s.holds && s.holds.why !== 'copies' || early || counts && c?.problems.length ? 'warn' : 'muted'">{{ brief }}</span></span>
      <Chips v-if="counts && c" :c="c" />
    </button>
    <div v-if="open" class="stack body">
      <p v-if="s.holds" class="notice"><b>{{ s.holds.item }} {{ HOLDS[s.holds.why](skill) }}.</b> <template v-if="s.from || s.holds.why === 'copies'">Non buttarla: funziona anche dall'altro set di armi.</template><template v-else-if="instead">Da loro lo fa {{ instead.theirs!.name }} ({{ slotInText(instead.slot, instead.theirs) }}): mettilo prima, poi cambia questo.</template><template v-else>Path of Building non lo conta: se lo togli, il danno non parte più.</template></p>
      <p v-if="s.brings && !s.holds" class="notice ok"><b>{{ s.brings.item }} {{ HOLDS[s.brings.why](skill) }}</b>{{ s.brings.why === 'skill' ? '' : ': è un pezzo su cui si regge la loro build' }}.</p>
      <p v-if="early" class="notice">Lo puoi mettere dal livello {{ early }}: tu sei al {{ b.summary.value!.level }}.</p>
      <p v-if="counts && c?.problems.length" class="notice"><b>Prima di metterlo:</b> {{ mend(c.problems, b.goal.value, s.slot) }}.</p>
      <p v-if="s.other && s.theirs" class="muted small">{{ s.slot.startsWith('Weapon') ? 'È nel set di armi che non usi per l\'abilità principale: i numeri non lo contano.' : 'Conta solo quando lo usi: i numeri non lo dicono.' }}</p>
      <Impact v-if="counts && c" :c="c" :limit="4" />
      <div v-if="more.length || less.length" class="gaps">
        <div v-if="more.length"><h4>Cosa hanno più di te</h4><ul class="list small"><li v-for="g in more" :key="g.text"><span class="mod">{{ g.text }}</span><span class="muted">{{ g.mine === undefined ? 'a te manca' : `tu ${num(g.mine)}` }}</span></li></ul></div>
        <div v-if="less.length"><h4>Cosa hai tu più di loro</h4><ul class="list small"><li v-for="g in less" :key="g.text"><span class="mod">{{ g.text }}</span><span class="muted">{{ g.theirs === undefined ? 'a loro manca' : `tu ${num(g.mine!)}` }}</span></li></ul></div>
      </div>
      <div class="pair">
        <ItemCard v-if="s.theirs" :game="b.game" :item="s.theirs" :values="seen.data.value ?? undefined" label="Il loro" small />
        <WornCard v-if="s.mine" :slot="s.slot" :item="s.mine" label="Il tuo" />
      </div>
      <div v-if="s.theirs && !s.same" class="row">
        <TradeLink :game="b.game" :league="league" :item="s.theirs" :wish="isUnique(s.theirs) || !s.type ? null : { type: s.type, chosen: 1, mods: [] }" />
        <button v-if="s.raw && !/Flask|Charm/.test(s.slot)" :aria-pressed="trying" @click="tryIt">{{ trying ? 'In prova' : 'Provalo' }}</button>
        <button v-if="s.raw && !isUnique(s.theirs)" class="quiet" @click="b.save(s.slot, itemName(s.theirs), s.raw)">Tienilo da valutare</button>
      </div>
    </div>
  </li>
</template>

<style scoped>
.fr { border-top: 1px solid var(--line); }
.head { width: 100%; display: grid; grid-template-columns: 1.9rem auto minmax(0, 1fr) auto; align-items: center; gap: .3rem .8rem; text-align: left; background: none; border: 0; border-radius: 6px; padding: .5rem .3rem; white-space: normal; } .head:hover, .open > .head { background: var(--raised); }
.n { display: grid; place-items: center; width: 1.8rem; height: 1.8rem; border-radius: 50%; font: 600 .9rem var(--display); background: var(--sunk); border: 1px solid var(--line-strong); } .n.none { visibility: hidden; }
.pics { display: flex; align-items: center; gap: .3rem; } .hole { width: 38px; height: 38px; border: 1px dashed var(--line-strong); border-radius: 6px; }
.what { display: grid; min-width: 0; } .name { font-size: 1.05rem; } .for { margin-left: .45rem; }
.body { padding: .5rem .3rem 1.2rem; } .mod { color: #a9b4f5; }
.gaps, .pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr)); gap: .8rem 1.4rem; align-items: start; } .gaps li { display: flex; justify-content: space-between; gap: .8rem; padding: .25rem 0; border-top: 1px solid var(--line); } .gaps li > :last-child { white-space: nowrap; }
@media (max-width: 560px) { .head { grid-template-columns: auto minmax(0, 1fr); } .n { display: none; } .head > .chips { grid-column: 1 / -1; justify-content: flex-start; } }
</style>
