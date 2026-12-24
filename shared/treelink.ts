// The links of the official site, for the passive tree and for the atlas: Path of Building and other planners write the same format.
const SITE = 'https://www.pathofexile.com/'
export interface TreeLink { code: string; class: number; ascendancy: number; nodes: number[]; /** those grown by cluster jewels */ grown: number[]; picks: Record<number, number> }

/** Null when the text is something else. */
export function readTreeLink(link: string): TreeLink | null {
  const code = link.trim().split(/[?#]/)[0].split('/').filter(Boolean).at(-1) ?? ''
  let b: number[]
  try { b = [...atob(code.replace(/-/g, '+').replace(/_/g, '/'))].map(c => c.charCodeAt(0)) } catch { return null }
  if (b.length < 8 || b.length > 4000 || b[0] || b[1] || b[2] || b[3] < 4 || b[3] > 6) return null
  let at = 4
  const read = (n: number) => { if (at + n > b.length) throw new Error('Il link è incompleto.'); let v = 0; for (let i = 0; i < n; i++) v = v * 256 + b[at++]; return v }
  const cls = read(1), ascendancy = read(1)
  // links from before cluster jewels only have a list
  if (b[3] === 4) { read(1); const nodes: number[] = []; while (at < b.length) nodes.push(read(2)); return { code, class: cls, ascendancy, nodes: [...new Set(nodes)], grown: [], picks: {} } }
  const nodes = Array.from({ length: read(1) }, () => read(2)), picks: Record<number, number> = {}
  const grown = Array.from({ length: read(1) }, () => read(2))
  if (at < b.length) for (let n = read(1); n > 0; n--) { const effect = read(2); picks[read(2)] = effect }
  return { code, class: cls, ascendancy, nodes: [...new Set(nodes)], grown, picks }
}

export function writeTreeLink(page: string, t: { class?: number; ascendancy?: number; nodes: number[]; picks?: Record<number, number> }) {
  const two = (n: number) => [n >> 8, n & 255], chosen = t.nodes.filter(id => t.picks?.[id] !== undefined)
  const bytes = [0, 0, 0, 6, t.class ?? 0, t.ascendancy ?? 0, t.nodes.length, ...t.nodes.flatMap(two), 0, chosen.length, ...chosen.flatMap(id => [...two(t.picks![id]), ...two(id)])]
  return `${SITE}${page}/${btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_')}`
}
