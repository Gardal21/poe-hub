<script setup lang="ts">
import { computed, nextTick, onActivated, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import type { AppState, BuildEntry, CraftBase, CraftItem, CraftMod, CraftPlan, CraftPool, CraftRoute, CraftSeries, Game, GameState, GearItem, Want } from '../../shared/types.ts'
import TradeSearch from '../TradeSearch.vue'
import Bench from '../craft/Bench.vue'
import ImprovePanel, { type Held } from '../craft/Improve.vue'
import PickItem from '../craft/PickItem.vue'
import StartItem from '../craft/StartItem.vue'
import { ONE, explain, skeleton, wantsOf, within } from '../../shared/affixes.ts'
import ModTable from '../craft/ModTable.vue'
import RouteView from '../craft/RouteView.vue'
import { brief, money as moneyIn } from '../craft/words.ts'
import { gameText, tradeCategory } from '../gametext.ts'
import { api, num } from '../lib.ts'
import { parseItem, titleOf, type Item } from '../parsers/index.ts'
import Art from '../ui/Art.vue'
import Board from '../ui/Board.vue'
import Both from '../ui/Both.vue'
import { tryOn, type TryOn } from '../ui/tryon.ts'
import { craftRequest } from '../ui/request.ts'
import { itemName, mend, slotName } from '../why.ts'

const props = defineProps<{ game: Game; state: GameState; app: AppState }>()
const INFLUENCES = [['', 'Nessuna'], ['shaper', 'Shaper'], ['elder', 'Elder'], ['crusader', 'Crusader'], ['basilisk', 'Hunter'], ['eyrie', 'Redeemer'], ['adjudicator', 'Warlord']]
const bases = shallowRef<CraftBase[] | null>(null)
const type = ref('')
const base = ref('')
const ilvl = ref(84)
/** one, or two to unite with an Awakener's Orb; `later`: the base does not have them yet */
const influence = ref(''), second = ref(''), later = ref(false)
const basePrice = ref(1)
const pool = shallowRef<CraftPool | null>(null)
/** key -> worst tier accepted */
const wants = ref(new Map<string, number>())
const plan = shallowRef<CraftPlan | null>(null)
const route = ref('best')
const target = ref<Item | null>(null)
const buy = ref<number | null>(null)
const busy = ref(false)
/** alternatives still to come */
const looking = ref(0)
const error = ref('')
const poe1 = props.game === 'poe1'

const types = computed(() => [...new Set((bases.value ?? []).map(b => b.type))])
const choices = computed(() => (bases.value ?? []).filter(b => b.type === type.value))
/** what the build asked for, chosen as soon as the modifiers of its base are in */
let pending: Extract<typeof craftRequest.value, { wants: unknown }> | null = null
const from = ref('')
const build = ref<BuildEntry | null>(null)
onActivated(async () => { build.value = (await api<BuildEntry[]>(`/builds?game=${props.game}`).catch(() => [])).find(b => b.active) ?? null })
onMounted(async () => {
  if (!props.state.engine) return
  try { bases.value = await api<CraftBase[]>(`/craft/bases?game=${props.game}`)
    const ask = craftRequest.value?.game === props.game ? craftRequest.value : null
    craftRequest.value = null
    if (ask && 'text' in ask) {
      if (ask.improve) await pasteToImprove(ask.text); else { redoing.value = true; await paste(ask.text, true) }
      if (base.value) return
    } else if (ask && 'improve' in ask) wornAsked = ask.improve
    const goal = ask && 'wants' in ask ? ask : null
    type.value = goal && types.value.includes(goal.type) ? goal.type : 'Ring'
    if (goal) { pending = goal; from.value = goal.slot }
  } catch (e) { error.value = (e as Error).message }
})
watch(type, () => {
  if (choices.value.some(b => b.name === base.value)) return
  if (pending && choices.value.some(b => b.name === pending!.base)) { base.value = pending.base; ilvl.value = pending.ilvl } else base.value = choices.value[0]?.name ?? ''
})
const setup = computed(() => ({ game: props.game, base: base.value, ilvl: ilvl.value, influences: [influence.value, second.value].filter(Boolean), later: later.value && !!influence.value }))
watch(influence, i => { if (!i || i === second.value) second.value = '' })
let ticket = 0, loaded = ''
watch(setup, async s => {
  if (!s.base) return
  const turn = ++ticket
  try {
    const p = await api<CraftPool>('/craft/pool', s), series = (key: string) => p.list.find(y => y.key === key)
    if (turn !== ticket) return
    pool.value = p; loaded = JSON.stringify(s); error.value = ''
    if (pending?.base === s.base) { wants.value = new Map(pending.wants.map(w => [w.key, w.tier])); pending = null }
    // keep the choices that still exist on the new base
    wants.value = new Map([...wants.value].flatMap(([k, t]) => { const x = series(k); return x ? [[k, Math.min(t, x.tiers.length)] as [string, number]] : [] }))
    // the item in hand belongs to its base: on another one it means nothing
    if (source?.base === s.base) read(); else lost.value = null
    if (held !== s.base) { picked.value = improvePick.value = ''; mine.value = { rarity: 0, mods: [] }; held = s.base; origin.value = null }
    else mine.value = { ...mine.value, mods: mine.value.mods.filter(m => !m.tier || series(m.key)) }
  } catch (e) { if (turn === ticket) { pool.value = null; loaded = ''; error.value = (e as Error).message } }
})

const most = computed(() => pool.value?.most ?? 3)
const chosen = computed(() => [...wants.value.keys()].flatMap(k => pool.value?.list.find(s => s.key === k) ?? []))
const names = computed(() => chosen.value.map(s => brief(s.tiers[0].text)))
const warn = ref('')
function toggle(s: CraftSeries) {
  const w = new Map(wants.value)
  warn.value = ''
  if (!w.delete(s.key)) {
    if (chosen.value.filter(x => x.side === s.side).length >= most.value) { warn.value = `Hai già scelto ${most.value} ${s.side === 'Prefix' ? 'prefissi' : 'suffissi'}: togline uno.`; return }
    const twin = chosen.value.find(x => x.group === s.group && x.side === s.side)
    if (ONE[s.source] && chosen.value.some(x => x.source === s.source)) { warn.value = `${ONE[s.source]}: togli l'altro.`; return }
    if (twin) { warn.value = `Non può stare insieme a "${brief(twin.tiers[0].text)}": il gioco li esclude a vicenda.`; return }
    w.set(s.key, Math.min(2, s.tiers.length))
  }
  wants.value = w
}
/** Two modifiers of the Abyss are possible, at a price that must be known before. */
const twoAbyss = computed(() => chosen.value.filter(s => s.source === 'desecrated').length > 1)
const setTier = (k: string, t: number) => { if (wants.value.has(k)) wants.value = new Map(wants.value).set(k, t) }

/** the worn item to make better, as soon as the gear is in */
let wornAsked = ''
/** the item to make again: open or not, which one, what could not be copied */
const redoing = ref(false), copied = ref(''), lost = ref<{ of: number; list: string[] } | null>(null)

// ---- where the work starts: a white base, or an item already in hand
/** everything the build has, and what of it can be crafted */
const everything = shallowRef<GearItem[] | null>(null), gear = computed(() => everything.value?.filter(g => !g.unique) ?? null)
const owned = ref(false), mine = ref<CraftItem>({ rarity: 0, mods: [] }), picked = ref(''), trouble = ref('')
/** an item just chosen, to be read as soon as the modifiers of its base are in */
let source: { base: string; read: (list: CraftSeries[]) => void } | null = null, held = ''
function read() { const s = source!; source = null; s.read(pool.value!.list) }
const begin = (b: CraftBase, item: CraftItem, from: Origin | null = null) => { mine.value = item; held = b.name; origin.value = from }
const start = computed<CraftItem>(() => (owned.value ? mine.value : { rarity: 0, mods: [] }))
watch([build, bases], async ([b, all], old) => {
  if (old[0]?.id !== b?.id) { everything.value = null; if (improvePick.value) stopImproving() }
  if (everything.value || !all) return
  if (!b) { everything.value = []; return }
  const list = await api<GearItem[]>(`/craft/gear?build=${b.id}`).catch(e => { trouble.value = (e as Error).message; return [] })
  if (build.value?.id !== b.id) return
  everything.value = list.filter(g => find(g.item.base))
  if (wornAsked) { const i = everything.value.findIndex(g => g.slot === wornAsked && !g.kept); wornAsked = ''; if (i >= 0) pickToImprove(`${i}|${everything.value[i].slot}`) }
})
const find = (name: string) => (bases.value ?? []).find(b => b.name === name) ?? (bases.value ?? []).find(b => b.name.replace(/ \(.+\)$/, '') === name)
/** Moves the page to the base of an item, then reads its modifiers. */
async function take(b: CraftBase, level: number | null | undefined, has: string[], use: (list: CraftSeries[]) => void) {
  source = { base: b.name, read: use }; trouble.value = ''
  base.value = b.name; type.value = b.type
  if (level) ilvl.value = level
  if (poe1) { influence.value = has[0] ?? ''; await nextTick(); second.value = has[1] ?? ''; later.value = false }
  await nextTick()
  // nothing new to load: the modifiers are already here
  if (source && loaded === JSON.stringify(setup.value)) read()
}
const RARITY: Record<string, 0 | 1 | 2> = { NORMAL: 0, MAGIC: 1, RARE: 2 }
function pick(key: string, again = false) {
  if (again) copied.value = key; else picked.value = key
  const g = gear.value?.[parseInt(key)], b = g && find(g.item.base)
  if (!again) improves.value = false
  if (!g || !b) { source = null; if (!again) mine.value = { rarity: 0, mods: [] }; return }
  void take(b, g.item.ilvl, g.influences, list => { const mods = explain(g.mods, list, b.type === 'Jewel' ? 2 : 3); if (again) copy(mods); else begin(b, { rarity: RARITY[g.item.rarity] ?? 2, mods }, originOf(g)) })
}
/** The worn item that a target of the build would replace: a craft can start from it too. */
const rival = computed(() => { const i = from.value ? (gear.value ?? []).findIndex(g => g.slot === from.value && !g.kept && !g.corrupted) : -1; return i < 0 ? null : { key: `${i}|${from.value}`, item: gear.value![i].item } })
async function paste(text: string, again = false) {
  if (!again) improves.value = false
  try {
    const it = await parseItem(props.game, text), b = find(it.base), advanced = !it.needsAdvanced
    if (!advanced) throw new Error('Copialo dal gioco con Ctrl+Alt+C, così ci sono anche i nomi dei mod.')
    if (it.rarity === 'Unique' || (it.corrupted && !again)) throw new Error(it.rarity === 'Unique' ? 'Un unico non si crafta.' : 'È corrotto: non si può più craftare.')
    if (!b) throw new Error(`Non trovo la base ${it.base} tra quelle craftabili.`)
    if (again) copied.value = ''; else picked.value = ''
    await take(b, it.itemLevel, INFLUENCES.filter(([id, name]) => id && new RegExp(`^${name} Item$`, 'm').test(it.rawText)).map(x => x[0]), list => { const mods = named(it, list); if (again) copy(mods); else begin(b, { rarity: it.rarity === 'Rare' ? 2 : it.rarity === 'Magic' ? 1 : 0, mods }, { name: titleOf(it), base: it.base, rarity: it.rarity.toUpperCase(), raw: it.rawText, frozen: '' }) })
  } catch (e) { trouble.value = (e as Error).message }
}
// ---- an item to make better: anything the build has, or pasted
type Origin = Omit<Held, 'item' | 'setup'>
/** where the item in hand comes from, with the text the build needs to try it */
const origin = shallowRef<Origin | null>(null)
/** one that takes no modifiers: unique, corrupted or mirrored. It leaves the rest of the page alone */
const fixed = shallowRef<Origin | null>(null)
/** asked for: trying everything on an item takes the processor for a while */
const improves = ref(false), improvePick = ref(''), unread = ref('')
const plain = (l: string) => l.replace(/ \(Not supported in PoB yet\)$/, '')
const originOf = (g: GearItem): Origin => ({ lines: g.item.lines.map(plain), name: itemName(g.item), base: g.item.base, rarity: g.item.rarity, raw: g.raw, slot: g.slot, worn: !g.kept, frozen: g.mirrored ? 'specchiato' : g.unique ? 'unico' : g.corrupted ? 'corrotto' : '' })
const improving = computed<Held | null>(() => {
  if (fixed.value || !improves.value) return fixed.value
  // written by hand: the base alone, its modifiers come apart
  const from = origin.value ?? (mine.value.mods.length && held === base.value ? { name: base.value, base: base.value, rarity: ['NORMAL', 'MAGIC', 'RARE'][mine.value.rarity], raw: gameText(props.game, { type: type.value, base: base.value, ilvl: ilvl.value, implicit: baseNow.value?.implicit, quality: baseNow.value?.quality, mods: [] }), frozen: '' as const } : null)
  return from && { ...from, item: mine.value, setup: { ...setup.value, prices: own.value } }
})
function stopImproving() { improves.value = false; fixed.value = null; improvePick.value = unread.value = '' }
function pickToImprove(key: string) {
  stopImproving(); trouble.value = ''
  const g = everything.value?.[parseInt(key)]
  if (!g) return
  const from = originOf(g)
  if (from.frozen) fixed.value = from
  else { origin.value = null; owned.value = true; pick(`${gear.value!.indexOf(g)}|${g.slot}`); improves.value = true }
  improvePick.value = key
}
async function pasteToImprove(text: string) {
  stopImproving(); trouble.value = ''
  try {
    const it = await parseItem(props.game, text), frozen = it.mirrored ? 'specchiato' : it.rarity === 'Unique' ? 'unico' : it.corrupted ? 'corrotto' : ''
    if (frozen) { fixed.value = { name: titleOf(it), base: it.base, rarity: it.rarity.toUpperCase(), raw: it.rawText, frozen, lines: it.mods.flatMap(m => m.lines.map(l => l.text)) }; return }
    origin.value = null
    await paste(text)
    // what is wrong with it is told where it was pasted
    if (trouble.value) { unread.value = trouble.value; trouble.value = '' } else owned.value = improves.value = true
  } catch (e) { unread.value = (e as Error).message }
}
/** The strategies already worked out for the changes of the item: whoever opens one finds it ready, until the prices have had time to change. */
const plans = new Map<string, { plan: CraftPlan; at: number }>(), FRESH_FOR = 10 * 60_000
const readyPlan = (key: string) => { const p = plans.get(key); return p && Date.now() - p.at < FRESH_FOR ? p.plan : undefined }
async function costOf(wants: Want[], route: string | undefined, signal: AbortSignal) {
  const body = { ...setup.value, wants, basePrice: Number(basePrice.value) || 0, prices: own.value, item: mine.value }, key = JSON.stringify(body), ready = route ? undefined : readyPlan(key)
  if (ready) return ready
  const p = await api<CraftPlan>('/craft/plan', { ...body, route }, { signal, quiet: true })
  if (!route) { plans.delete(key); plans.set(key, { plan: p, at: Date.now() }); if (plans.size > 40) plans.delete(plans.keys().next().value!) }
  return p
}
async function howTo(list: Want[]) {
  owned.value = true; from.value = ''; warn.value = ''; lost.value = null
  wants.value = new Map(list.map(w => [w.key, w.tier]))
  // the plan on screen goes first, then comes the new one
  await nextTick()
  await calculate()
  await nextTick()
  void board.value?.show('plan')
}
function chooseMods() { if (!fixed.value) owned.value = true; void board.value?.show('goal') }
async function improveMine() { fixed.value = null; improves.value = true; await nextTick(); void board.value?.show('improve') }

// ---- an item to make again: all its modifiers become the wanted ones
function copy(mods: CraftMod[]) {
  const r = wantsOf(mods, pool.value!.list)
  wants.value = r.wants; warn.value = ''; from.value = ''; owned.value = false
  lost.value = { of: mods.length, list: r.lost }
}
/** From the bench: what just came out is the item to go on with. */
const goOn = (item: CraftItem) => { picked.value = ''; mine.value = item; owned.value = true }
/** From the bench: how what just came out could have been made. */
async function redo(item: CraftItem) {
  redoing.value = true; copied.value = ''; copy(item.mods)
  // the plan on screen goes first, then comes the new one
  await nextTick()
  if (chosen.value.length) void calculate()
}
/** Finds the modifiers of a pasted item: there the name of each one says its tier; when it is not among ours, the values do. */
function named(it: Item, list: CraftSeries[]) {
  return it.mods.filter(m => m.side).map((m, i): CraftMod => {
    const side = m.side === 'prefix' ? 'Prefix' : 'Suffix', lines = m.lines.map(l => l.text), flags = { ...(/fractured/.test(m.type) ? { fractured: true } : {}), ...(/crafted/.test(m.type) ? { crafted: true } : {}), ...(/desecrated/.test(m.type) ? { special: true } : {}) }
    const same = list.flatMap(s => (s.side === side ? s.tiers.map((t, at) => ({ s, t, at })) : [])).filter(x => skeleton(x.t.text.join('/')) === skeleton(lines.join('/')))
    const hit = same.find(x => x.t.affix === m.name) ?? same.find(x => within(x.t.text, lines))
    return hit ? { key: hit.s.key, side, group: hit.s.group, tier: hit.at + 1, level: hit.t.level, affix: hit.t.affix, text: lines, ...flags, ...(hit.s.source === 'veiled' ? { special: true } : {}) } : { key: `altro-${i}`, side, group: `altro-${i}`, tier: 0, level: 1, affix: m.name ?? '', text: lines, ...flags }
  })
}
/** Puts a modifier of the item in hand among the wanted ones, or takes it away. */
function want(key: string, tier: number) {
  const s = pool.value?.list.find(x => x.key === key)
  if (!s) return
  if (!wants.value.has(key)) toggle(s); else if (wants.value.get(key)! >= tier) { toggle(s); return }
  setTier(key, tier)
}

// ---- prices of what the exchange does not trade: typed once, kept by the browser
const OWN = `craft-prezzi-${props.game}`
const own = ref<Record<string, number>>({})
try { own.value = JSON.parse(localStorage.getItem(OWN) ?? '{}') } catch { /* nothing kept */ }
/** what is being typed: the page may be drawn again before it is confirmed */
const typed = ref<Record<string, string>>({})
function setPrice(name: string, text: string) {
  if (!text) { const { [name]: _, ...rest } = typed.value; typed.value = rest }
  const n = parseFloat(text.replace(',', '.')), next = { ...own.value }
  if (n >= 0) next[name] = n; else delete next[name]
  own.value = next
  try { localStorage.setItem(OWN, JSON.stringify(next)) } catch { /* it lasts as long as the page */ }
  if (plan.value) void calculate()
}

// ---- the strategy
const wanted = computed(() => [...wants.value].map(([key, tier]) => ({ key, tier })))
const request = computed(() => ({ ...setup.value, wants: wanted.value, basePrice: Number(basePrice.value) || 0 }))
/** For the bench: a new base has to load before the choices made on the old one can be checked against it. */
const full = computed(() => ({ ...request.value, prices: own.value })), settled = ref(full.value)
watch([full, pool], () => { if (loaded === JSON.stringify(setup.value)) settled.value = full.value })
/** The answer is looked for as soon as the goal stands still, so that it is there, or nearly, when somebody asks for it. */
let ahead: { key: string; stop: AbortController; plan: Promise<CraftPlan> } | null = null, soon: ReturnType<typeof setTimeout> | undefined
const known = ref('')
const question = () => ({ ...request.value, prices: own.value, item: start.value })
function look() {
  const body = question(), key = JSON.stringify(body)
  if (ahead?.key === key) return ahead.plan
  ahead?.stop.abort()
  const stop = new AbortController(), plan = api<CraftPlan>('/craft/plan', body, { signal: stop.signal, quiet: true }), mine = ahead = { key, stop, plan }
  // from now on the bench can tell what every next step leads to
  plan.then(() => { if (ahead === mine) known.value = key }, () => { if (ahead === mine) ahead = null })
  return plan
}
watch([request, start, own, pool], () => {
  clearTimeout(soon)
  if (ahead?.key === JSON.stringify(question())) return
  ahead?.stop.abort(); ahead = null
  soon = setTimeout(() => { if (chosen.value.length && loaded === JSON.stringify(setup.value)) void look().catch(() => {}) }, 400)
})
onUnmounted(() => { clearTimeout(soon); ahead?.stop.abort(); work.abort() })
/** Work for a goal that has changed is called off. */
let work = new AbortController()
watch([request, start], () => { work.abort(); looking.value = 0; plan.value = null; route.value = 'best'; target.value = null; effect.value = null; said.value = '' }, { deep: true })
const asked = ref<{ request: Record<string, unknown>; start: CraftItem } | null>(null)
const board = ref<InstanceType<typeof Board>>()
async function calculate() {
  work.abort()
  const { signal } = work = new AbortController(), body = question(), { item, ...full } = body
  busy.value = true; looking.value = 0
  try {
    const p = readyPlan(JSON.stringify(body)) ?? await look()
    if (signal.aborted) return
    asked.value = { request: full, start: item }
    plan.value = p; error.value = ''
    void tryIt().catch(e => { error.value = (e as Error).message })
    void parseItem(props.game, gameText(props.game, { type: type.value, base: base.value, ilvl: ilvl.value, mods: finished.value }, 0)).then(t => { if (!signal.aborted) target.value = t }, () => null)
    void others(p, body, signal)
  } catch (e) { if (!signal.aborted) error.value = (e as Error).message } finally { if (!signal.aborted) busy.value = false }
}
/** The same strategy but for small change, like another way to make the item rare. */
const alike = (a: CraftRoute, b: CraftRoute) => { const only = (x: CraftRoute, y: CraftRoute) => x.steps.reduce((n, s) => (y.steps.some(o => o.id === s.id) ? n : n + s.cost * s.uses), 0); return Math.max(only(a, b), only(b, a), Math.abs(a.cost - b.cost)) < 0.01 * a.cost }
/** The best one is already on screen: the others join it as they come, a few at a time to leave the server free for the bench. */
async function others(p: CraftPlan, body: object, signal: AbortSignal) {
  const queue = [...p.more], best = p.routes[0]
  looking.value = queue.length
  await Promise.all([1, 2, 3, 4].map(async () => {
    for (let next = queue.shift(); next && !signal.aborted; next = queue.shift()) {
      const o = await api<CraftPlan>('/craft/plan', { ...body, route: next.id }, { signal, quiet: true }).catch(() => null)
      if (signal.aborted) return
      looking.value--
      const r = o?.routes[0], all = plan.value?.routes ?? []
      // the best one gave up a little to be shorter: one that costs less is only a longer version of it; the one for the item in hand is always worth telling
      if (r && (r.cost > best.cost || r.id === 'mine') && !all.some(x => alike(x, r))) plan.value = { ...plan.value!, routes: [best, ...[...all.slice(1), r].sort((a, b) => Number(b.id === 'mine') - Number(a.id === 'mine') || a.cost - b.cost)] }
    }
  }))
}
const current = computed(() => plan.value?.routes.find(r => r.id === route.value) ?? plan.value?.routes[0])
/** The cheapest strategy does not start from the item in hand, it buys another base. */
const scrapped = computed(() => !!asked.value?.start.mods.length && current.value?.id === 'best' && current.value.steps[0]?.id === 'base'), mineToo = computed(() => plan.value?.routes.find(r => r.id === 'mine'))
const finished = computed(() => chosen.value.map(s => { const tier = wants.value.get(s.key)!; return { type: s.side, affix: s.tiers[tier - 1].affix, tier, lines: s.tiers[tier - 1].text } }))

// ---- what the finished item does to the build
const effect = ref<TryOn | null>(null), at = ref(0), said = ref('')
const baseNow = computed(() => choices.value.find(b => b.name === base.value))
const result = computed(() => gameText(props.game, { type: type.value, base: base.value, ilvl: ilvl.value, implicit: baseNow.value?.implicit, quality: baseNow.value?.quality, mods: finished.value }))
const worn = computed(() => effect.value?.slots[at.value] ?? null)
async function tryIt() {
  effect.value = null; at.value = 0
  if (!build.value || !chosen.value.length) return
  const raw = result.value, r = await tryOn(build.value.id, raw)
  if (raw !== result.value) return
  const i = r.slots.findIndex(s => s.slot === from.value)
  effect.value = r; at.value = i < 0 ? r.best : i
}
async function put() {
  try { await api('/build/change', { id: build.value!.id, items: [{ slot: worn.value!.slot, raw: result.value }] }); said.value = 'È nella build con roll medi, e il cambio è nel diario.' } catch (e) { error.value = (e as Error).message }
}
const unit = props.state.config.base.label
const inDiv = (n: number | null) => (n === null || !plan.value?.divPrice ? null : n / plan.value.divPrice)
const cost = computed(() => moneyIn(unit, plan.value?.divPrice ?? null))
const verdict = computed(() => {
  const best = plan.value?.routes[0], craft = inDiv(best?.cost ?? null)
  if (!best || craft === null || !buy.value) return ''
  const r = craft / buy.value
  return r > 1.1 ? `Conviene comprarlo: craftarlo costa in media ${num(craft)} divine, ${num(r)} volte tanto.`
    : r < 0.7 ? `Conviene craftarlo: costa in media ${num(craft)} divine. Con sfortuna può arrivare a ${num(inDiv(best.unlucky)!)}.`
      : `Siamo lì: craftarlo costa in media ${num(craft)} divine, ma con il rischio di spendere molto di più. Comprarlo è più sicuro.`
})
/** The least an item must be to have what was asked. */
const enough = computed(() => (chosen.value.length && chosen.value.length < 3 && new Set(chosen.value.map(s => s.side)).size === chosen.value.length ? 'Magico o raro' : 'Raro'))
const missing = computed(() => plan.value?.manual.filter(m => m.price === null).length ?? 0)
const slotsLeft = (side: string) => Math.max(0, most.value - chosen.value.filter(s => s.side === side).length)
const PANELS = computed(() => [{ id: 'improve', title: 'Migliora un item', w: 12 }, { id: 'mods', title: 'Mod, pesi e chance', w: 8 }, { id: 'goal', title: 'L\'item che vuoi', w: 4 }, { id: 'bench', title: 'Banco di prova', w: 12 }, { id: 'plan', title: 'Strategia migliore', w: 7 }, { id: 'build', title: build.value ? `Con la tua build ${build.value.name}` : 'Con la tua build', w: 5 }, { id: 'buy', title: 'Craftare o comprare', w: 5 }].filter(p => plan.value || ['improve', 'mods', 'goal', 'bench'].includes(p.id)))
</script>

<template>
  <section v-if="!state.engine" class="card stack">
    <h2>Mancano i dati dei mod</h2>
    <p>Arrivano con il motore di Path of Building. Installalo dalla <a :href="`#${game}/lega`">pagina Lega</a>.</p>
  </section>
  <template v-else>
    <p v-if="error" class="notice" role="alert">{{ error }}</p>
    <p v-if="!bases && !error" class="muted" role="status">Leggo i mod dai dati di gioco…</p>
    <Board v-if="bases" ref="board" id="craft-2" :panels="PANELS">
      <template #improve><ImprovePanel :game="game" :build="build" :gear="everything" :picked="improvePick" :error="unread || (improves ? trouble : '')" :held="improving" :busy="improves && !trouble" :unit="unit" :cost="costOf" @pick="pickToImprove" @paste="pasteToImprove" @plan="howTo" @choose="chooseMods" /></template>
      <template #mods><div class="stack">
        <div class="row">
          <label>Tipo <select v-model="type"><option v-for="t in types" :key="t">{{ t }}</option></select></label>
          <label class="grow">Base <select v-model="base"><option v-for="b in choices" :key="b.name" :value="b.name">{{ b.name }} (liv. {{ b.level }})</option></select></label>
          <label>Livello item <input v-model.number="ilvl" type="number" min="1" max="100" class="short" /></label>
          <label v-if="poe1">Influenza <select v-model="influence"><option v-for="[v, t] in INFLUENCES" :key="v" :value="v">{{ t }}</option></select></label>
          <label v-if="poe1 && influence">Seconda <select v-model="second"><option v-for="[v, t] in INFLUENCES.filter(x => x[0] !== influence)" :key="v" :value="v">{{ t }}</option></select></label>
        </div>
        <label v-if="poe1 && influence" class="inline small"><input v-model="later" type="checkbox" /> {{ second ? 'La base non le ha ancora: uniscile con Awakener\'s Orb' : 'La base non ce l\'ha ancora: aggiungila mentre crafti' }}</label>
        <ModTable v-if="pool" :game="game" :pool="pool" :wants="wants" :money="cost" @toggle="toggle" @tier="setTier" />
        <p v-else-if="!error" class="muted" role="status">Leggo i mod della base…</p>
      </div></template>

      <template #goal><div class="stack">
        <p v-if="from" class="notice ok">Dal BiS della build: {{ slotName(from, { base }).toLowerCase() }}. I mod sono già scelti, cambiali se vuoi.</p>
        <details class="redo" :open="redoing" @toggle="redoing = ($event.target as HTMLDetailsElement).open"><summary>Rifai un item che hai visto o che hai già</summary><div class="stack">
          <p class="muted small">Copio tutti i suoi mod qui sotto, poi ti dico il modo migliore per rifarlo da zero.</p>
          <PickItem label="Scegli l'item da rifare" none="Nessuno" any :gear="gear" :picked="copied" :error="owned ? '' : trouble" @pick="pick($event, true)" @paste="paste($event, true)" />
        </div></details>
        <p v-if="lost && chosen.length" class="notice ok small">{{ lost.list.length ? `Ho copiato ${lost.of - lost.list.length} mod su ${lost.of}. Non si possono chiedere: ${lost.list.join('; ')}.` : 'Ho copiato tutti i mod.' }} Togli con ✕ quelli che non ti servono: ogni mod in più alza molto il costo.</p>
        <p v-else-if="lost" class="notice small">Non ho trovato mod da rifare su questo item.</p>
        <div class="target b-RARE">
          <div class="row"><Art :game="game" :base="base" :size="62" /><div><p class="name big r-RARE">{{ base }}</p><p class="muted small">{{ enough }}, livello item {{ ilvl }}</p></div></div>
          <div v-for="side in (['Prefix', 'Suffix'] as const)" :key="side" class="affixes">
            <h4>{{ side === 'Prefix' ? 'Prefissi' : 'Suffissi' }}</h4>
            <div v-for="s in chosen.filter(x => x.side === side)" :key="s.key" class="want">
              <p>{{ s.tiers[wants.get(s.key)! - 1].text.join(' / ') }}<span v-if="s.bench" class="muted small block">al banco: {{ s.bench.text }}</span></p>
              <select :value="wants.get(s.key)" :aria-label="`Tier minimo di ${s.tiers[0].text[0]}`" @change="setTier(s.key, Number(($event.target as HTMLSelectElement).value))"><option v-for="(t, i) in s.tiers" :key="i" :value="i + 1">T{{ i + 1 }}{{ i ? ' o meglio' : '' }}</option></select>
              <button class="quiet" :aria-label="`Togli ${s.tiers[0].text[0]}`" @click="toggle(s)">✕</button>
            </div>
            <p v-for="i in slotsLeft(side)" :key="i" class="slot muted small">{{ side === 'Prefix' ? 'prefisso' : 'suffisso' }} libero</p>
          </div>
        </div>
        <p v-if="warn" class="notice" role="alert">{{ warn }}</p>
        <p v-if="twoAbyss" class="notice">Due mod dell'Abyss insieme li dà solo Omen of Putrefaction: l'item resta corrotto e non si modifica più.</p>
        <div class="segmented" role="group" aria-label="Da dove parti"><button :aria-pressed="!owned" @click="owned = false">Parto da una base bianca</button><button :aria-pressed="owned" @click="owned = true">Ho già un item</button></div>
        <p v-if="!owned && rival" class="small muted">Oggi in questo slot hai {{ itemName(rival.item) }}, {{ rival.item.base }}. <button class="quiet" @click="owned = true; pick(rival.key)">Parti da quello</button></p>
        <StartItem v-if="owned" :game="game" :base="base" :pool="pool" :item="mine" :wants="wants" :gear="gear" :picked="picked" :error="trouble" @change="mine = $event" @pick="pick" @paste="paste" @want="want" />
        <div v-if="owned && mine.mods.length && !improves" class="row"><button @click="improveMine">Cosa posso migliorare</button></div>
        <label class="buy">Una base bianca nuova ti costa, in {{ unit }} <input v-model.number="basePrice" type="number" min="0" step="any" /></label>
        <div class="row"><button class="primary" :disabled="!chosen.length || busy" @click="calculate">{{ busy ? 'Cerco la strategia…' : 'Trova la strategia migliore' }}</button><button @click="board?.show('bench')">Prova al banco</button><span v-if="!chosen.length" class="muted small">Scegli i mod con il + nella tabella.</span></div>
      </div></template>

      <template #plan><div v-if="plan" class="stack">
        <p v-if="plan.done" class="empty">L'item ha già tutti i mod che vuoi.</p>
        <p v-else-if="!current" class="empty">Con i metodi che l'hub conosce non si arriva a questa combinazione da qui. Prova con meno mod, tier più bassi o una base nuova.</p>
        <template v-else>
          <div v-if="plan.routes.length > 1 || looking > 0" class="routes" role="group" aria-label="Strategie">
            <button v-for="r in plan.routes" :key="r.id" :aria-pressed="r.id === current.id" @click="route = r.id"><span>{{ r.name }}</span><b>{{ cost(r.cost) }}</b></button>
            <p v-if="looking > 0" class="muted small" role="status">{{ looking === 1 ? 'Ne manca ancora una…' : `Calcolo altre ${looking} alternative…` }}</p>
          </div>
          <p v-if="scrapped" class="notice">{{ mineToo && mineToo.cost < current.cost * 1.05 ? 'Qui si riparte da una base nuova, ma continuare sul tuo item costa quasi uguale.' : 'Conviene ripartire da una base nuova.' }} {{ mineToo ? `Continuare sul tuo item costa in media ${cost(mineToo.cost)}.` : looking > 0 ? 'Calcolo quanto costa continuare sul tuo item…' : 'Continuare sul tuo item costerebbe più di 50 volte tanto, o non è possibile.' }} <button v-if="mineToo" @click="route = 'mine'">Mostrami come</button></p>
          <RouteView :game="game" :route="current" :names="names" :money="cost" :base="base" />
          <p class="muted small">Costi medi con i prezzi del currency exchange.{{ poe1 ? '' : ' In PoE 2 sono stime: i pesi dei mod non sono pubblici, quelli dell\'Abyss contano tutti uguali, i catalizzatori valgono ×5 a 20% di qualità.' }}{{ poe1 && current.steps.some(s => s.prepare) ? ' Le chance del Recombinator sono quelle misurate dai giocatori nella modalità Unpredictable.' : '' }}</p>
        </template>
        <details v-if="plan.manual.length" class="small manual"><summary>Prezzi da mettere a mano{{ missing ? ` (${missing} ${missing === 1 ? 'manca' : 'mancano'})` : '' }}</summary>
          <p class="muted">Il currency exchange non li scambia. Senza prezzo la strategia non li usa; se lo scrivi, in {{ unit }}, la ricalcolo.</p>
          <div class="prices"><label v-for="m in plan.manual" :key="m.name"><span><Art :game="game" :name="m.name" :size="24" />{{ m.name === 'Recombinator' ? 'Recombinator, ogni uso' : m.name }}</span><input :value="typed[m.name] ?? m.price ?? ''" type="number" min="0" step="any" placeholder="?" @input="typed = { ...typed, [m.name]: ($event.target as HTMLInputElement).value }" @change="setPrice(m.name, ($event.target as HTMLInputElement).value)" /></label></div>
        </details>
      </div></template>

      <template #bench><Bench v-if="pool && base" :game="game" :base="base" :most="most" :request="asked && plan ? asked.request : settled" :start="asked && plan ? asked.start : start" :route="plan ? current?.id ?? 'best' : 'best'" :steps="plan ? current?.steps.map(s => s.id) : undefined" :known="known" :money="cost" @redo="redo" @start="goOn" /></template>

      <template #build>
        <p v-if="!build" class="empty">Importa una build per vedere cosa cambia con questo item.</p>
        <p v-else-if="!effect" class="muted" role="status">Provo l'item sulla build…</p>
        <p v-else-if="!worn" class="muted">{{ effect.compared.error ?? 'La build non può equipaggiarlo' }}.</p>
        <div v-else class="stack">
          <div v-if="effect.slots.length > 1" class="segmented" role="group" aria-label="Slot"><button v-for="(s, i) in effect.slots" :key="s.slot" :aria-pressed="at === i" @click="at = i">{{ slotName(s.slot) }}</button></div>
          <p class="muted small">Base e mod scelti, a roll medi{{ baseNow?.quality ? ', con 20% di qualità e senza rune' : '' }}, al posto di {{ worn.replaces ?? 'uno slot vuoto' }}.</p>
          <Both :key="worn.slot" :c="worn" :goal-first="!!from" />
          <p v-if="(worn.now ?? worn).problems.length" class="notice"><b>Se lo metti oggi:</b> {{ mend((worn.now ?? worn).problems, effect.goal, worn.slot) }}.</p>
          <div v-if="!build.fromPob" class="row"><button @click="put">L'ho craftato, mettilo nella build</button></div>
          <p v-if="said" class="up" role="status">{{ said }} <a :href="`#${game}/build/diario`">Apri il diario</a></p>
        </div>
      </template>

      <template #buy><div v-if="target" class="stack">
        <TradeSearch :game="game" :league="state.config.current" :item="target" :category="tradeCategory(type)" :share="100" />
        <template v-if="plan?.routes.length">
          <label class="buy">Prezzo più basso che trovi, in divine <input v-model.number="buy" type="number" min="0" step="any" /></label>
          <p v-if="verdict" role="status"><strong>{{ verdict }}</strong></p>
        </template>
      </div></template>
    </Board>
  </template>
</template>

<style scoped>
.target { display: grid; gap: .8rem; padding: .9rem; border-radius: 9px; background: var(--sunk); border: 1px solid color-mix(in srgb, var(--edge) 35%, var(--line)); } .big { font-size: 1.25rem; }
.affixes { display: grid; gap: .35rem; } .want { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; gap: .1rem .5rem; padding: .35rem .3rem .35rem .7rem; border-radius: 7px; background: var(--raised); } .want p { color: #a9b4f5; font-size: .92rem; } .want select { padding: .2rem .4rem; font-size: .85rem; }
.slot { padding: .35rem .7rem; border: 1px dashed var(--line-strong); border-radius: 7px; }
.routes { display: grid; grid-template-columns: repeat(auto-fill, minmax(11.5rem, 1fr)); gap: .5rem; align-items: center; } .routes button { display: grid; gap: .1rem; text-align: left; white-space: normal; padding: .5rem .7rem; font-size: .88rem; } .routes button[aria-pressed='true'] { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 12%, transparent); } .routes b { font-variant-numeric: tabular-nums; }
.manual { padding: .6rem .8rem; border-radius: 9px; background: var(--sunk); border: 1px solid var(--line); } .manual summary { cursor: pointer; } .manual p { margin: .5rem 0; }
.prices { display: grid; grid-template-columns: repeat(auto-fill, minmax(17rem, 1fr)); gap: .4rem 1.2rem; } .prices label { display: flex; align-items: center; justify-content: space-between; gap: .6rem; } .prices span { display: flex; align-items: center; gap: .45rem; min-width: 0; } .prices input { width: 5.5rem; flex: none; }
.redo summary { cursor: pointer; } .redo .stack { padding-top: .6rem; gap: .6rem; } .short { width: 5.5rem; } .buy { max-width: 18rem; }
</style>
