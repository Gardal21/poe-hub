<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import type { TreeNode } from '../../shared/types.ts'

/**
 * A tree of passives on a canvas: taken nodes, the ones to take and the ones to give back. Drag to move, wheel or two fingers to zoom.
 * It decides nothing: a click or a tap tells which node was meant, resting the mouse on one tells it is being looked at.
 */
const props = defineProps<{
  tree: { nodes: TreeNode[]; links: [number, number][] }; label: string
  taken: number[]; add?: number[]; drop?: number[]; focus?: number | null
  /** nodes in the order they are taken: numbered on the map */
  walk?: number[]
  /** results of a search */
  found?: number[]
  /** nodes that only this build has */
  grown?: { nodes: TreeNode[]; links: [number, number][] }
  /** what a node is, when it is not what the tree says */
  own?: Record<string, { name: string; lines: string[] }>
  /** PoE 2: nodes taken for one weapon set */
  sets?: Record<string, number>
  /** ascendancies sit far from the tree in the data: only these are worth drawing */
  ascendancies?: string[]
  start?: { id: number; name: string }
  /** names of the regions, shown from far away */
  regions?: { x: number; y: number; name: string }[]
}>()
const emit = defineEmits<{ pick: [id: number, touch: boolean]; hover: [id: number | null] }>()
const canvas = ref<HTMLCanvasElement>(), box = ref<HTMLElement>()
const view = { x: 0, y: 0, k: .05 }
let w = 0, h = 0
const all = computed(() => (props.grown ? [...props.tree.nodes, ...props.grown.nodes] : props.tree.nodes))
const links = computed(() => (props.grown ? [...props.tree.links, ...props.grown.links] : props.tree.links))
const byId = computed(() => new Map(all.value.map(n => [n.id, n])))
/** nodes without links are campaign rewards, not points of the tree */
const linked = computed(() => new Set(links.value.flat()))
const HIDDEN = ['OnlyImage', 'ClassStart', 'AscendClassStart']
const nodes = computed(() => { const shown = new Set(props.ascendancies); return all.value.filter(n => !HIDDEN.includes(n.type) && (linked.value.has(n.id) || n.weaponSet) && (!n.ascendancy || shown.has(n.ascendancy))) })
const visible = computed(() => new Set(nodes.value.map(n => n.id)))
const tip = ref<{ x: number; y: number; id: number } | null>(null)
const SIZE: Record<string, number> = { Normal: 26, Notable: 52, Keystone: 80, Socket: 50, Mastery: 40 }
const named = (n: TreeNode) => props.own?.[n.id]?.name ?? n.name

