import { computed, ref, watch, type Ref } from 'vue'
import type { BuildEntry, BuildSummary, TreeDraft, TreeEdit, TwoWay } from '../../shared/types.ts'
import { api } from '../lib.ts'
import { useAsk } from './store.ts'

/** A change of the tree with what it was called when it was made: after it, the tree no longer knows. */
export interface Step { edit: TreeEdit; text: string }
interface Needs { entry: Ref<BuildEntry | null>; summary: Ref<BuildSummary | null>; revision: Ref<string>; context: Ref<string | undefined>; madeAt: () => string | undefined }

/** Changes of the passive tree being tried: they live next to the build and never touch it until the user says so. */
export function createDraft({ entry, summary, revision, context, madeAt }: Needs) {
  const steps = ref<Step[]>([]), undone = ref<Step[]>([]), error = ref(''), busy = ref(0)
  const key = computed(() => (entry.value ? `tree:${entry.value.id}` : ''))
  watch(key, k => { undone.value = []; error.value = ''; try { steps.value = JSON.parse(localStorage.getItem(k) ?? '[]') } catch { steps.value = [] } }, { immediate: true, flush: 'sync' })
  function set(list: Step[]) {
    steps.value = list
    if (list.length) localStorage.setItem(key.value, JSON.stringify(list)); else localStorage.removeItem(key.value)
  }
  const edits = computed(() => steps.value.map(s => s.edit))

  // what was asked last: looking at a node and then taking it is one question
  const kept = new Map<string, Promise<unknown>>()
  /** `quiet` is for what the mouse goes over: the page does not show it is waiting. */
  function ask<T>(list: TreeEdit[], more: object = {}, quiet = false, signal?: AbortSignal): Promise<T> {
    const params = { edits: list, with: context.value, ...more }, k = `${revision.value}/${context.value ? madeAt() : ''}/${JSON.stringify(params)}`
    const known = kept.get(k)
    if (known) return known as Promise<T>
    const p = api<T>('/build/run', { id: entry.value!.id, cmd: 'draft', params }, { quiet, signal })
    kept.set(k, p)
    p.catch(() => { if (kept.get(k) === p) kept.delete(k) })
    if (kept.size > 80) kept.delete(kept.keys().next().value!)
    return p
  }
  const now = useAsk(() => [entry.value?.id, revision.value, context.value, edits.value], signal => (summary.value ? ask<TreeDraft>(edits.value, {}, false, signal) : Promise.resolve(null)),
    () => `${entry.value?.id}/${summary.value?.versions?.now.tree}`)
  // the build may have changed since: what can no longer be done is dropped, and said
  watch(now.data, d => {
    if (!d?.skipped?.length) return
    const lost = d.skipped.map(i => steps.value[i]?.text).filter(Boolean)
    set(steps.value.filter((_, i) => !d.skipped!.includes(i)))
    error.value = `Con la build di adesso non si può più fare: ${lost.join('; ')}.`
  })

  let last = Promise.resolve()
  /** Makes a change, unless the tree does not allow it. Those made one after the other wait for their turn. */
  function add(edit: TreeEdit, text: (after: TreeDraft, before: TreeDraft) => string, refused = 'Da qui questo nodo non si raggiunge.') {
    busy.value++
    return last = last.then(async () => {
      const before = await ask<TreeDraft>(edits.value), list = [...edits.value, edit], after = await ask<TreeDraft>(list)
      if (after.skipped?.includes(list.length - 1)) { error.value = refused; return }
      error.value = ''
      undone.value = []
      now.data.value = after
      set([...steps.value, { edit, text: text(after, before) }])
    }).catch(e => { error.value = (e as Error).message }).finally(() => { busy.value-- })
  }
  const undo = () => { const s = steps.value.at(-1); if (s) { undone.value = [...undone.value, s]; error.value = ''; set(steps.value.slice(0, -1)) } }
  const redo = () => { const s = undone.value.at(-1); if (s) { undone.value = undone.value.slice(0, -1); set([...steps.value, s]) } }
  const clear = () => { undone.value = []; error.value = ''; set([]) }
  /** What one more change would do, without making it. */
  const preview = (edit: TreeEdit, signal: AbortSignal) => ask<TreeDraft>([...edits.value, edit], {}, true, signal)
  /** The same for each value a node can be given. */
  const compare = (edit: TreeEdit, options: (string | number)[], signal: AbortSignal) => ask<{ list: (TwoWay | false)[] }>([...edits.value, edit], { options }, false, signal)
  return { steps, undone, edits, now, error, busy, add, undo, redo, clear, preview, compare }
}
