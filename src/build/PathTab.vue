<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Upgrade } from '../../shared/types.ts'
import LineChart from '../LineChart.vue'
import { api, change, short, tone } from '../lib.ts'
import Art from '../ui/Art.vue'
import Board from '../ui/Board.vue'
import Impact from '../ui/Impact.vue'
import ItemCard from '../ui/ItemCard.vue'
import { afterStep, isGoal, itemName, mend, slotInText, slotName, verdict } from '../why.ts'
import { isUnique } from '../../shared/slots.ts'
import TradeLink from '../ui/TradeLink.vue'
import Wait from '../ui/Wait.vue'
import TierBar from './TierBar.vue'
import { useAsk, useBuild } from './store.ts'

const b = useBuild()
const open = ref(0)
const look = (slot: string) => { b.slot.value = slot; location.hash = `${b.game}/build/equip` }
const steps = computed(() => b.path.value?.steps ?? [])
const points = (k: 'DPS' | 'TotalEHP') => [{ x: 0, y: b.path.value!.start[k] }, ...steps.value.map((s, i) => ({ x: i + 1, y: s.after[k] }))]
const at = (x: number) => (x === 0 ? 'Oggi' : `Passo ${x}: ${slotName(steps.value[x - 1].slot, steps.value[x - 1].item)}`)
const xt = computed(() => [{ x: 0, t: 'Oggi' }, ...steps.value.map((_, i) => ({ x: i + 1, t: String(i + 1) }))])
const wish = (slot: string) => b.goal.value?.items.find(i => i.slot === slot)?.valuable ?? null
const everything = () => { b.trial.clear(); for (const s of steps.value) b.tryStep(s); location.hash = `${b.game}/build/prova` }
const put = (i: number) => { const s = steps.value[i]; return b.apply({ items: [{ slot: s.slot, raw: s.raw }, ...(s.moves ? [{ slot: s.moves.slot, raw: s.moves.raw }] : [])] }, `${itemName(s.item)} è nella build.`) }

const seen = useAsk(() => [b.revision.value, b.said.value], () => (b.entry.value ? api<Upgrade[]>(`/upgrades?build=${b.entry.value.id}`) : Promise.resolve(null)))
const perDiv = (u: Upgrade) => (u.price && u.change && u.change.score > 0 ? u.change.score / u.price : null)
const sorted = computed(() => [...seen.data.value ?? []].sort((x, y) => (perDiv(y) ?? -1e9) - (perDiv(x) ?? -1e9) || (y.change?.score ?? -1e9) - (x.change?.score ?? -1e9)))
const upd = (path: string, body: object) => b.run(async () => { await api(path, body); seen.data.value = await api<Upgrade[]>(`/upgrades?build=${b.entry.value!.id}`) })
const PANELS = [{ id: 'steps', title: 'Dal tuo equipaggiamento al BiS, un pezzo alla volta', w: 8 }, { id: 'curve', title: 'Dove ti porta', w: 4, beside: 'steps' }, { id: 'seen', title: 'Item che stai valutando', w: 12 }]
const openSeen = ref(0)
</script>

