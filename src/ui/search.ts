import { computed, ref } from 'vue'
import type { TreeNode } from '../../shared/types.ts'

/** Looks for nodes by name or by what they do; `read` tells both as they are now. */
export function useNodeSearch(nodes: () => Iterable<TreeNode>, read: (n: TreeNode) => { name: string; lines: string[] }) {
  const query = ref('')
  const words = computed(() => query.value.toLowerCase().split(/\s+/).filter(w => w.length > 1))
  const says = (text: string) => { const t = text.toLowerCase(); return words.value.every(w => t.includes(w)) }
  const BIG = ['Keystone', 'Notable']
  /** what is called that way comes before what only mentions it */
  const hits = computed(() => (words.value.length ? [...nodes()] : []).map(n => ({ n, ...read(n) })).filter(x => says([x.name, ...x.lines].join(' ')))
    .sort((x, y) => Number(says(y.name)) - Number(says(x.name)) || BIG.indexOf(y.n.type) - BIG.indexOf(x.n.type) || x.name.localeCompare(y.name)))
  const found = computed(() => hits.value.map(h => h.n.id))
  /** those worth a button: one for each name */
  const listed = computed(() => { const names = new Set<string>(); return hits.value.filter(h => h.n.type !== 'Normal' && !names.has(h.name) && names.add(h.name)).slice(0, 8).map(h => ({ id: h.n.id, name: h.name })) })
  return { query, words, says, found, listed }
}
