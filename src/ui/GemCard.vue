<script setup lang="ts">
import { computed } from 'vue'
import type { GemText } from '../../shared/types.ts'
import { num } from '../lib.ts'

/** What a gem does at its level, with the words of the game. `part` is the one the build is measured on. */
const props = defineProps<{ about?: string; text?: GemText; part?: string }>()
const facts = computed(() => {
  const t = props.text
  if (!t) return []
  return [
    t.level ? `livello ${t.level} con i bonus` : '', t.cost ? `costa ${t.cost}` : '', t.reserves ? `riserva ${t.reserves}` : '', t.cooldown ? `cooldown ${num(t.cooldown)} s` : '',
    t.multiplier ? `il costo dell'abilità ${t.multiplier > 0 ? 'sale' : 'scende'} del ${Math.abs(t.multiplier)}%` : '',
  ].filter(Boolean)
})
const many = computed(() => (props.text?.parts.length ?? 0) > 1)
</script>

<template>
  <div class="gemcard">
    <p v-if="about" class="about">{{ about }}</p>
    <p v-if="facts.length" class="muted small facts">{{ facts.join(' · ') }}</p>
    <div v-for="(p, i) in text?.parts" :key="i" class="part">
      <p v-if="many || p.damage" class="small"><b v-if="many">{{ p.name }}</b><span v-if="p.damage" class="muted">{{ many ? ': ' : '' }}{{ num(Math.round(p.damage)) }}% del danno dell'arma</span><span v-if="part && p.name === part" class="tag">è il danno che conto</span></p>
      <p v-for="l in p.lines" :key="l" class="mod">{{ l }}</p>
    </div>
  </div>
</template>

<style scoped>
.gemcard { display: grid; gap: .45rem; min-width: 0; padding: .6rem .8rem; border: 1px solid var(--line); border-radius: 8px; background: var(--sunk); }
.about { font-size: .9rem; } .facts { overflow-wrap: anywhere; } .part + .part { padding-top: .4rem; border-top: 1px solid var(--line); } .mod { color: #a9b4f5; font-size: .88rem; } .tag { margin-left: .5rem; }
</style>
