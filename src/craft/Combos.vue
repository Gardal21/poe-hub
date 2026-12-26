<script setup lang="ts">
import { computed, onMounted, shallowRef } from 'vue'
import type { Game } from '../../shared/types.ts'
import { api } from '../lib.ts'
import Art from '../ui/Art.vue'
import { money as moneyIn } from './words.ts'

/** What each orb does together with its omens, or with the bench: the moves every craft is made of. */
const props = defineProps<{ game: Game; unit: string }>()
interface Combo { use: string[]; does: string; /** when it is not only made of what is in `use` */ name?: string; cost?: string }
const LOCK = 'blocco da 1 a 4 div'
const POE2: [string, Combo[]][] = [
  ['Aggiungere dal lato giusto', [
    { use: ['Exalted Orb', 'Omen of Sinistral Exaltation'], does: 'Aggiunge un prefisso, anche se c\'è posto tra i suffissi.' },
    { use: ['Exalted Orb', 'Omen of Dextral Exaltation'], does: 'Aggiunge un suffisso, anche se c\'è posto tra i prefissi.' },
    { use: ['Exalted Orb', 'Omen of Greater Exaltation'], does: 'Aggiunge due mod in un colpo. Con un omen Sinistral o Dextral vanno tutti e due da quel lato.' },
    { use: ['Exalted Orb'], does: 'Senza omen, se un lato è pieno il mod va per forza dall\'altro: è il blocco. Suffissi pieni = slam sul prefisso.' },
    { use: ['Exalted Orb', 'Omen of Catalysing Exaltation'], does: 'Su anelli e amuleti consuma la qualità di un catalizzatore e rende molto più probabili i mod di quel tipo.' },
    { use: ['Exalted Orb', 'Omen of Homogenising Exaltation'], does: 'Aggiunge solo un mod che ha un tipo in comune con uno che c\'è già: le scelte diventano molte meno.' },
    { use: ['Regal Orb', 'Omen of Sinistral Coronation'], does: 'Da magico a raro aggiungendo un prefisso; con Dextral Coronation, un suffisso.' },
  ]],
  ['Togliere dal lato giusto', [
    { use: ['Orb of Annulment', 'Omen of Sinistral Annulment'], does: 'Toglie solo un prefisso: i suffissi non rischiano niente.' },
    { use: ['Orb of Annulment', 'Omen of Dextral Annulment'], does: 'Toglie solo un suffisso: i prefissi non rischiano niente.' },
    { use: ['Orb of Annulment', 'Omen of Greater Annulment'], does: 'Toglie due mod in un colpo. Con un omen Sinistral o Dextral, tutti e due da quel lato.' },
    { use: ['Orb of Annulment', 'Omen of Light'], does: 'Toglie solo il mod dissacrato: serve a riprovare le ossa senza rischi.' },
  ]],
  ['Cambiare un mod in un colpo', [
    { use: ['Chaos Orb', 'Omen of Whittling'], does: 'Toglie il mod con il livello più basso e ne aggiunge uno. Se il più basso è quello sbagliato, è un cambio senza rischi.' },
    { use: ['Chaos Orb', 'Omen of Sinistral Erasure'], does: 'Toglie un prefisso e aggiunge un mod. Con i suffissi pieni anche il mod nuovo è un prefisso.' },
    { use: ['Chaos Orb', 'Omen of Dextral Erasure'], does: 'Toglie un suffisso e aggiunge un mod. Con i prefissi pieni anche il mod nuovo è un suffisso.' },
    { use: ['Omen of Sinistral Crystallisation'], does: 'Con un\'essenza Perfect: toglie solo un prefisso e mette il mod dell\'essenza. Dextral fa lo stesso tra i suffissi.' },
    { use: ['Preserved Rib', 'Omen of Dextral Necromancy'], does: 'L\'osso aggiunge un suffisso da scegliere fra tre; con i suffissi pieni ne toglie prima uno. Sinistral fa lo stesso tra i prefissi.' },
    { use: ['Omen of Abyssal Echoes'], does: 'Se le tre scelte dell\'osso non vanno, te ne dà altre tre.' },
  ]],
  ['Mettere al sicuro', [{ use: ['Fracturing Orb'], does: 'Blocca per sempre un mod a caso di un raro con almeno 4 mod: da lì niente lo toglie.' }]],
]
const POE1: [string, Combo[]][] = [
  ['Aggiungere dal lato giusto', [
    { use: ['Exalted Orb'], does: 'Se un lato è pieno il mod va per forza dall\'altro: è il blocco. Suffissi pieni = slam sul prefisso.' },
    { use: ['Exalted Orb', 'Orb of Scouring'], name: 'Un mod al banco + Exalted Orb + Orb of Scouring', does: 'Se manca un posto solo, riempilo al banco con un mod qualunque, fai l\'Exalted e poi togli il mod craftato con un Orb of Scouring.' },
    { use: ['Eldritch Exalted Orb'], does: 'Su elmo, corazza, guanti e stivali: con Searing Exarch dominante aggiunge un prefisso, con Eater of Worlds un suffisso.' },
  ]],
  ['Togliere dal lato giusto', [
    { use: ['Orb of Annulment', 'Divine Orb'], name: 'Blocco al banco + Orb of Annulment', cost: LOCK, does: 'Con «Prefix Modifiers cannot be changed» toglie solo un suffisso, o il blocco stesso. Con «Suffix», solo un prefisso. Il blocco costa 1, 2 o 4 divine: uno, due o tutti i mod.' },
    { use: ['Orb of Scouring', 'Divine Orb'], name: 'Blocco al banco + Orb of Scouring', cost: LOCK, does: 'Con lo stesso blocco pulisce del tutto l\'altro lato.' },
    { use: ['Eldritch Orb of Annulment'], does: 'Toglie solo dal lato dominante.' },
  ]],
  ['Rifare un lato solo', [
    { use: ['Chaos Orb', 'Divine Orb'], name: 'Blocco al banco + Chaos Orb', cost: LOCK, does: 'Con un lato bloccato rifà solo l\'altro. Vale anche per i reforge di Harvest.' },
    { use: ['Eldritch Chaos Orb'], does: 'Rifà solo i mod del lato dominante.' },
  ]],
  ['Mettere al sicuro', [{ use: ['Fracturing Orb'], does: 'Blocca per sempre un mod a caso di un raro con almeno 4 mod: da lì niente lo toglie.' }]],
]
const groups = computed(() => (props.game === 'poe2' ? POE2 : POE1))
/** the currency everything is priced in is not on the exchange: it is worth one of itself */
const price = shallowRef(new Map<string, number>()), base = props.game === 'poe2' ? 'Exalted Orb' : 'Chaos Orb', money = computed(() => moneyIn(props.unit, price.value.get('Divine Orb') ?? null))
onMounted(async () => { try { const m = await api<{ rows: { name: string; price: number | null }[] }>(`/market?game=${props.game}`, undefined, { quiet: true }); price.value = new Map([[base, 1] as [string, number], ...m.rows.flatMap(r => (r.price === null ? [] : [[r.name, r.price] as [string, number]]))]) } catch { /* the moves are worth knowing without prices too */ } })
</script>

