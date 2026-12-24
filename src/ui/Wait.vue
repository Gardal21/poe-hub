<script setup lang="ts">
/** The shape of what is coming, with a word on what is being worked out. */
withDefaults(defineProps<{ rows?: number; art?: boolean; card?: boolean }>(), { rows: 4 })
</script>

<template>
  <div class="wait" role="status">
    <p class="muted small"><slot /></p>
    <div v-if="card" class="ghost block" />
    <div v-for="i in rows" :key="i" class="line" aria-hidden="true"><span v-if="art" class="ghost pic" /><span class="ghost" :style="{ width: `${72 - ((i * 17) % 34)}%` }" /></div>
  </div>
</template>

<style scoped>
.wait { display: grid; gap: .8rem; } .line { display: flex; align-items: center; gap: .8rem; min-height: 1.6rem; }
.ghost { display: block; height: .8rem; border-radius: 5px; background: linear-gradient(100deg, var(--line) 35%, var(--raised) 50%, var(--line) 65%) 0 0 / 300% 100%; animation: sheen 1.4s linear infinite; opacity: .75; }
.ghost.pic { flex: none; width: 36px; height: 36px; border-radius: 8px; } .ghost.block { height: 7rem; border-radius: 9px; }
@keyframes sheen { from { background-position: 100% 0; } to { background-position: 0 0; } }
</style>