function draw() {
  const c = canvas.value
  if (!c || !w) return
  const g = c.getContext('2d')!, dpr = devicePixelRatio || 1, css = getComputedStyle(c), v = (n: string) => css.getPropertyValue(n).trim()
  const col = { line: v('--line-strong'), dim: v('--context'), on: v('--accent'), add: v('--series-1'), drop: v('--down'), found: v('--warn'), bg: v('--sunk'), text: v('--text'), muted: v('--muted'), sets: [v('--accent'), v('--series-2'), v('--magic')] }
  g.setTransform(dpr, 0, 0, dpr, 0, 0)
  g.clearRect(0, 0, w, h)
  g.setTransform(dpr * view.k, 0, 0, dpr * view.k, dpr * (w / 2 - view.x * view.k), dpr * (h / 2 - view.y * view.k))
  const taken = new Set(props.taken), add = new Set(props.add), drop = new Set(props.drop), found = new Set(props.found), px = 1 / view.k
  const layer = (test: (a: number, b: number) => boolean, color: string, width: number, alpha = 1) => {
    g.beginPath()
    for (const [a, b] of links.value) if (visible.value.has(a) && visible.value.has(b) && test(a, b)) { const p = byId.value.get(a)!, q = byId.value.get(b)!; g.moveTo(p.x, p.y); g.lineTo(q.x, q.y) }
    g.strokeStyle = color; g.lineWidth = Math.max(width, px * (width > 10 ? 2 : .7)); g.globalAlpha = alpha; g.stroke(); g.globalAlpha = 1
  }
  const near = (s: Set<number>) => (a: number, b: number) => (s.has(a) || s.has(b)) && (s.has(a) || taken.has(a)) && (s.has(b) || taken.has(b))
  layer((a, b) => !(taken.has(a) && taken.has(b)), col.line, 6, .55)
  layer((a, b) => taken.has(a) && taken.has(b), col.on, 16)
  if (add.size) layer(near(add), col.add, 20)
  if (drop.size) layer(near(drop), col.drop, 20)
  const start = props.start && byId.value.get(props.start.id)
  if (start) { g.beginPath(); g.arc(start.x, start.y, Math.max(110, 7 * px), 0, 7); g.fillStyle = col.bg; g.fill(); g.strokeStyle = col.on; g.lineWidth = Math.max(16, 1.5 * px); g.stroke() }
  for (const n of nodes.value) {
    const on = taken.has(n.id), a = add.has(n.id), d = drop.has(n.id), hit = found.has(n.id), hot = on || a || d
    if (!hot && !hit && n.type === 'Normal' && view.k < .035) continue
    const r = Math.max(SIZE[n.type] ?? 26, px * (hot || hit ? (n.type === 'Normal' ? 2.4 : 4) : n.type === 'Normal' ? .8 : 1.8)) * (n.id === props.focus ? 1.5 : 1)
    g.beginPath()
    if (n.type === 'Keystone') { g.moveTo(n.x, n.y - r); g.lineTo(n.x + r, n.y); g.lineTo(n.x, n.y + r); g.lineTo(n.x - r, n.y); g.closePath() }
    else if (n.type === 'Socket') g.rect(n.x - r * .8, n.y - r * .8, r * 1.6, r * 1.6)
    else g.arc(n.x, n.y, r, 0, 7)
    g.fillStyle = d ? col.drop : a ? col.add : on ? col.sets[props.sets?.[n.id] ?? 0] ?? col.on : col.bg
    g.fill()
    if (!hot || n.type !== 'Normal') { g.strokeStyle = hot ? col.bg : hit ? col.found : col.dim; g.lineWidth = Math.max(5, px); g.stroke() }
    if (hit || n.id === props.focus) { g.beginPath(); g.arc(n.x, n.y, r * 1.9, 0, 7); g.strokeStyle = hit ? col.found : col.add; g.lineWidth = Math.max(10, 2 * px); g.stroke() }
  }
  names(g, dpr, col, taken, found, start)
  if (props.walk?.length && view.k > .02) for (const [i, id] of props.walk.entries()) {
    const n = byId.value.get(id)
    if (!n) continue
    const x = (n.x - view.x) * view.k + w / 2, y = (n.y - view.y) * view.k + h / 2, r = Math.max((SIZE[n.type] ?? 26) * view.k, 9)
    g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = col.add; g.fill(); g.strokeStyle = col.bg; g.lineWidth = 2; g.stroke()
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = col.bg; g.font = `700 ${Math.min(15, r * 1.25)}px ${getComputedStyle(c).fontFamily}`; g.fillText(String(i + 1), x, y + .5)
  }
}
/** Names are as large as the text of the page at every zoom, and give way to each other: what was searched first, then what is taken. */
function names(g: CanvasRenderingContext2D, dpr: number, col: Record<string, unknown>, taken: Set<number>, found: Set<number>, start?: TreeNode) {
  g.setTransform(dpr, 0, 0, dpr, 0, 0)
  g.textAlign = 'center'; g.textBaseline = 'top'; g.lineJoin = 'round'
  const used: [number, number, number, number][] = []
  const write = (x: number, y: number, r: number, text: string, color: unknown, font: string) => {
    const sx = (x - view.x) * view.k + w / 2, sy = (y - view.y) * view.k + h / 2 + r * view.k + 4
    if (sx < -80 || sx > w + 80 || sy < -20 || sy > h) return
    g.font = font
    const half = g.measureText(text).width / 2 + 4
    if (used.some(([a, b, c, d]) => sx - half < c && sx + half > a && sy < d && sy + 15 > b)) return
    used.push([sx - half, sy, sx + half, sy + 15])
    g.strokeStyle = col.bg as string; g.lineWidth = 3.5; g.strokeText(text, sx, sy)
    g.fillStyle = color as string; g.fillText(text, sx, sy)
  }
  const font = getComputedStyle(canvas.value!).fontFamily
  if (start) write(start.x, start.y, 110, props.start!.name, col.on, `600 13px ${font}`)
  if (view.k < .13) for (const r of props.regions ?? []) write(r.x, r.y, 0, r.name, col.muted, `600 12px ${font}`)
  const asked = props.walk?.length && byId.value.get(props.walk.at(-1)!)
  if (asked) write(asked.x, asked.y, (SIZE[asked.type] ?? 26) + 6, named(asked), col.add, `600 13px ${font}`)
  const big = nodes.value.filter(n => found.has(n.id) || (n.type === 'Keystone' && view.k > .06) || (n.type === 'Notable' && view.k > .1))
  for (const n of [...big.filter(n => found.has(n.id)), ...big.filter(n => !found.has(n.id) && taken.has(n.id)), ...big.filter(n => !found.has(n.id) && !taken.has(n.id))].slice(0, 260))
    write(n.x, n.y, SIZE[n.type] ?? 26, named(n), found.has(n.id) ? col.found : taken.has(n.id) ? col.text : col.muted, `12px ${font}`)
}
let frame = 0
const paint = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(draw) }

