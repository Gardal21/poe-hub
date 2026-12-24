import { computed, ref, watch, type Ref } from 'vue'
import type { BuildEntry, BuildItem, BuildSummary, GemPick, TrialResult } from '../../shared/types.ts'
import type { ApiOptions } from '../lib.ts'
import { useAsk } from './store.ts'

/** `raw` null empties the slot. */
export interface TrialItem { raw: string | null; item: BuildItem | null }
interface Saved { items: Record<string, TrialItem>; gems: Record<number, GemPick[]> }
interface Needs {
  entry: Ref<BuildEntry | null>; summary: Ref<BuildSummary | null>; revision: Ref<string>
  ask: <T>(cmd: string, params?: object, o?: ApiOptions) => Promise<T>
}

/** Gear and gems being tried: they live next to the build and never touch it until the user says so. */
export function createTrial({ entry, summary, revision, ask }: Needs) {
  const state = ref<Saved>({ items: {}, gems: {} })
  const key = computed(() => (entry.value ? `trial:${entry.value.id}` : ''))
  watch(key, k => { try { state.value = JSON.parse(localStorage.getItem(k) ?? '') } catch { state.value = { items: {}, gems: {} } } }, { immediate: true, flush: 'sync' })
  function save(change: Partial<Saved>) {
    state.value = { ...state.value, ...change }
    if (size.value) localStorage.setItem(key.value, JSON.stringify(state.value)); else localStorage.removeItem(key.value)
  }
  const size = computed(() => Object.keys(state.value.items).length + Object.keys(state.value.gems).length)

  const setItem = (slot: string, raw: string | null, item: BuildItem | null) => save({ items: { ...state.value.items, [slot]: { raw, item } } })
  const dropItem = (slot: string) => { const { [slot]: _, ...items } = state.value.items; save({ items }) }

  /** the gems a group has on the build */
  const own = (group: number): GemPick[] => summary.value?.groups.find(g => g.index === group)?.gems.map(g => ({ name: g.name, level: g.level, quality: g.quality, on: g.on })) ?? []
  const gemsOf = (group: number) => state.value.gems[group] ?? own(group)
  function setGems(group: number, list: GemPick[]) {
    const { [group]: _, ...gems } = state.value.gems
    save({ gems: JSON.stringify(list) === JSON.stringify(own(group)) ? gems : { ...gems, [group]: list } })
  }
  const swapGem = (group: number, name: string, by: GemPick | null) => setGems(group, gemsOf(group).flatMap(g => (g.name !== name ? [g] : by ? [by] : [])))
  const clear = () => save({ items: {}, gems: {} })

  /** the changes, the way the server takes them */
  const body = computed(() => ({
    items: Object.entries(state.value.items).map(([slot, t]) => ({ slot, raw: t.raw })),
    groups: Object.entries(state.value.gems).map(([index, gems]) => ({ index: Number(index), gems })),
  }))
  const result = useAsk(() => [size.value > 0, body.value, revision.value], async signal => (size.value && summary.value ? ask<TrialResult>('trial', { with: undefined, ...body.value }, { signal }) : null), () => entry.value?.id)
  return { state, size, setItem, dropItem, gemsOf, own, setGems, swapGem, clear, body, result }
}