<template>
  <Board id="build-path" :panels="PANELS">
    <template #steps>
      <div class="stack">
        <TierBar />
        <p v-if="!b.goal.value" class="empty">Calcola il BiS: qui troverai i pezzi da cambiare in ordine, dal più utile, con il motivo di ognuno.</p>
        <Wait v-else-if="!b.path.value" art :rows="7">Metto in ordine i pezzi…</Wait>
        <p v-else-if="!steps.length" class="empty">Hai già tutto quello che serve a questo livello di spesa. Prova quello successivo.</p>
        <ol v-else class="list steps">
          <li v-for="(s, i) in steps" :key="s.slot" :class="{ open: open === i }">
            <button class="head" :aria-expanded="open === i" @click="open = open === i ? -1 : i">
              <span class="n">{{ i + 1 }}</span>
              <Art :game="b.game" :name="s.item.name" :base="s.item.base" :rarity="s.item.rarity" :size="46" />
              <span class="what"><span class="muted small">{{ slotName(s.slot, s.item) }}<template v-if="s.onlyRunes">, cambia solo le rune</template></span><span class="name" :class="`r-${s.item.rarity}`">{{ itemName(s.item) }}</span></span>
              <span class="chips"><span class="tag" :class="tone(s.dps)">{{ change(s.dps) }} danno</span><span class="tag" :class="tone(s.ehp)">{{ change(s.ehp) }} soprav.</span><span v-if="s.problems.length || s.together" class="tag warn">{{ s.together ? 'in coppia' : 'attenzione' }}</span></span>
            </button>
            <p v-if="open !== i" class="muted small brief">{{ verdict(s) }}</p>
            <div v-else class="stack body">
              <Impact :c="s" />
              <p class="next"><b>Prossimo passo.</b> {{ afterStep(b.path.value, i) }}</p>
              <p v-if="s.moves" class="notice ok"><b>{{ s.moves.item.name }} non si butta:</b> passa allo slot {{ slotInText(s.moves.slot, s.moves.item) }}.</p>
              <div class="pair">
                <ItemCard :game="b.game" :item="s.item" :values="s.gives" label="Metti" small />
                <ItemCard v-if="s.old && !s.onlyRunes" :game="b.game" :item="s.old" :values="s.loses" label="Al posto di" small />
              </div>
              <div class="row"><TradeLink v-if="!s.onlyRunes" primary :game="b.game" :league="b.state().config.current" :item="s.item" :wish="wish(s.slot)" /><button @click="b.tryStep(s)">Provalo</button><button class="quiet" @click="look(s.slot)">Crafta o vedi alternative</button><button v-if="!b.entry.value?.fromPob" class="quiet" :disabled="b.busy.value" @click="put(i)">Fatto, mettilo nella build</button></div>
              <p v-if="b.entry.value?.fromPob" class="muted small">Quando l'hai preso, aggiornalo in Path of Building e salva: il diario lo registra da solo.</p>
            </div>
          </li>
        </ol>
        <div v-if="steps.length > 1" class="row"><button @click="everything">Provali tutti insieme</button></div>
        <p v-if="b.path.value?.rest.length" class="muted small">Non conviene cambiare, a questo livello: {{ b.path.value.rest.map(s => slotInText(s)).join(', ') }}.</p>
      </div>
    </template>
    <template #curve>
      <div v-if="b.path.value && steps.length" class="stack">
        <div v-for="[k, t] in ([['DPS', 'Danno'], ['TotalEHP', 'Danno assorbibile (EHP)']] as ['DPS' | 'TotalEHP', string][])" :key="k">
          <h3>{{ t }}</h3>
          <p class="small muted">da {{ short(b.path.value.start[k]) }} a <b class="ends">{{ short(b.path.value.finish[k]) }}</b></p>
          <LineChart :lines="[{ key: k, label: t, role: 'main', points: points(k) }]" :min-x="0" :max-x="steps.length" :height="170" :x-label="at" :x-ticks="xt" :title="`${t} dopo ogni passo`" dots zero />
        </div>
        <p class="muted small">Con tutti i pezzi del percorso, resistenze e attributi restano a posto. Lungo la strada possono scendere: ogni passo dice quando.</p>
      </div>
      <p v-else class="empty">Compare insieme al percorso.</p>
    </template>
    <template #seen>
      <p v-if="seen.error.value" class="notice" role="alert">{{ seen.error.value }}</p>
      <p v-else-if="!sorted.length" class="empty">{{ seen.loading.value ? 'Calcolo…' : 'Hai trovato qualcosa sul trade? Copialo e premi Ctrl+V in questa pagina, oppure usa «Hai trovato altro?» accanto al pezzo, e tienilo da parte: qui vedi quale rende di più per ogni divine.' }}</p>
      <template v-else>
        <p class="muted small">Provati al posto di quello che indossi oggi. Scrivi il prezzo: in cima va quello che migliora di più la build per ogni divine. <a :href="`#${b.game}/item`">Confrontane due tra loro</a></p>
        <div class="scroll"><table>
          <thead><tr><th>Item</th><th class="num">Danno</th><th class="num">Sopravvivenza</th><th>Prezzo (div)</th><th class="num">Resa a divine</th><th /></tr></thead>
          <tbody><template v-for="u in sorted" :key="u.id">
            <tr>
              <td><button class="quiet link" :aria-expanded="openSeen === u.id" @click="openSeen = openSeen === u.id ? 0 : u.id">{{ u.name }}</button><span class="muted small block">{{ slotName(u.slot) }}<template v-if="u.change?.replaces">, al posto di {{ u.change.replaces }}</template></span></td>
              <template v-if="u.change"><td class="num" :class="tone(u.change.dps)">{{ change(u.change.dps) }}</td><td class="num" :class="tone(u.change.ehp)">{{ change(u.change.ehp) }}</td></template><td v-else colspan="2" class="muted">Non si può equipaggiare qui</td>
              <td><input :value="u.price === null ? '' : String(u.price).replace('.', ',')" inputmode="decimal" :aria-label="`Prezzo di ${u.name} in divine`" @change="upd('/upgrades', { id: u.id, price: ($event.target as HTMLInputElement).value.replace(',', '.') })" /></td>
              <td class="num">{{ perDiv(u) === null ? '–' : `${change(perDiv(u)!)}` }}</td>
              <td class="num"><button class="quiet" @click="upd('/upgrades/delete', { id: u.id })">Togli</button></td>
            </tr>
            <tr v-if="openSeen === u.id && u.change"><td colspan="6"><Impact :c="u.change" /><p v-if="u.change.problems.length" class="notice gap"><b>Prima di metterlo:</b> {{ mend(u.change.problems, b.goal.value, u.slot) }}.</p></td></tr>
          </template></tbody>
        </table></div>
      </template>
    </template>
  </Board>
