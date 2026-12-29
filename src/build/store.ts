import { computed, inject, onActivated, onDeactivated, onScopeDispose, onUnmounted, provide, ref, shallowRef, watch, type InjectionKey } from 'vue'
import type { BuildEntry, BuildPath, BuildSummary, Compared, FollowSource, FoundItem, Game, GameState, PathStep, RefsState, TargetState, Tier } from '../../shared/types.ts'
import { api, type ApiOptions } from '../lib.ts'
import { createDraft } from './draft.ts'
import { createTrial } from './trial.ts'

/** What a level of spending is called: its id is for the code. */
export const tierName = (id?: Tier) => TIERS.find(t => t.id === id)?.t ?? ''
export const TIERS: { id: Tier; t: string; about: string }[] = [
  { id: 'economico', t: 'Economico', about: 'rari con 4 mod utili di tier 3, rune fino a 0,1 divine, niente unici da collezione' },
  { id: 'buono', t: 'Buono', about: 'rari con 5 mod utili di tier 2, rune fino a 1,5 divine, niente unici da collezione' },
  { id: 'massimo', t: 'Massimo', about: 'rari con 6 mod utili di tier 1, qualsiasi unico, rune fino a 10 divine' },
]

/** What was pasted for each slot of each build, until the page is closed: what is worth keeping goes among the upgrades. */
export const found = shallowRef<Record<string, FoundItem[]>>({})