const MIN = .012, MAX = .6
let glide = 0
/** Moves the view there, showing the way unless asked not to. */
function go(x: number, y: number, k: number, quick = false) {
  cancelAnimationFrame(glide)
  if (quick || matchMedia('(prefers-reduced-motion: reduce)').matches) { Object.assign(view, { x, y, k }); return paint() }
  const from = { ...view }, began = performance.now()
  const step = (now: number) => {
    const t = Math.min(1, Math.max(0, (now - began) / 260)), e = 1 - (1 - t) ** 3
    view.x = from.x + (x - from.x) * e; view.y = from.y + (y - from.y) * e; view.k = from.k * (k / from.k) ** e
    draw()
    if (t < 1) glide = requestAnimationFrame(step)
  }
  glide = requestAnimationFrame(step)
}
function fit(ids: number[], pad = 1.12, quick = false) {
  const l = ids.map(i => byId.value.get(i)).filter(n => n && (visible.value.has(n.id) || n.id === props.start?.id)) as TreeNode[]
  if (!l.length || !w) return
  const xs = l.map(n => n.x), ys = l.map(n => n.y), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
  go((x0 + x1) / 2, (y0 + y1) / 2, Math.min(.22, w / Math.max(1500, (x1 - x0) * pad), h / Math.max(1500, (y1 - y0) * pad)), quick)
}
const mainNodes = () => { const own = props.taken.filter(i => !byId.value.get(i)?.ascendancy); return own.length > 5 ? own : nodes.value.filter(n => !n.ascendancy).map(n => n.id) }
const home = (quick = false) => fit(mainNodes(), 1.12, quick)
const toAscendancy = () => fit(nodes.value.filter(n => n.ascendancy).map(n => n.id), 1.3)
function zoom(f: number, cx = w / 2, cy = h / 2) {
  cancelAnimationFrame(glide)
  const k = Math.min(MAX, Math.max(MIN, view.k * f))
  view.x += (cx - w / 2) * (1 / view.k - 1 / k); view.y += (cy - h / 2) * (1 / view.k - 1 / k); view.k = k
  paint()
}
const at = (e: PointerEvent | WheelEvent) => { const r = canvas.value!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top } }
const wheel = (e: WheelEvent) => { const p = at(e); zoom(Math.exp(-e.deltaY * .0016), p.x, p.y) }

/** fingers or buttons held down: one moves the map, two zoom it */
const held = new Map<number, { x: number; y: number }>()
let moved = false
function down(e: PointerEvent) {
  if (e.pointerType === 'mouse' && e.button !== 0) return
  cancelAnimationFrame(glide)
  if (!held.size) moved = false
  held.set(e.pointerId, at(e))
  try { canvas.value!.setPointerCapture(e.pointerId) } catch { /* the pointer is already gone */ }
}
function move(e: PointerEvent) {
  const was = held.get(e.pointerId), now = at(e)
  if (!was) { if (e.pointerType !== 'touch') look(now); return }
  if (held.size === 2) {
    const [a, b] = [...held.entries()].map(([id, p]) => (id === e.pointerId ? now : p)), [c, d] = [...held.values()]
    const apart = (p: { x: number; y: number }, q: { x: number; y: number }) => Math.max(20, Math.hypot(p.x - q.x, p.y - q.y))
    const before = { x: (c.x + d.x) / 2, y: (c.y + d.y) / 2 }, after = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    view.x -= (after.x - before.x) / view.k; view.y -= (after.y - before.y) / view.k
    moved = true
    held.set(e.pointerId, now)
    return zoom(apart(a, b) / apart(c, d), after.x, after.y)
  }
  // a finger is never still: it takes a few points to mean a movement
  if (!moved && Math.hypot(now.x - was.x, now.y - was.y) < (e.pointerType === 'touch' ? 9 : 4)) return
  moved = true
  tip.value = null
  view.x -= (now.x - was.x) / view.k; view.y -= (now.y - was.y) / view.k
  held.set(e.pointerId, now)
  paint()
}
function up(e: PointerEvent) {
  if (!held.delete(e.pointerId) || moved || held.size) return
  const n = under(at(e), e.pointerType === 'touch' ? 24 : 14)
  if (n) emit('pick', n.id, e.pointerType === 'touch')
}
function under(p: { x: number; y: number }, reach: number) {
  const x = view.x + (p.x - w / 2) / view.k, y = view.y + (p.y - h / 2) / view.k
  let best: TreeNode | null = null, d = (reach / view.k) ** 2
  for (const n of nodes.value) {
    // a node drawn larger than the reach of the mouse is hit anywhere
    const q = (n.x - x) ** 2 + (n.y - y) ** 2, own = (SIZE[n.type] ?? 26) ** 2
    if (q < Math.max(d, best ? 0 : own)) { d = q; best = n }
  }
  return best
}
function look(p: { x: number; y: number }) {
  const n = under(p, 14)
  if ((n?.id ?? null) !== (tip.value?.id ?? null)) emit('hover', n?.id ?? null)
  tip.value = n ? { x: p.x, y: p.y, id: n.id } : null
}
const away = () => { if (tip.value) emit('hover', null); tip.value = null }
const seen = computed(() => {
  const n = tip.value && byId.value.get(tip.value.id)
  return n ? { ...n, name: named(n), lines: props.own?.[n.id]?.lines ?? n.lines ?? [], what: props.taken.includes(n.id) ? 'preso' : '' } : null
})

