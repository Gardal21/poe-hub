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
async function again() { try { await api('/engine/update', { game: props.game }); lost.value = ''; emit('changed') } catch (e) { lost.value = (e as Error).message } }
</script>

<template>
  <div v-if="now || !failed" class="stack tight" role="status">
    <h3>Preparo Path of Building</h3>
    <span class="meter" :class="{ idle: now?.part === undefined }"><i :style="{ width: `${(now?.part ?? 0) * 100}%` }" /></span>
    <p>{{ now?.text ?? 'Sto per iniziare…' }}</p>
    <p class="muted small">Serve per i calcoli di Build, Item e Crafting. Si scarica una volta sola e occupa circa {{ SIZE[game].disk }} MB. Intanto puoi usare le altre sezioni, ma lascia aperto l'hub.</p>
  </div>
  <div v-else class="stack tight" role="alert">
    <h3>Path of Building non si è scaricato</h3>
    <p>{{ failed }}</p>
    <p class="row"><a v-if="failed!.includes('git-scm.com')" class="button" href="https://git-scm.com/downloads/win" target="_blank" rel="noopener noreferrer">Scarica Git</a><button class="primary" @click="again">Riprova</button></p>
  </div>
</template>