/** The build being looked at, its target gear and the way there: shared by every page of the build section and by the home page. */
export function createBuild(game: Game, state: () => GameState) {
  const builds = ref<BuildEntry[] | null>(null)
  const summary = shallowRef<BuildSummary | null>(null)
  const read = shallowRef<{ id: number; state: TargetState } | null>(null)
  const path = shallowRef<BuildPath | null>(null)
  /** what other players of the same build wear */
  const refs = shallowRef<RefsState | null>(null)
  const tier = ref<Tier>((localStorage.getItem('tier') as Tier) || 'buono')
  /** what the rest of the gear is while a suggestion is tried */
  const against = ref<'bis' | 'worn'>((localStorage.getItem('against') as 'bis') || 'bis')
  /** the piece of gear being looked at */
  const slot = ref('')
  /** where the weapon of the main skill is: PoE 2 has two sets */
  const mainHand = computed(() => summary.value?.slots.find(s => s.slot.startsWith('Weapon 1') && !s.other)?.slot ?? 'Weapon 1')
  const error = ref(''), busy = ref(false), said = ref('')
  const entry = computed(() => builds.value?.find(b => b.active) ?? null)
  /** going to another build, the target of the one left behind says nothing */
  const target = computed(() => (read.value && read.value.id === entry.value?.id ? read.value.state : null))
  const goal = computed(() => target.value?.tiers[tier.value] ?? null)
  /** changes whenever a suggestion would */
  const revision = computed(() => `${entry.value?.id}/${summary.value?.key}`)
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
    await Promise.all([readTarget(), readRefs()])
  }
  async function readRefs() { const id = entry.value?.id; if (!id) return; const r = await api<RefsState>(`/refs?id=${id}`); if (entry.value?.id === id) refs.value = r }
  let timer = 0, gone = false
  async function readTarget() {
    clearTimeout(timer)
    if (!entry.value) return
    const id = entry.value.id, t = await api<TargetState>(`/target?id=${id}`)
    if (gone || entry.value?.id !== id) return
    read.value = { id, state: t }
    if (!t.tiers[tier.value]) { const first = TIERS.find(x => t.tiers[x.id]); if (first) tier.value = first.id }
    if (t.job?.running) timer = window.setTimeout(() => readTarget().catch(() => {}), 1500)
  }
  onUnmounted(() => { gone = true; clearTimeout(timer) })
  const search = (stop = false) => run(async () => { await api('/target', { id: entry.value!.id, stop }); await readTarget() })

  // ---- answers already seen are kept, so going back to something shows it at once
  const kept = new Map<string, Promise<unknown>>()
  function once<T>(key: string, get: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const known = kept.get(key) as Promise<T> | undefined
    if (known) return known
    const drop = () => { if (kept.get(key) === p) kept.delete(key) }
    const p: Promise<T> = get()
    p.catch(drop)
    signal?.addEventListener('abort', () => { if (!done) drop() })
    let done = false
    p.then(() => { done = true }, () => {})
    kept.set(key, p)
    if (kept.size > 300) kept.delete(kept.keys().next().value!)
    return p
  }

  const pathOf = (t: Tier, o: ApiOptions = {}) => once(`path/${revision.value}/${target.value?.tiers[t]?.madeAt}/${t}`, () => api<BuildPath>(`/target/path?id=${entry.value!.id}&tier=${t}`, undefined, o), o.signal)
  const route = useAsk(() => [goal.value?.madeAt, revision.value, tier.value], async signal => (goal.value && entry.value ? pathOf(tier.value, { signal }) : null))
  watch(route.data, p => { path.value = p })
  watch(route.error, e => { if (e) error.value = e })

  /** Asks the engine to try something on the build, with the rest of the gear chosen by the user. */
  const ask = <T,>(cmd: string, params: object = {}, o: ApiOptions = {}) => {
    const all = { with: context.value, ...params }
    return once(`${cmd}/${revision.value}/${all.with ? goal.value?.madeAt : ''}/${JSON.stringify(all)}`, () => api<T>('/build/run', { id: entry.value!.id, cmd, params: all, quiet: o.quiet }, o), o.signal)
  }
  const edit = (body: object) => run(async () => { await api('/builds/edit', { id: entry.value!.id, ...body }); await reload() })
  /** Changes the build kept in the hub; the diary writes it down. */
  const apply = (body: object, done: string) => run(async () => { await api('/build/change', { id: entry.value!.id, ...body }); await reload(); said.value = `${done} Il cambio è nel diario.` })
  const save = (slot: string, name: string, raw: string, price?: number | null) => run(async () => { await api('/upgrades', { buildId: entry.value!.id, slot, name, raw, price }); said.value = `${name} è tra gli item da valutare, nella pagina Upgrade.` })
  const prefs = (change: Partial<BuildEntry['prefs']>) => edit({ prefs: { ...entry.value!.prefs, ...change } })

  const trial = createTrial({ entry, summary, revision, ask })
  /** Tries a step of the path, with what it sends to the other weapon set. */
  const tryStep = (s: PathStep) => { trial.setItem(s.slot, s.raw, s.item); if (s.moves) trial.setItem(s.moves.slot, s.moves.raw, s.moves.item) }
  const draft = createDraft({ entry, summary, revision, context, madeAt: () => goal.value?.madeAt })
  /** Asks ahead for what a slot will show. */
  const peek = (s: string) => { const i = goal.value?.items.find(x => x.slot === s); if (i && !i.own) void compareGoal(i.raw, s, { quiet: true }).catch(() => {}) }
  const compareGoal = (raw: string, s: string, o: ApiOptions = {}) => ask<{ list: Compared[] }>('compare', { slot: s, items: [{ raw, slot: s }], explain: true }, o)
  /** the build this one is put beside, in the page that compares them */
  const beside = ref('')
  watch(() => entry.value?.id, id => { beside.value = (id && localStorage.getItem(`follow:${id}`)) || '' }, { immediate: true, flush: 'sync' })
  /** the source to put it beside: the one chosen, or else somebody who plays the same skill, or the first that says something of its own */
  const besideOf = (list: FollowSource[]) => (list.some(s => s.key === beside.value) ? beside.value : (list.find(s => refs.value?.refs.some(r => r.alike && s.key === `ref:${r.id}`)) ?? list.find(s => s.what !== 'build'))?.key ?? '')
  /** Works out what the other tabs will ask, one thing at a time and only while the build stays as it is. */
  async function ahead() {
    if (!entry.value || !summary.value || !goal.value || target.value?.job?.running) return
    const id = entry.value.id, was = `${revision.value}/${context.value}/${goal.value.madeAt}`, quiet = { quiet: true }
    const from = async () => besideOf(await api<FollowSource[]>(`/follow/sources?id=${id}`, undefined, quiet))
    const body = async () => { const key = await from(); return key && { id, from: key, stage: JSON.parse(localStorage.getItem(`follow:${id}:${key}`) ?? 'null') ?? undefined, quiet: true } }
    for (const next of [
      () => ask('nodes', { distance: NEAR }, quiet), () => ask('supports', {}, quiet), () => ask('anoints', {}, quiet),
      ...['/follow', '/follow/worth', '/follow/path', '/follow/nodes'].map(path => async () => { const b = await body(); if (b) await api(path, b, quiet) }),
    ]) {
      if (`${revision.value}/${context.value}/${goal.value?.madeAt}` !== was || target.value?.job?.running) return
      // the page asks again by itself, and says so, when something does not work
      await next().catch(() => {})
    }
  }
  const compareWith = (key: string) => { beside.value = key; localStorage.setItem(`follow:${entry.value!.id}`, key) }
  const addRefs = (text: string) => run(async () => { const r = await api<{ added: number; ids: number[]; failed: string[]; crowd?: number }>('/refs', { id: entry.value!.id, text }); await Promise.all([readRefs(), readTarget()]); return r })
  const dropRef = (id: number) => run(async () => { await api('/refs/delete', { id: entry.value!.id, ref: id }); await Promise.all([readRefs(), readTarget()]) })
  const dropCrowd = () => run(async () => { await api('/refs/delete', { id: entry.value!.id, crowd: true }); await Promise.all([readRefs(), readTarget()]) })

  return { game, state, builds, entry, summary, target, goal, path, refs, addRefs, dropRef, dropCrowd, beside, besideOf, compareWith, ahead, mainHand, trial, tryStep, draft, peek, compareGoal, tier, against, slot, context, revision, error, busy, said, run, reload, readTarget, search, ask, edit, apply, save, prefs }
}
/** how far from the tree a notable is looked for, in points, unless told otherwise */
export const NEAR = 5
export type BuildStore = ReturnType<typeof createBuild>
const KEY: InjectionKey<BuildStore> = Symbol('build')
export const provideBuild = (s: BuildStore) => provide(KEY, s)
export const useBuild = () => inject(KEY)!

