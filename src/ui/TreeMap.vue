<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import type { TreeData } from '../../shared/types.ts'

/** The passive tree on a canvas: taken nodes, the ones to take and the ones to give back. Drag to move, wheel to zoom. */
const props = defineProps<{ tree: TreeData; taken: number[]; add?: number[]; drop?: number[]; focus?: number | null }>()
const canvas = ref<HTMLCanvasElement>(), box = ref<HTMLElement>()
const view = { x: 0, y: 0, k: .05 }
let w = 0, h = 0, moved = false
const byId = computed(() => new Map(props.tree.nodes.map(n => [n.id, n])))
/** ascendancies sit far from the tree in the data: only the one in use is worth drawing */
const mine = computed(() => { const t = new Set(props.taken); return new Set(props.tree.nodes.filter(n => n.ascendancy && t.has(n.id)).map(n => n.ascendancy)) })
/** nodes without links are campaign rewards, not points of the tree */
const linked = computed(() => new Set(props.tree.links.flat()))
const nodes = computed(() => props.tree.nodes.filter(n => linked.value.has(n.id) && n.type !== 'OnlyImage' && n.type !== 'ClassStart' && n.type !== 'AscendClassStart' && (!n.ascendancy || mine.value.has(n.ascendancy))))
const visible = computed(() => new Set(nodes.value.map(n => n.id)))
const tip = ref<{ x: number; y: number; name: string; lines: string[]; what: string } | null>(null)
const SIZE: Record<string, number> = { Normal: 26, Notable: 52, Keystone: 80, Socket: 50, Mastery: 40 }

function draw() {
  const c = canvas.value
  if (!c || !w) return
  const g = c.getContext('2d')!, dpr = devicePixelRatio || 1, css = getComputedStyle(c), v = (n: string) => css.getPropertyValue(n).trim()
  const col = { line: v('--line-strong'), dim: v('--context'), on: v('--accent'), add: v('--series-1'), drop: v('--down'), bg: v('--sunk') }
  g.setTransform(dpr, 0, 0, dpr, 0, 0)
  g.clearRect(0, 0, w, h)
  g.setTransform(dpr * view.k, 0, 0, dpr * view.k, dpr * (w / 2 - view.x * view.k), dpr * (h / 2 - view.y * view.k))
  const taken = new Set(props.taken), add = new Set(props.add), drop = new Set(props.drop), px = 1 / view.k
  const layer = (test: (a: number, b: number) => boolean, color: string, width: number, alpha = 1) => {
    g.beginPath()
    for (const [a, b] of props.tree.links) if (visible.value.has(a) && visible.value.has(b) && test(a, b)) { const p = byId.value.get(a)!, q = byId.value.get(b)!; g.moveTo(p.x, p.y); g.lineTo(q.x, q.y) }
    g.strokeStyle = color; g.lineWidth = Math.max(width, px * (width > 10 ? 2 : .7)); g.globalAlpha = alpha; g.stroke(); g.globalAlpha = 1
  }
  const near = (s: Set<number>) => (a: number, b: number) => (s.has(a) || s.has(b)) && (s.has(a) || taken.has(a)) && (s.has(b) || taken.has(b))
  layer((a, b) => !(taken.has(a) && taken.has(b)), col.line, 6, .55)
  layer((a, b) => taken.has(a) && taken.has(b), col.on, 16)
  if (add.size) layer(near(add), col.add, 20)
  if (drop.size) layer(near(drop), col.drop, 20)
  for (const n of nodes.value) {
    const on = taken.has(n.id), a = add.has(n.id), d = drop.has(n.id), hot = on || a || d
    if (!hot && n.type === 'Normal' && view.k < .035) continue
    const r = Math.max(SIZE[n.type] ?? 26, px * (hot ? (n.type === 'Normal' ? 2.4 : 4) : n.type === 'Normal' ? .8 : 1.8)) * (n.id === props.focus ? 1.5 : 1)
    g.beginPath()
    if (n.type === 'Keystone') { g.moveTo(n.x, n.y - r); g.lineTo(n.x + r, n.y); g.lineTo(n.x, n.y + r); g.lineTo(n.x - r, n.y); g.closePath() } else g.arc(n.x, n.y, r, 0, 7)
    g.fillStyle = d ? col.drop : a ? col.add : on ? col.on : col.bg
    g.fill()
    if (!hot || n.type !== 'Normal') { g.strokeStyle = hot ? col.bg : col.dim; g.lineWidth = Math.max(5, px); g.stroke() }
    if (n.id === props.focus) { g.beginPath(); g.arc(n.x, n.y, r * 1.9, 0, 7); g.strokeStyle = col.add; g.lineWidth = Math.max(10, 2 * px); g.stroke() }
  }
}
let frame = 0
const paint = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(draw) }

