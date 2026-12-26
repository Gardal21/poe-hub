<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Game, GearItem } from '../../shared/types.ts'
import Art from '../ui/Art.vue'
import { itemName, slotName } from '../why.ts'

export type From = 'gear' | 'paste' | 'base' | 'hand'
/** The first question of the page: which item to work on. */
const props = defineProps<{ game: Game; /** null while it is being read */ gear: GearItem[] | null; /** null when there is none */ build: string | null; picked: string; error: string; /** there is already one: it can be left as it is */ closable: boolean }>()
const from = defineModel<From>('from', { required: true })
const emit = defineEmits<{ pick: [key: string]; paste: [text: string]; close: [] }>()
const text = ref('')
const FROM: [From, string][] = [['gear', 'Dalla build'], ['paste', 'Incolla'], ['base', 'Base bianca'], ['hand', 'A mano']]
const groups = computed(() => [...Map.groupBy((props.gear ?? []).map((g, i) => ({ g, key: `${i}|${g.slot}` })), x => (x.g.kept ? 'Da valutare' : 'Addosso'))])
const say = (g: GearItem) => (g.mirrored ? 'specchiato' : g.unique ? 'unico' : g.corrupted ? 'corrotto' : '')
</script>

<template>
  <section class="card stack">
    <div class="row spread"><h2>Da cosa parti?</h2><button v-if="closable" class="quiet" @click="emit('close')">Chiudi</button></div>
    <div class="segmented" role="group" aria-label="Da cosa parti"><button v-for="[id, t] in FROM" :key="id" :aria-pressed="from === id" @click="from = id">{{ t }}</button></div>
    <template v-if="from === 'gear'">
      <p v-if="build === null" class="muted">Importa una build nella <a :href="`#${game}/build`">pagina Build</a> per ritrovare qui i suoi item. Intanto puoi incollarne uno o partire da una base bianca.</p>
      <p v-else-if="!gear" class="muted" role="status">Leggo gli item della build…</p>
      <p v-else-if="!gear.length" class="muted">Nella build non ci sono item da craftare.</p>
      <div v-for="[name, list] in groups" :key="name" class="stack tight">
        <h4 v-if="groups.length > 1">{{ name }}</h4>
        <div class="gear"><button v-for="x in list" :key="x.key" :aria-pressed="picked === x.key" @click="emit('pick', x.key)"><Art :game="game" :name="x.g.item.name" :base="x.g.item.base" :rarity="x.g.item.rarity" :size="38" /><span><span class="small muted block">{{ slotName(x.g.slot, x.g.item) }}{{ say(x.g) ? `, ${say(x.g)}` : '' }}</span><span class="who" :class="`r-${x.g.item.rarity}`">{{ itemName(x.g.item) }}</span></span></button></div>
      </div>
    </template>
    <template v-else-if="from === 'paste'">
      <textarea v-model="text" rows="4" placeholder="Item Class: …" aria-label="Testo dell'item" />
      <div class="row"><button class="primary" :disabled="!text.trim()" @click="emit('paste', text)">Leggi l'item</button><span class="muted small">Va bene qualunque item, a metà, finito, unico o corrotto, copiato dal gioco o dal sito del trade. Con Ctrl+Alt+C ci sono anche i nomi dei mod: è la lettura più precisa.</span></div>
    </template>
    <slot v-else />
    <p v-if="error" class="notice" role="alert">{{ error }}</p>
  </section>
</template>

<style scoped>
.gear { display: grid; grid-template-columns: repeat(auto-fill, minmax(13rem, 1fr)); gap: .45rem; } .gear button { display: flex; gap: .6rem; align-items: center; padding: .4rem .6rem; text-align: left; white-space: normal; background: var(--sunk); border-color: var(--line); } .gear button > span:last-child { min-width: 0; } .gear button[aria-pressed='true'] { border-color: var(--accent); } .who { font-size: .92rem; overflow-wrap: anywhere; }
@media (max-width: 560px) { .segmented { font-size: .93rem; } .segmented button { padding-inline: .6rem; } .gear { grid-template-columns: repeat(2, minmax(0, 1fr)); } .gear button { gap: .4rem; padding: .4rem; } }
</style>