<template>
  <div class="stack">
    <section v-for="[name, list] in groups" :key="name"><h3>{{ name }}</h3>
      <ul class="list"><li v-for="(c, i) in list" :key="i"><span class="arts"><Art v-for="u in c.use" :key="u" :game="game" :name="u" :size="32" /></span><div><b>{{ c.name ?? c.use.join(' + ') }}</b><p class="small">{{ c.does }}</p></div><span class="num small muted">{{ c.cost ? c.cost : c.use.every(u => price.has(u)) ? money(c.use.reduce((n, u) => n + price.get(u)!, 0)) : '' }}</span></li></ul>
    </section>
    <p v-if="game === 'poe2'" class="small muted">Gli omen si attivano nell'inventario e valgono per l'orb successivo.</p>
  </div>
</template>

<style scoped>
section { display: grid; gap: .3rem; } li { display: grid; grid-template-columns: 4.4rem minmax(0, 1fr) auto; gap: .8rem; align-items: center; padding: .5rem 0; border-top: 1px solid var(--line); } li b { font-weight: 600; } .arts { display: flex; } .arts > * + * { margin-left: -.4rem; }
@media (max-width: 560px) { li { grid-template-columns: 4.4rem minmax(0, 1fr); } li > .num { grid-column: 2; text-align: left; } }
</style>
