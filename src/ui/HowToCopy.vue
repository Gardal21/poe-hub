<script setup lang="ts">
import type { Game } from '../../shared/types.ts'
/** How to bring an item here from the trade site or from the game. */
defineProps<{ game: Game }>()
</script>

<template>
  <details class="small"><summary>Come copiare un item</summary><ul class="how">
    <li><b>Dal trade:</b> {{ game === 'poe1' ? 'usa il pulsante di copia sull\'item, oppure ' : '' }}trascina il mouse dal nome fino all'ultimo mod e premi <kbd>Ctrl</kbd>+<kbd>C</kbd>. Prezzo e scritte in mezzo non danno fastidio.</li>
    <li><b>Tutti i risultati insieme:</b> sulla pagina del trade premi <kbd>Ctrl</kbd>+<kbd>A</kbd> e poi <kbd>Ctrl</kbd>+<kbd>C</kbd>. Qui li trovi in ordine, dal migliore per la build. Conta quelli già caricati: scorri la pagina per averne di più.</li>
    <li><b>Dal gioco:</b> passa il mouse sull'item e premi <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>C</kbd>.</li>
  </ul></details>
</template>

<style scoped>
.how { margin: .5rem 0 0; padding-left: 1.1rem; display: grid; gap: .4rem; }
kbd { font: .85em ui-monospace, Consolas, monospace; background: var(--raised); border: 1px solid var(--line-strong); border-radius: 4px; padding: .05rem .35rem; }
</style>
