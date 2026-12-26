<script setup lang="ts">
import { ref } from 'vue'

/** Where an item copied elsewhere comes in: pasted in the box, or with the button when the browser lets the page read the clipboard. */
defineProps<{ busy?: boolean; label?: string }>()
const emit = defineEmits<{ text: [text: string] }>()
const box = ref<HTMLTextAreaElement>(), refused = ref(false)
function send(t: string) { if (t.trim()) emit('text', t); if (box.value) box.value.value = '' }
// the page around listens for pasted items too: this one is already taken
function onPaste(e: ClipboardEvent) { const t = e.clipboardData?.getData('text') ?? ''; if (!t.trim()) return; e.preventDefault(); e.stopPropagation(); refused.value = false; send(t) }
async function take() {
  try { const t = await navigator.clipboard.readText(); refused.value = !t.trim(); send(t) } catch { refused.value = true; box.value?.focus() }
}
</script>

<template>
  <div class="stack tight">
    <div class="box"><textarea ref="box" rows="1" spellcheck="false" :aria-label="label ?? 'Incolla un item'" placeholder="Incolla qui (Ctrl+V)" @paste="onPaste" @change="send(box!.value)" /><button :disabled="busy" @click="take">Incolla</button></div>
    <p v-if="refused" class="muted small" role="status">Il browser non mi fa leggere gli appunti, o sono vuoti: tocca la casella e incolla lì.</p>
  </div>
</template>

<style scoped>
.box { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: .5rem; align-items: stretch; } textarea { resize: none; min-height: 0; font: inherit; line-height: 1.4; }
</style>
