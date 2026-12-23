import type { Compared, SlotChange, Target, TargetState, Tier } from '../../shared/types.ts'
import { api } from '../lib.ts'

export type Tried = SlotChange & { now?: SlotChange | null }
export interface TryOn { compared: Compared; goal: Target | null; slots: Tried[]; best: number }
const compare = (id: number, params: object) => api<{ list: Compared[] }>('/build/run', { id, cmd: 'compare', params })

/** Puts an item on the build in every slot it fits: with today's gear and, if there is a target set, with the rest of that set on. */
export async function tryOn(id: number, raw: string, explain = false): Promise<TryOn> {
  const [{ list }, state] = await Promise.all([compare(id, { items: [{ raw }], explain }), api<TargetState>(`/target?id=${id}`)])
  const saved = localStorage.getItem('tier') as Tier, tier = (state.tiers[saved] ? saved : Object.keys(state.tiers)[0]) as Tier | undefined
  const today = [...list[0].slots ?? []].sort((a, b) => a.slot.localeCompare(b.slot))
  const inSet = tier ? await Promise.all(today.map(s => compare(id, { with: tier, slot: s.slot, items: [{ raw, slot: s.slot }] }))) : []
  const slots = today.map((s, i): Tried => { const c = inSet[i]?.list[0].slots?.[0]; return c ? { ...s, ...c, now: s } : s })
  return { compared: list[0], goal: tier ? state.tiers[tier]! : null, slots, best: today.reduce((b, s, i) => (s.score > today[b].score ? i : b), 0) }
}