function fit(ids: number[], pad = 1.12) {
  const l = ids.map(i => byId.value.get(i)).filter(n => n && visible.value.has(n.id)) as TreeData['nodes']
  if (!l.length || !w) return
  const xs = l.map(n => n.x), ys = l.map(n => n.y), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
  view.x = (x0 + x1) / 2; view.y = (y0 + y1) / 2
  view.k = Math.min(.22, w / Math.max(1500, (x1 - x0) * pad), h / Math.max(1500, (y1 - y0) * pad))
  paint()
}
const mainNodes = () => props.taken.filter(i => !byId.value.get(i)?.ascendancy)
const home = () => fit(mainNodes())
function zoom(f: number, cx = w / 2, cy = h / 2) {
  const k = Math.min(.6, Math.max(.012, view.k * f))
  view.x += (cx - w / 2) * (1 / view.k - 1 / k); view.y += (cy - h / 2) * (1 / view.k - 1 / k); view.k = k
  paint()
}
const wheel = (e: WheelEvent) => { const r = canvas.value!.getBoundingClientRect(); zoom(Math.exp(-e.deltaY * .0016), e.clientX - r.left, e.clientY - r.top) }
let from: { x: number; y: number } | null = null
function down(e: PointerEvent) { from = { x: e.clientX, y: e.clientY }; moved = false; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId) }
function move(e: PointerEvent) {
  if (from) {
    if (Math.abs(e.clientX - from.x) + Math.abs(e.clientY - from.y) > 3) moved = true
    view.x -= (e.clientX - from.x) / view.k; view.y -= (e.clientY - from.y) / view.k; from = { x: e.clientX, y: e.clientY }
    if (moved) tip.value = null
    return paint()
  }
  hover(e)
}
function hover(e: PointerEvent) {
  const r = canvas.value!.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top, x = view.x + (sx - w / 2) / view.k, y = view.y + (sy - h / 2) / view.k
  let best: TreeData['nodes'][number] | null = null, d = (14 / view.k) ** 2
  for (const n of nodes.value) { const q = (n.x - x) ** 2 + (n.y - y) ** 2; if (q < d) { d = q; best = n } }
  tip.value = best ? { x: sx, y: sy, name: best.name, lines: best.lines ?? [], what: props.add?.includes(best.id) ? 'da prendere' : props.drop?.includes(best.id) ? 'da lasciare' : props.taken.includes(best.id) ? 'preso' : '' } : null
}
let ro: ResizeObserver
onMounted(() => {
  ro = new ResizeObserver(([e]) => {
    const first = !w
    w = e.contentRect.width; h = e.contentRect.height
    const c = canvas.value!, dpr = devicePixelRatio || 1
    c.width = w * dpr; c.height = h * dpr
    if (first) home(); else paint()
  })
  ro.observe(box.value!)
})
onUnmounted(() => { ro.disconnect(); cancelAnimationFrame(frame) })
watch(() => props.tree, home)
watch(() => props.focus, id => { if (id && byId.value.has(id)) fit([id, ...(props.add ?? []), ...(props.drop ?? [])], 2.4); else paint() })
watch(() => [props.taken, props.add, props.drop], paint)
</script>

<template>
  <div ref="box" class="map">
    <canvas ref="canvas" role="img" aria-label="Albero dei talenti con i punti presi" @wheel.prevent="wheel" @pointerdown="down" @pointermove="move" @pointerup="from = null" @pointerleave="tip = null" />
    <div class="ctl"><button aria-label="Ingrandisci" @click="zoom(1.5)">+</button><button aria-label="Rimpicciolisci" @click="zoom(1 / 1.5)">−</button><button @click="home">Centra</button></div>
    <div v-if="tip" class="tip" :style="{ left: `${Math.min(tip.x + 14, Math.max(0, w - 250))}px`, top: `${tip.y + 14}px` }"><b>{{ tip.name }}</b><span v-if="tip.what" class="muted small">, {{ tip.what }}</span><p v-for="l in tip.lines" :key="l" class="small">{{ l }}</p></div>
  </div>
</template>

<style scoped>
.map { position: relative; height: 100%; min-height: 320px; background: radial-gradient(circle at 50% 50%, var(--raised), var(--sunk) 70%); border-radius: 8px; overflow: hidden; }
canvas { position: absolute; inset: 0; width: 100%; height: 100%; touch-action: none; cursor: grab; } canvas:active { cursor: grabbing; }
.ctl { position: absolute; right: .6rem; bottom: .6rem; display: flex; gap: .3rem; } .ctl button { padding: .2rem .65rem; }
.tip { position: absolute; z-index: 3; width: max-content; max-width: 240px; padding: .5rem .7rem; background: var(--raised); border: 1px solid var(--line-strong); border-radius: 8px; pointer-events: none; }
</style>