</template>

<style scoped>
.steps { position: relative; } .steps > li { position: relative; padding-bottom: .7rem; }
.steps > li:not(:last-child)::before { content: ''; position: absolute; left: 17px; top: 44px; bottom: -6px; width: 2px; background: var(--line); }
.head { width: 100%; display: grid; grid-template-columns: auto auto minmax(0, 1fr) auto; align-items: center; gap: .8rem; text-align: left; background: none; border: 0; padding: .35rem .5rem .35rem 0; white-space: normal; }
.head:hover { background: var(--raised); }
.n { position: relative; display: grid; place-items: center; width: 36px; height: 36px; border-radius: 50%; font: 600 1rem var(--display); background: var(--sunk); border: 1px solid var(--line-strong); } .open .n, .steps > li:first-child .n { border-color: var(--accent); color: var(--accent); }
.what { display: grid; } .what .name { font-size: 1.15rem; } .chips { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: .3rem; }
.brief, .body { margin-left: 50px; } .body { padding: .4rem 0 1rem; } .gap { margin-top: .7rem; }
.next { padding: .7rem .9rem; border-radius: 8px; background: color-mix(in srgb, var(--accent) 9%, transparent); border: 1px solid color-mix(in srgb, var(--accent) 30%, transparent); }
.pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr)); gap: .8rem; align-items: start; }
.ends { color: var(--text); } td input { width: 6rem; } .link { padding: 0; color: var(--text); text-align: left; white-space: normal; } .link:hover { background: none; text-decoration: underline; }
@media (max-width: 560px) { .head { grid-template-columns: auto auto minmax(0, 1fr); gap: .5rem; } .chips { grid-column: 3; justify-content: flex-start; } .brief, .body { margin-left: 0; } .steps > li::before { display: none; } }
</style>
