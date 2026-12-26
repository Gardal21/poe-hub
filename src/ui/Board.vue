<script setup lang="ts">
import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, reactive, ref, watch } from 'vue'

/** `w` is the width in twelfths of the page, `h` a fixed height in pixels (the content scrolls); without it the panel grows. */
export interface PanelDef { id: string; title: string; w: number; h?: number; /** stays in sight while the long panel with this id scrolls past */ beside?: string }
interface Saved { id: string; w?: number; h?: number | null; closed?: boolean; hidden?: boolean }

const props = defineProps<{ id: string; panels: PanelDef[] }>()
const KEY = `board:${props.id}`
const read = (): Saved[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') } catch { return [] } }
const saved = ref<Saved[]>(read())
watch(saved, v => localStorage.setItem(KEY, JSON.stringify(v)), { deep: true })

/** Saved order first; panels added by a later version go where they were designed to be. */
const order = computed(() => {
  const known = saved.value.map(s => s.id).filter(id => props.panels.some(p => p.id === id))
  props.panels.forEach((p, i) => { if (!known.includes(p.id)) known.splice(Math.min(i, known.length), 0, p.id) })
  return known
})
const list = computed(() => order.value.map(id => {
  const def = props.panels.find(p => p.id === id)!, s = saved.value.find(x => x.id === id)
  return { ...def, w: s?.w ?? def.w, h: s?.h === null ? undefined : s?.h ?? def.h, closed: !!s?.closed, hidden: !!s?.hidden }
}))
const shown = computed(() => list.value.filter(p => !p.hidden))
function set(id: string, change: Partial<Saved>) {
  // writing one change fixes the whole order, so nothing jumps later
  saved.value = order.value.map(x => ({ ...saved.value.find(s => s.id === x), id: x, ...(x === id ? change : {}) }))
}
function move(id: string, before: string | null) {
  const rest = order.value.filter(x => x !== id), at = before ? rest.indexOf(before) : rest.length
  rest.splice(at, 0, id)
  saved.value = rest.map(x => ({ ...saved.value.find(s => s.id === x), id: x }))
}
/** Panels glide to their new place where the browser knows how; they have a name only meanwhile, because a name puts menus under the next panel. */
const gliding = ref(false)
function glide(change: () => void) {
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return change()
  gliding.value = true
  void nextTick(() => document.startViewTransition(async () => { change(); await nextTick() }).finished.finally(() => { gliding.value = false }))
}
function step(id: string, by: 1 | -1) {
  const ids = shown.value.map(p => p.id), i = ids.indexOf(id) + by
  if (i < 0 || i >= ids.length) return
  glide(() => move(id, by < 0 ? ids[i] : ids[i + 1] ?? null))
}
/** Brings a panel into view, also when it was closed or hidden. */
async function show(id: string) {
  const p = list.value.find(x => x.id === id)
  if (p?.closed || p?.hidden) { set(id, { closed: false, hidden: false }); await nextTick() }
  const el = document.querySelector<HTMLElement>(`[data-panel=${id}]`)
  el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  // panels that have just come find their place a moment later: the page goes after them
  for (let i = 0, top = el?.offsetTop; el && i < 8; i++) {
    await new Promise(r => setTimeout(r, 120))
    if (el.offsetTop !== top) { top = el.offsetTop; el.scrollIntoView({ behavior: 'smooth', block: 'start' }) }
  }
}
defineExpose({ show })
const reset = () => { localStorage.removeItem(KEY); saved.value = []; closeMenus() }

// ---- packing: every panel takes as many short rows as it is tall
const ROW = 4, GAP = 16
const spans = reactive<Record<string, number>>({})
const grid = ref<HTMLElement>()
const seen = new ResizeObserver(entries => { for (const e of entries) { const el = e.target as HTMLElement; spans[el.dataset.panel!] = Math.ceil((el.offsetHeight + GAP) / ROW) } })
const observe = () => nextTick(() => { seen.disconnect(); grid.value?.querySelectorAll<HTMLElement>(':scope > section').forEach(el => seen.observe(el)) })
watch(() => shown.value.map(p => p.id).join(), observe)

/** Takes the whole height of the panel it stays beside, and slides along it; not when it is wider than what is left there. */
const along = (p: PanelDef & { closed: boolean }) => { const q = p.beside && !p.closed ? shown.value.find(x => x.id === p.beside) : undefined; return q && q.w + p.w <= 12 && !q.closed && (spans[q.id] ?? 0) > (spans[p.id] ?? 0) ? spans[q.id] : 0 }

// ---- moving and resizing by hand
const drag = ref<{ id: string; over: string | null; after: boolean } | null>(null)
function startDrag(e: PointerEvent, id: string) {
  if (e.button !== 0) return
  e.preventDefault()
  const el = e.currentTarget as HTMLElement
  el.setPointerCapture(e.pointerId)
  drag.value = { id, over: null, after: false }
  const onMove = (m: PointerEvent) => {
    const t = document.elementsFromPoint(m.clientX, m.clientY).map(x => x.closest<HTMLElement>('[data-panel]')).find(x => x && x.dataset.panel !== id && grid.value!.contains(x))
    if (!t) { drag.value = { id, over: null, after: false }; return }
    const r = t.getBoundingClientRect(), wide = r.width > grid.value!.clientWidth * 0.9
    drag.value = { id, over: t.dataset.panel!, after: wide ? m.clientY > r.top + r.height / 2 : m.clientX > r.left + r.width / 2 }
  }
  const end = () => {
    el.removeEventListener('pointermove', onMove)
    const d = drag.value
    drag.value = null
    if (d?.over) { const ids = order.value.filter(x => x !== id); glide(() => move(id, d.after ? ids[ids.indexOf(d.over!) + 1] ?? null : d.over)) }
  }
  el.addEventListener('pointermove', onMove)
  el.addEventListener('pointerup', end, { once: true })
  el.addEventListener('pointercancel', () => { drag.value = null }, { once: true })
}
function startSize(e: PointerEvent, id: string) {
  e.preventDefault()
  const el = e.currentTarget as HTMLElement, box = el.closest<HTMLElement>('[data-panel]')!, r = box.getBoundingClientRect(), y0 = e.clientY
  const col = (grid.value!.clientWidth + GAP) / 12
  el.setPointerCapture(e.pointerId)
  const onMove = (m: PointerEvent) => {
    const w = Math.min(12, Math.max(3, Math.round((m.clientX - r.left + GAP) / col)))
    const h = Math.abs(m.clientY - y0) > 12 ? Math.max(140, Math.round((m.clientY - r.top) / 8) * 8) : undefined
    set(id, h ? { w, h } : { w })
  }
  el.addEventListener('pointermove', onMove)
  el.addEventListener('pointerup', () => el.removeEventListener('pointermove', onMove), { once: true })
}

/** The button in the header belongs to the page on screen, not to those kept alive behind it. */
const live = ref(true)
onActivated(() => { live.value = true; observe() })
onDeactivated(() => { live.value = false })
const root = ref<HTMLElement>()
function closeMenus(except?: Node) { document.querySelectorAll<HTMLDetailsElement>('details.menu[open]').forEach(d => { if (!except || !d.contains(except)) d.open = false }) }
const outside = (e: Event) => closeMenus(e.target as Node)
const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape') closeMenus() }
onMounted(() => { observe(); addEventListener('pointerdown', outside); addEventListener('keydown', onEsc) })
onUnmounted(() => { seen.disconnect(); removeEventListener('pointerdown', outside); removeEventListener('keydown', onEsc) })
const WIDTHS = [[4, '⅓'], [6, '½'], [8, '⅔'], [12, 'Intera']] as const
</script>

<template>
  <div ref="root">
    <Teleport v-if="live" defer to="#board-tools">
      <details class="menu">
        <summary class="button">Pannelli</summary>
        <div class="pop">
          <p class="muted small">Trascina un pannello dal titolo, ridimensionalo dall'angolo. La disposizione resta salvata.</p>
          <label v-for="p in list" :key="p.id" class="inline"><input type="checkbox" :checked="!p.hidden" @change="glide(() => set(p.id, { hidden: !p.hidden }))" /> {{ p.title }}</label>
          <button class="quiet" @click="reset">Ripristina la disposizione</button>
        </div>
      </details>
    </Teleport>
    <div ref="grid" class="board" :class="{ dragging: drag }">
      <section
        v-for="p in shown" :key="p.id" class="panel" :data-panel="p.id" :aria-label="p.title"
        :class="{ moved: drag?.id === p.id, before: drag?.over === p.id && !drag.after, after: drag?.over === p.id && drag.after, closed: p.closed, along: along(p) }"
        :style="{ '--w': p.w, '--span': along(p) || (spans[p.id] ?? 60), '--i': shown.indexOf(p), viewTransitionName: gliding ? `p-${id}-${p.id}` : undefined }"
      >
        <header>
          <h2 title="Trascina per spostare" @pointerdown="startDrag($event, p.id)"><span class="grip" aria-hidden="true" />{{ p.title }}</h2>
          <div class="tools"><slot :name="`${p.id}-tools`" /></div>
          <button class="fold" :aria-expanded="!p.closed" :aria-label="p.closed ? `Apri ${p.title}` : `Riduci ${p.title}`" @click="glide(() => set(p.id, { closed: !p.closed }))"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" /></svg></button>
          <details class="menu">
            <summary :aria-label="`Opzioni di ${p.title}`"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3 8h.01M8 8h.01M13 8h.01" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" /></svg></summary>
            <div class="pop">
              <div class="segmented" role="group" aria-label="Larghezza"><button v-for="[w, t] in WIDTHS" :key="w" :aria-pressed="p.w === w" @click="glide(() => set(p.id, { w }))">{{ t }}</button></div>
              <button class="quiet" @click="step(p.id, -1)">Sposta prima</button>
              <button class="quiet" @click="step(p.id, 1)">Sposta dopo</button>
              <button v-if="p.h" class="quiet" @click="set(p.id, { h: null })">Altezza automatica</button>
              <button class="quiet" @click="glide(() => set(p.id, { hidden: true }))">Nascondi</button>
            </div>
          </details>
        </header>
        <div v-show="!p.closed" class="body" :style="p.h ? { height: `${p.h}px`, overflow: 'auto' } : undefined"><slot :name="p.id" /></div>
        <span v-if="!p.closed" class="corner" title="Trascina per ridimensionare, doppio clic per l'altezza automatica" @pointerdown="startSize($event, p.id)" @dblclick="set(p.id, { h: null })" />
      </section>
    </div>
    <p v-if="!shown.length" class="empty">Hai nascosto tutti i pannelli. Riaccendili da «Pannelli», in alto a destra.</p>
  </div>
</template>

<style scoped>
.board { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); grid-auto-rows: 4px; grid-auto-flow: row dense; column-gap: 16px; }
.panel { position: relative; grid-column: span var(--w); grid-row: span var(--span); align-self: start; min-width: 0; background: var(--surface); border: 1px solid var(--line); border-radius: 10px; }
.panel > header { display: flex; align-items: center; gap: .35rem; min-height: 46px; padding: .35rem .5rem .35rem .9rem; border-bottom: 1px solid var(--line); }
.panel.along { position: sticky; top: 14px; max-height: calc(100vh - 28px); overflow: auto; }
.panel { animation: rise .28s cubic-bezier(.2, .8, .3, 1) backwards; animation-delay: calc(min(var(--i), 6) * 22ms); }
.panel.closed > header { border-bottom-color: transparent; }
h2 { flex: 1; min-width: 0; font: 600 1rem/1.25 var(--display); font-stretch: 88%; letter-spacing: .01em; cursor: grab; touch-action: none; user-select: none; display: flex; align-items: center; gap: .55rem; padding: .3rem 0; }
.grip { flex: none; width: 8px; height: 14px; opacity: .35; background: radial-gradient(circle, currentColor 1.1px, transparent 1.4px) 0 0 / 4px 4.6px; }
h2:hover .grip { opacity: .9; }
.tools { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: .4rem; }
.fold, .menu summary:not(.button) { display: grid; place-items: center; width: 28px; height: 28px; padding: 0; border: 0; border-radius: 6px; background: none; color: var(--muted); cursor: pointer; }
.fold:hover, .menu summary:not(.button):hover { background: var(--raised); color: var(--text); }
.fold svg { transition: transform .16s; } .closed .fold svg { transform: rotate(-90deg); }
.body { padding: 1rem .9rem 1.1rem; }
.corner { position: absolute; right: 2px; bottom: 2px; width: 16px; height: 16px; cursor: nwse-resize; touch-action: none; opacity: 0; transition: opacity .16s; background: linear-gradient(135deg, transparent 50%, var(--line-strong) 50% 60%, transparent 60% 72%, var(--line-strong) 72% 82%, transparent 82%); border-radius: 0 0 8px; }
.panel:hover .corner { opacity: 1; }
.dragging { cursor: grabbing; } .moved { opacity: .45; }
.before::before, .after::before { content: ''; position: absolute; inset-block: 0; width: 3px; border-radius: 2px; background: var(--accent); }
.before::before { left: -10px; } .after::before { right: -10px; }
@media (max-width: 900px) {
  .board { grid-auto-rows: auto; row-gap: 14px; } .panel { grid-column: 1 / -1; grid-row: auto; } .panel.along { position: relative; top: 0; max-height: none; overflow: visible; } .corner { display: none; }
  h2 { cursor: default; touch-action: auto; pointer-events: none; } .grip { display: none; }
}
</style>
