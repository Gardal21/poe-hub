<script setup lang="ts">
/** In place of what needs Path of Building until it is here: how far the download is, or why it stopped and the way to try again. */
import { computed, ref } from 'vue'
import type { AppState, Game } from '../../shared/types.ts'
import { api } from '../lib.ts'
import { SIZE, stage } from './engine.ts'

const props = defineProps<{ game: Game; app: AppState }>()
const emit = defineEmits<{ changed: [] }>()
const now = computed(() => stage(props.app.engineUpdate, props.game, true)), lost = ref('')
const failed = computed(() => lost.value || props.app.engineUpdate.errors[props.game])
const folder = ref('')
async function again(from?: string) { try { await api('/engine/update', { game: props.game, folder: from }); lost.value = ''; emit('changed') } catch (e) { lost.value = (e as Error).message } }
</script>

<template>
  <div v-if="now || !failed" class="stack tight" role="status">
    <h3>Preparo Path of Building</h3>
    <span class="meter" :class="{ idle: now?.part === undefined }"><i :style="{ width: `${(now?.part ?? 0) * 100}%` }" /></span>
    <p>{{ now?.text ?? 'Sto per iniziare…' }}</p>
    <p class="muted small">Serve per i calcoli di Build, Item e Crafting. Si fa una volta sola e occupa circa {{ SIZE[game].disk }} MB. Intanto puoi usare le altre sezioni, ma lascia aperto l'hub.</p>
  </div>
  <div v-else class="stack tight" role="alert">
    <h3>Path of Building non è pronto</h3>
    <p>{{ failed }}</p>
    <p class="row"><a v-if="failed!.includes('git-scm.com')" class="button" href="https://git-scm.com/downloads/win" target="_blank" rel="noopener noreferrer">Scarica Git</a><button class="primary" @click="again()">Riprova</button></p>
    <details class="small"><summary>Hai già Path of Building su questo computer?</summary>
      <form class="row where" @submit.prevent="again(folder)"><label class="grow">La sua cartella <input v-model="folder" required placeholder="C:\...\Path of Building Community (PoE2)" /></label><button>Usa questa</button></form>
      <p class="muted">L'hub la legge soltanto, e lavora su una copia. La trovi con il tasto destro sull'icona di Path of Building, «Apri percorso file».</p>
    </details>
  </div>
</template>

<style scoped>
.where { align-items: end; padding: .6rem 0; } .where input { width: 100%; }
</style>