/**
 * Loads something that depends on the build again whenever it changes. The question left behind is cancelled.
 * What is on screen stays there, marked as `loading`, while `same` does not change; otherwise it goes away, but not before
 * the new answer has had the time to arrive on its own: nothing blinks for something already known.
 */
export function useAsk<T>(deps: () => unknown[], f: (signal: AbortSignal) => Promise<T | null>, same: () => unknown = () => '') {
  const data = shallowRef<T | null>(null), error = ref(''), loading = ref(false)
  let stop: AbortController | null = null, shown: unknown, asked: unknown[] | null = null
  // a page kept alive behind another one asks nothing until it is on screen again
  const live = ref(true)
  onActivated(() => { live.value = true })
  onDeactivated(() => { live.value = false })
  watch(() => [live.value, ...deps()], async ([on, ...now]) => {
    if (!on || (asked?.length === now.length && asked.every((x, i) => Object.is(x, now[i])))) return
    asked = now
    stop?.abort()
    const mine = stop = new AbortController(), what = same()
    loading.value = true
    const blank = setTimeout(() => { if (what !== shown) data.value = null }, 60)
    try {
      const r = await f(mine.signal)
      if (mine === stop) { data.value = r; error.value = ''; shown = what }
    } catch (e) { if (mine === stop) { error.value = (e as Error).message; data.value = null } } finally {
      clearTimeout(blank)
      if (mine === stop) loading.value = false
    }
  }, { immediate: true })
  onScopeDispose(() => stop?.abort())
  return { data, error, loading }
}
