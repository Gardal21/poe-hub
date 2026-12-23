import { computed, inject, onUnmounted, provide, ref, shallowRef, watch, type InjectionKey } from 'vue'
import type { BuildEntry, BuildPath, BuildSummary, Game, GameState, TargetState, Tier } from '../../shared/types.ts'
import { api } from '../lib.ts'

export const TIERS: { id: Tier; t: string; about: string }[] = [
  { id: 'economico', t: 'Economico', about: 'rari con 4 mod utili di tier 3, rune fino a 0,1 divine, niente unici da collezione' },
  { id: 'buono', t: 'Buono', about: 'rari con 5 mod utili di tier 2, rune fino a 1,5 divine, niente unici da collezione' },
  { id: 'massimo', t: 'Massimo', about: 'rari con 6 mod utili di tier 1, qualsiasi unico, rune fino a 10 divine' },
]

/** The build being looked at, its target gear and the way there: shared by every page of the build section and by the home page. */
export function createBuild(game: Game, state: () => GameState) {
  const builds = ref<BuildEntry[] | null>(null)
  const summary = shallowRef<BuildSummary | null>(null)
  const target = shallowRef<TargetState | null>(null)
  const path = shallowRef<BuildPath | null>(null)
  const tier = ref<Tier>((localStorage.getItem('tier') as Tier) || 'buono')
  /** what the rest of the gear is while a suggestion is tried */
  const against = ref<'bis' | 'worn'>((localStorage.getItem('against') as 'bis') || 'bis')
  /** the piece of gear being looked at */
  const slot = ref('')
  const error = ref(''), busy = ref(false), said = ref('')
  const entry = computed(() => builds.value?.find(b => b.active) ?? null)
  const goal = computed(() => target.value?.tiers[tier.value] ?? null)
  /** changes whenever a suggestion would */
  const revision = computed(() => `${entry.value?.id}/${entry.value?.weight}/${summary.value?.profile.DPS}/${summary.value?.profile.TotalEHP}/${summary.value?.mainGroup}/${summary.value?.nodes.length}`)
  const context = computed(() => (against.value === 'bis' && goal.value ? tier.value : undefined))
  watch(tier, t => localStorage.setItem('tier', t))
  watch(against, t => localStorage.setItem('against', t))

  async function run<T>(f: () => Promise<T>): Promise<T | undefined> {
    busy.value = true
    try { const r = await f(); error.value = ''; return r } catch (e) { error.value = (e as Error).message } finally { busy.value = false }
  }
  async function reload() {
    builds.value = await api<BuildEntry[]>(`/builds?game=${game}`)
    if (!entry.value || !state().engine) { summary.value = null; return }
    const s = await api<BuildSummary>(`/build?id=${entry.value.id}`)
    summary.value = s
    await readTarget()
  }
  let timer = 0, gone = false
  async function readTarget() {
    clearTimeout(timer)
    if (!entry.value) return
    const id = entry.value.id, t = await api<TargetState>(`/target?id=${id}`)
    if (gone || entry.value?.id !== id) return
    target.value = t
    if (!t.tiers[tier.value]) { const first = TIERS.find(x => t.tiers[x.id]); if (first) tier.value = first.id }
    if (t.job?.running) timer = window.setTimeout(() => readTarget().catch(() => {}), 1500)
  }
  onUnmounted(() => { gone = true; clearTimeout(timer) })
  const search = (stop = false) => run(async () => { await api('/target', { id: entry.value!.id, stop }); await readTarget() })

  let ticket = 0
  watch([() => goal.value?.madeAt, revision, tier], async () => {
    const mine = ++ticket
    if (!goal.value || !entry.value) { path.value = null; return }
    try { const p = await api<BuildPath>(`/target/path?id=${entry.value.id}&tier=${tier.value}`); if (mine === ticket) path.value = p } catch (e) { if (mine === ticket) { path.value = null; error.value = (e as Error).message } }
  })

  /** Asks the engine to try something on the build, with the rest of the gear chosen by the user. */
  const ask = <T,>(cmd: string, params: object = {}) => api<T>('/build/run', { id: entry.value!.id, cmd, params: { with: context.value, ...params } })
  const edit = (body: object) => run(async () => { await api('/builds/edit', { id: entry.value!.id, ...body }); await reload() })
  /** Changes the build kept in the hub; the diary writes it down. */
  const apply = (body: object, done: string) => run(async () => { await api('/build/change', { id: entry.value!.id, ...body }); await reload(); said.value = `${done} Il cambio è nel diario.` })
  const save = (slot: string, name: string, raw: string) => run(async () => { await api('/upgrades', { buildId: entry.value!.id, slot, name, raw }); said.value = `${name} è tra gli item da valutare, nella pagina Upgrade.` })
  const prefs = (change: Partial<BuildEntry['prefs']>) => edit({ prefs: { ...entry.value!.prefs, ...change } })

  return { game, state, builds, entry, summary, target, goal, path, tier, against, slot, context, revision, error, busy, said, run, reload, readTarget, search, ask, edit, apply, save, prefs }
}
export type BuildStore = ReturnType<typeof createBuild>
const KEY: InjectionKey<BuildStore> = Symbol('build')
export const provideBuild = (s: BuildStore) => provide(KEY, s)
export const useBuild = () => inject(KEY)!

/** Loads something that depends on the build again whenever it changes, dropping answers that arrive late. */
export function useAsk<T>(deps: () => unknown, f: () => Promise<T | null>) {
  const data = shallowRef<T | null>(null), error = ref(''), loading = ref(false)
  let ticket = 0
  watch(deps, async () => {
    const mine = ++ticket
    data.value = null; error.value = ''; loading.value = true
    try { const r = await f(); if (mine === ticket) data.value = r } catch (e) { if (mine === ticket) error.value = (e as Error).message } finally { if (mine === ticket) loading.value = false }
  }, { immediate: true })
  return { data, error, loading }
}
