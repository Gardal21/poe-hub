<script setup lang="ts">
const P: Record<string, string> = {
  home: 'M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1Z',
  build: 'M12 3 5 6v5.5c0 4.2 2.8 7.4 7 9.5 4.2-2.1 7-5.3 7-9.5V6ZM9 12l2.2 2.2L15.2 10',
  item: 'M9 3h6l5 6-8 12L4 9ZM4 9h16M9 3l-1 6 4 12 4-12-1-6',
  crafting: 'M4 8h11l-2 4H7L4 8ZM8 12v5h5v-5M5 20h11M15 7l4-4 2 2-4 4',
  mercato: 'M4 18 9 12l4 3 7-9M15 6h5v5',
  farming: 'M4 6l5-2 6 2 5-2v14l-5 2-6-2-5 2ZM9 4v14M15 6v14',
  lega: 'M7 4h10v4a5 5 0 0 1-10 0ZM7 5H4v1a4 4 0 0 0 4 4M17 5h3v1a4 4 0 0 1-4 4M12 13v4M8 20h8M12 17c-2 0-3 1-3 3h6c0-2-1-3-3-3Z',
}
defineProps<{ name: string }>()
</script>

<template><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path :d="P[name]" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" /></svg></template>