let ro: ResizeObserver
onMounted(() => {
  ro = new ResizeObserver(([e]) => {
    const first = !w
    w = e.contentRect.width; h = e.contentRect.height
    const c = canvas.value!, dpr = devicePixelRatio || 1
    c.width = w * dpr; c.height = h * dpr
    if (first) home(true); else paint()
  })
  ro.observe(box.value!)
})
onUnmounted(() => { ro.disconnect(); cancelAnimationFrame(frame); cancelAnimationFrame(glide) })
watch(() => props.tree, () => home(true))
watch(() => props.focus, id => { if (id && byId.value.has(id)) fit([id, ...(props.add ?? []), ...(props.drop ?? [])], 1.5); else paint() })
watch(() => [props.taken, props.add, props.drop, props.walk, props.found, props.grown, props.own, props.sets, props.ascendancies, props.start], paint)
/** On a phone the map can be off the screen when something is looked up. */
const bring = () => { if (matchMedia('(max-width: 760px)').matches) box.value?.scrollIntoView({ block: 'start', behavior: 'smooth' }) }
defineExpose({ bring, fit, home, toAscendancy })
</script>

<template>
  <div ref="box" class="map">
    <canvas ref="canvas" role="img" :aria-label="label" :class="{ over: tip }" @wheel.prevent="wheel" @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="held.delete($event.pointerId)" @pointerleave="away" />
    <div class="ctl"><button aria-label="Ingrandisci" @click="zoom(1.5)">+</button><button aria-label="Rimpicciolisci" @click="zoom(1 / 1.5)">−</button><button @click="home()">Centra</button><button v-if="ascendancies?.length" @click="toAscendancy">Ascendancy</button></div>
    <div v-if="tip && seen" class="tip" :style="{ left: `${Math.max(0, Math.min(tip.x + 14, w - 290))}px`, ...(tip.y > h * .6 ? { bottom: `${h - tip.y + 14}px` } : { top: `${tip.y + 14}px` }) }">
      <b>{{ seen.name }}</b><span v-if="seen.what" class="muted small">, {{ seen.what }}</span>
      <p v-for="l in seen.lines" :key="l" class="small mod">{{ l }}</p>
      <slot name="tip" :node="seen" />
    </div>
  </div>
</template>

<style scoped>
.map { position: relative; scroll-margin-top: .6rem; height: 100%; min-height: 320px; background: radial-gradient(circle at 50% 50%, var(--raised), var(--sunk) 70%); border-radius: 8px; overflow: hidden; }
canvas { position: absolute; inset: 0; width: 100%; height: 100%; touch-action: none; cursor: grab; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; } canvas.over { cursor: pointer; } canvas:active { cursor: grabbing; }
.ctl { position: absolute; right: .6rem; bottom: .6rem; display: flex; gap: .3rem; } .ctl button { padding: .2rem .65rem; }
.tip { position: absolute; width: max-content; max-width: 280px; pointer-events: none; padding: .55rem .7rem; border-radius: 8px; background: var(--surface); border: 1px solid var(--line-strong); box-shadow: 0 8px 24px rgb(0 0 0 / .4); z-index: 2; }
.tip p { margin: .2rem 0 0; } .mod { color: #a9b4f5; }
@media (pointer: coarse) { .ctl button { padding: .45rem .8rem; } }
</style>
