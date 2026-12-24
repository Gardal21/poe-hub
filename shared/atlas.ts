import type { AtlasTree, TreeNode } from './types.ts'

/** What the page works out by itself about an atlas tree: the way to a node, what falls with it, what all of it gives, the links of the official site. */
export type Picks = Record<string, number | string>
const cost = (n?: TreeNode) => (n?.free ? 0 : 1)

export function graphOf(t: Pick<AtlasTree, 'nodes' | 'links' | 'jumps' | 'start'>) {
  const byId = new Map(t.nodes.map(n => [n.id, n])), near = new Map<number, number[]>()
  for (const [a, b] of [...t.links, ...t.jumps]) { near.set(a, [...near.get(a) ?? [], b]); near.set(b, [...near.get(b) ?? [], a]) }
  const next = (id: number) => near.get(id) ?? []

  /** Everything that can be reached from the start through `taken`. */
  function reached(taken: Iterable<number>, without?: number) {
    const mine = new Set(taken), seen = new Set([t.start]), queue = [t.start]
    if (without !== undefined) mine.delete(without)
    for (const id of queue) for (const n of next(id)) if (mine.has(n) && !seen.has(n)) { seen.add(n); queue.push(n) }
    seen.delete(t.start)
    return seen
  }
  /** The nodes to take to get to `id`, in order: the fewest and, among the ways that are as short, the one with most notables. */
  function way(taken: Iterable<number>, id: number): number[] | null {
    const from = [...new Set([t.start, ...taken])], best = new Map(from.map(x => [x, { far: 0, big: 0, by: 0 }]))
    for (let step = from, far = 1; step.length && !best.has(id); far++) {
      const found = new Set<number>()
      for (const a of step) for (const b of next(a)) {
        const n = byId.get(b), was = best.get(b)
        if (!n) continue
        const big = best.get(a)!.big + (n.type === 'Normal' ? 0 : 1)
        if (was && (was.far < far || was.big >= big)) continue
        best.set(b, { far, big, by: a })
        found.add(b)
      }
      step = [...found]
    }
    if (!best.has(id)) return null
    const path: number[] = []
    for (let at = id; best.get(at)!.far; at = best.get(at)!.by) path.unshift(at)
    return path
  }
  /** What goes away with a node: itself and all that only hangs from it. */
  const falls = (taken: number[], id: number) => { const stay = reached(taken, id); return taken.filter(x => !stay.has(x)) }
  const points = (ids: Iterable<number>) => [...ids].reduce((n, id) => n + cost(byId.get(id)), 0)
  return { byId, next, reached, way, falls, points }
}
export type AtlasGraph = ReturnType<typeof graphOf>

/** What a node says once the choice is made: the choice ends the last line. In PoE 2 the choices are not in the data, so what is kept is their text. */
export function told(n: TreeNode, picks: Picks) {
  const v = picks[n.id], lines = [...n.lines ?? []], choice = n.options?.find(o => o.value === v)?.lines ?? (typeof v === 'string' ? [v] : [])
  if (!choice.length) return lines
  const last = lines.pop()
  return [...lines, last ? `${last}${n.options ? ' ' : ': '}${choice[0]}` : choice[0], ...choice.slice(1)]
}

export interface Bonus { text: string; times: number }
/**
 * All the lines of a tree, with the equal ones added up: "3% increased X" three times is "9% increased X".
 * Only one number of a line is added, the percentage if there is one; the others have to be the same. "More" multiplies, so it is counted and not added.
 */
export function bonuses(lines: string[]): Bonus[] {
  const PERCENT = /[+-]?\d+(?:\.\d+)?(?=%)/, NUMBER = /[+-]?\d+(?:\.\d+)?/, sums = new Map<string, { sum: number; plus: string; times: number }>()
  for (const l of lines) {
    const m = /\b(more|less)\b/i.test(l) ? null : l.match(PERCENT) ?? l.match(NUMBER), key = m ? `${l.slice(0, m.index)}#${l.slice(m.index! + m[0].length)}` : l, s = sums.get(key) ?? { sum: 0, plus: '', times: 0 }
    sums.set(key, { sum: s.sum + Number(m?.[0] ?? 0), plus: m?.[0].startsWith('+') ? '+' : '', times: s.times + 1 })
  }
  return [...sums].map(([k, s]) => ({ text: k.replace('#', `${s.sum > 0 ? s.plus : ''}${Number(s.sum.toFixed(2))}`), times: s.times }))
}

// ---------------------------------------------------------------- links of the official site (PoE 1)

const SITE = 'https://www.pathofexile.com/fullscreen-atlas-skill-tree/'
/** version (4 bytes), class, ascendancy, nodes, cluster nodes, choices as (effect, node): the same bytes the site writes. */
export function atlasLink(taken: number[], picks: Picks) {
  const two = (n: number) => [n >> 8, n & 255], chosen = taken.filter(id => typeof picks[id] === 'number')
  const bytes = [0, 0, 0, 6, 0, 0, taken.length, ...taken.flatMap(two), 0, chosen.length, ...chosen.flatMap(id => [...two(picks[id] as number), ...two(id)])]
  return SITE + btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_')
}
export function readAtlasLink(link: string): { taken: number[]; picks: Picks } {
  const code = link.trim().split(/[?#]/)[0].split('/').filter(Boolean).at(-1) ?? ''
  let b: number[]
  try { b = [...atob(code.replace(/-/g, '+').replace(/_/g, '/'))].map(c => c.charCodeAt(0)) } catch { b = [] }
  let at = 0
  const read = (n: number) => { if (at + n > b.length) throw new Error('Il link è incompleto.'); let v = 0; for (let i = 0; i < n; i++) v = v * 256 + b[at++]; return v }
  if (b.length < 8 || b.length > 4000 || read(4) < 5 || b[3] > 6) throw new Error('Non è il link di un albero dell\'atlas del sito ufficiale.')
  read(2)
  const taken = Array.from({ length: read(1) }, () => read(2)), picks: Picks = {}
  for (let n = read(1); n > 0; n--) read(2)
  if (at < b.length) for (let n = read(1); n > 0; n--) { const effect = read(2); picks[read(2)] = effect }
  return { taken: [...new Set(taken)], picks }
}
