<script setup lang="ts">
import { computed, nextTick, onActivated, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import type { AppState, BuildEntry, CraftBase, CraftItem, CraftMethods, CraftMod, CraftPlan, CraftPool, CraftRoute, CraftSeries, Game, GameState, GearItem, Improve, Want } from '../../shared/types.ts'
import TradeSearch from '../TradeSearch.vue'
import BasePick from '../craft/BasePick.vue'
import Bench from '../craft/Bench.vue'
import Combos from '../craft/Combos.vue'
import ImprovePanel, { type Held } from '../craft/Improve.vue'
import ItemSlots from '../craft/ItemSlots.vue'
import MethodsView from '../craft/MethodsView.vue'
import ModPicker from '../craft/ModPicker.vue'
import StartBar, { type From } from '../craft/StartBar.vue'
import StartItem from '../craft/StartItem.vue'
import { slotsOf, type Slot } from '../craft/slots.ts'
import { ONE, explain, skeleton, wantsOf, within } from '../../shared/affixes.ts'
import ModTable from '../craft/ModTable.vue'
import RouteView from '../craft/RouteView.vue'
import { brief, money as moneyIn } from '../craft/words.ts'
import { gameText, tradeCategory } from '../gametext.ts'
import { api, num } from '../lib.ts'
import { parseItem, titleOf, type Item } from '../parsers/index.ts'
import Art from '../ui/Art.vue'
import Both from '../ui/Both.vue'
import Chips from '../ui/Chips.vue'
import { tryOn, type TryOn } from '../ui/tryon.ts'
import Wait from '../ui/Wait.vue'
import { NOTHING, readItems } from '../found.ts'
import { craftRequest } from '../ui/request.ts'
import { followed, type Step } from '../float/follow.ts'
import { openPane, pane, taste } from '../float/pane.ts'
import { itemName, mend, slotInText, slotName } from '../why.ts'

const props = defineProps<{ game: Game; state: GameState; app: AppState; sub?: string }>()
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

const types = computed(() => new Set((bases.value ?? []).map(b => b.type)))
const choices = computed(() => (bases.value ?? []).filter(b => b.type === type.value))
/** what the build asked for, chosen as soon as the modifiers of its base are in */
let pending: Extract<typeof craftRequest.value, { wants: unknown }> | null = null
const from = ref('')
const build = ref<BuildEntry | null>(null), /** it is known whether there is one */ buildRead = ref(false)
onActivated(async () => { build.value = (await api<BuildEntry[]>(`/builds?game=${props.game}`).catch(() => [])).find(b => b.active) ?? null; buildRead.value = true })
onMounted(async () => {
  if (!props.state.engine) return
  try { bases.value = await api<CraftBase[]>(`/craft/bases?game=${props.game}`)
    const ask = craftRequest.value?.game === props.game ? craftRequest.value : null
    craftRequest.value = null
    if (ask && 'text' in ask) {
      startFrom.value = 'paste'
      await paste(ask.text, !ask.improve)
      if (base.value) return
    } else if (ask && 'improve' in ask) wornAsked = ask.improve
    const goal = ask && 'wants' in ask ? ask : null
    type.value = goal && types.value.has(goal.type) ? goal.type : 'Ring'
    if (goal) { pending = goal; from.value = goal.slot; startFrom.value = 'base'; view.value = 'how' }
  } catch (e) { error.value = (e as Error).message }
})
watch(type, () => {
  if (choices.value.some(b => b.name === base.value)) return
  if (pending && choices.value.some(b => b.name === pending!.base)) { base.value = pending.base; ilvl.value = pending.ilvl } else base.value = choices.value[0]?.name ?? ''
})
const setup = computed(() => ({ game: props.game, base: base.value, ilvl: ilvl.value, influences: [influence.value, second.value].filter(Boolean), later: later.value && !!influence.value }))
watch(influence, i => { if (!i || i === second.value) second.value = '' })
let ticket = 0, loaded = '', asking = ''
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
    if (held !== s.base) {
      held = s.base
      if (owned.value && startFrom.value !== 'hand') { leave(); startFrom.value = 'base'; choosing.value = true } else { mine.value = { rarity: 0, mods: [] }; origin.value = null }
    }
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
/** the item being made again: what could not be copied */
const lost = ref<{ of: number; list: string[] } | null>(null)

// ---- what is on screen: the item on one side, one thing at a time on the other
const tab = ref<'craft' | 'mods' | 'bench' | 'combos'>('craft'), view = ref<'advice' | 'how' | 'pick' | 'edit'>('how'), startFrom = ref<From>('gear'), choosing = ref(true)
const TABS: [typeof tab.value, string, at: string][] = [['craft', 'Crafta', ''], ['combos', 'Combinazioni', 'combinazioni'], ['mods', 'Tutti i mod', 'mod'], ['bench', 'Banco', 'banco']]
// each one has its own address, so that the browser goes back and forward between them
watch(() => props.sub, s => { tab.value = TABS.find(t => t[2] === s)?.[0] ?? 'craft' }, { immediate: true })
watch(tab, t => { const at = TABS.find(x => x[0] === t)![2]; if (at !== (props.sub ?? '')) location.hash = `${props.game}/crafting${at && `/${at}`}` })
const work = ref<HTMLElement>(), card = ref<HTMLElement>()
/** On a phone the two sides are one above the other: whoever asks for something is taken there. */
async function show(v: typeof view.value) {
  view.value = v; tab.value = 'craft'
  await nextTick()
  if (work.value && card.value && work.value.offsetTop > card.value.offsetTop + 40) work.value.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
}

// ---- where the work starts: a white base, or an item already in hand
/** everything the build has, and what of it can be crafted */
const everything = shallowRef<GearItem[] | null>(null)
const owned = ref(false), mine = ref<CraftItem>({ rarity: 0, mods: [] }), picked = ref(''), trouble = ref('')
/** an item just chosen, to be read as soon as the modifiers of its base are in */
let source: { base: string; read: (list: CraftSeries[]) => void } | null = null, held = ''
function read() { const s = source!; source = null; s.read(pool.value!.list) }
/** `keep`: what is wanted has been chosen already. Otherwise everything the item has is worth keeping until somebody says so. */
function begin(b: CraftBase, item: CraftItem, from: Origin | null = null, keep = false) {
  mine.value = item; held = b.name; origin.value = from; owned.value = true
  if (!keep) { wants.value = wantsOf(item.mods, pool.value!.list).wants; place.value = new Map(); lost.value = null; warn.value = '' }
}
const start = computed<CraftItem>(() => (owned.value ? mine.value : { rarity: 0, mods: [] }))
watch([build, bases, buildRead], async ([b, all, read], old) => {
  if (old[0]?.id !== b?.id) { everything.value = null; if (picked.value) leave() }
  if (everything.value || !all || !read) return
  if (!b) { everything.value = []; if (startFrom.value === 'gear' && !owned.value) startFrom.value = 'paste'; return }
  const list = await api<GearItem[]>(`/craft/gear?build=${b.id}`).catch(e => { trouble.value = (e as Error).message; return [] })
  if (build.value?.id !== b.id) return
  everything.value = list.filter(g => find(g.item.base))
  if (wornAsked) { const i = everything.value.findIndex(g => g.slot === wornAsked && !g.kept); wornAsked = ''; if (i >= 0) pick(`${i}|${everything.value[i].slot}`) }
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
/** An item as it was chosen: what it takes to read its modifiers once those of its base are in. */
interface Source { b: CraftBase | undefined; level?: number | null; has: string[]; rarity: 0 | 1 | 2; mods: (list: CraftSeries[]) => CraftMod[]; from: Origin }
type Origin = Omit<Held, 'item' | 'setup'>
const chosenItem = shallowRef<Source | null>(null)
/** where the item in hand comes from, with the text the build needs to try it */
const origin = shallowRef<Origin | null>(null)
/** one that takes no modifiers: unique, corrupted or mirrored. It leaves the rest of the page alone */
const fixed = shallowRef<Origin | null>(null)
const plain = (l: string) => l.replace(/ \(Not supported in PoB yet\)$/, '')
const originOf = (g: GearItem): Origin => ({ lines: g.item.lines.map(plain), name: itemName(g.item), base: g.item.base, rarity: g.item.rarity, raw: g.raw, slot: g.slot, worn: !g.kept, frozen: g.mirrored ? 'specchiato' : g.unique ? 'unico' : g.corrupted ? 'corrotto' : '' })
/** Nothing in hand any more. */
function leave() { fixed.value = null; chosenItem.value = null; picked.value = ''; trouble.value = ''; worth.value = null; pickedSlot.value = ''; owned.value = false; mine.value = { rarity: 0, mods: [] }; origin.value = null }
/** `again`: not to change this one, but to make another like it from a white base. `keep`: with the modifiers chosen before. */
async function open(s: Source, again = false, keep = false) {
  fixed.value = null; trouble.value = ''; worth.value = null; pickedSlot.value = ''
  chosenItem.value = s
  if (s.from.frozen && !again) { fixed.value = s.from; owned.value = false; choosing.value = false; await show('advice'); return }
  if (!s.b) { trouble.value = `Non trovo la base ${s.from.base} tra quelle craftabili.`; choosing.value = true; return }
  const b = s.b
  choosing.value = again
  if (again) startFrom.value = 'base'
  await take(b, s.level, s.has, list => { const mods = s.mods(list); if (again) copy(mods); else begin(b, { rarity: s.rarity, mods }, s.from, keep) })
  await show(again || keep ? 'how' : 'advice')
}
function pick(key: string, keep = false) {
  const g = everything.value?.[parseInt(key)]
  if (!g) return
  const b = find(g.item.base)
  leave(); picked.value = key; startFrom.value = 'gear'
  if (!keep) from.value = ''
  void open({ b, level: g.item.ilvl, has: g.influences, rarity: RARITY[g.item.rarity] ?? 2, mods: list => explain(g.mods, list, b?.type === 'Jewel' ? 2 : 3), from: originOf(g) }, false, keep)
}
/** The worn item that a target of the build would replace: a craft can start from it too. */
const rival = computed(() => { const i = from.value ? (everything.value ?? []).findIndex(g => g.slot === from.value && !g.kept && !g.corrupted && !g.unique) : -1; return i < 0 ? null : { key: `${i}|${from.value}`, item: everything.value![i].item } })
async function paste(text: string, again = false) {
  leave(); from.value = ''; startFrom.value = 'paste'
  try {
    const bare = !/^\{ .*Modifier/m.test(text)
    if (bare && !buildRead.value) await new Promise<void>(done => { const stop = watch(buildRead, () => { stop(); done() }) })
    if (bare && build.value) { await plainly(text, again); return }
    const it = await parseItem(props.game, text), frozen = it.mirrored ? 'specchiato' : it.rarity === 'Unique' ? 'unico' : it.corrupted ? 'corrotto' : ''
    if (again && it.rarity === 'Unique') throw new Error('Un unico non si crafta.')
    if ((!frozen || again) && it.needsAdvanced) throw new Error('Copialo dal gioco con Ctrl+Alt+C, così ci sono anche i nomi dei mod.')
    await open({ b: find(it.base), level: it.itemLevel, has: INFLUENCES.filter(([id, name]) => id && new RegExp(`^${name} Item$`, 'm').test(it.rawText)).map(x => x[0]), rarity: it.rarity === 'Rare' ? 2 : it.rarity === 'Magic' ? 1 : 0, mods: list => named(it, list),
      from: { name: titleOf(it), base: it.base, rarity: it.rarity.toUpperCase(), raw: it.rawText, frozen, lines: it.mods.flatMap(m => m.lines.map(l => l.text)) } }, again)
  } catch (e) { trouble.value = (e as Error).message; choosing.value = true }
}
/** Copied with Ctrl+C alone, or from the trade site: no names of modifiers, but their values say which ones they are. */
async function plainly(text: string, again: boolean) {
  const items = await readItems(props.game, text)
  if (!items.length) throw new Error(NOTHING)
  const g = await api<GearItem>('/craft/gear', { build: build.value!.id, raw: items[0].raw })
  if (again && g.unique) throw new Error('Un unico non si crafta.')
  const b = find(g.item.base)
  await open({ b, level: g.item.ilvl, has: g.influences, rarity: RARITY[g.item.rarity] ?? 2, mods: list => explain(g.mods, list, b?.type === 'Jewel' ? 2 : 3), from: { ...originOf({ ...g, raw: items[0].raw }), slot: undefined, worn: false } }, again)
}
/** From an item in hand to a new one like it. */
const again = () => { if (chosenItem.value) void open(chosenItem.value, true); else { const { mods } = mine.value; copy(mods); startFrom.value = 'base'; choosing.value = true; void show('how') } }
watch(startFrom, f => {
  // a white base or an empty item start from nothing: what was in hand goes
  if (f === 'base' && owned.value) { const w = wants.value; leave(); wants.value = w }
  else if (f === 'hand' && !origin.value) { fixed.value = null; mine.value = { rarity: 0, mods: [] }; held = base.value; owned.value = true; wants.value = new Map(); place.value = new Map(); void show('edit') }
  if (f === 'base' || f === 'hand') fixed.value = null
})
/** The item in hand corrected by hand: a new modifier is there to stay, until somebody says otherwise. */
function edit(item: CraftItem) {
  const list = pool.value!.list, had = new Set(mine.value.mods.map(m => m.key)), now = new Set(item.mods.map(m => m.key)), w = new Map(wants.value)
  for (const m of mine.value.mods) if (!now.has(m.key)) w.delete(m.key)
  for (const m of item.mods) { const old = mine.value.mods.find(x => x.key === m.key); if (!had.has(m.key) || (old!.tier !== m.tier && w.get(m.key) === old!.tier)) for (const [k, t] of wantsOf([m], list).wants) w.set(k, t) }
  wants.value = w; mine.value = item; origin.value = null
}
const improving = computed<Held | null>(() => {
  if (fixed.value || !owned.value || !mine.value.mods.length || held !== base.value) return fixed.value
  // written by hand: the base alone, its modifiers come apart
  const from = origin.value ?? { name: base.value, base: base.value, rarity: ['NORMAL', 'MAGIC', 'RARE'][mine.value.rarity], frozen: '' as const, raw: gameText(props.game, { type: type.value, base: base.value, ilvl: ilvl.value, implicit: baseNow.value?.implicit, quality: baseNow.value?.quality, mods: mine.value.mods.map(m => ({ type: m.side, affix: m.affix, tier: m.tier || 1, lines: m.text })) }) }
  return { ...from, item: mine.value, setup: { ...setup.value, prices: own.value } }
})
/** Both sides have something to say: the advice for the build and the way to get what was chosen. Without a build there is only the second. */
const canAdvise = computed(() => !!build.value && !!improving.value)
const shown = computed(() => (view.value === 'advice' && !canAdvise.value ? 'how' : view.value))

// ---- the places of the item: what stays, what changes, what is still to come
const place = ref(new Map<string, string>()), pickedSlot = ref(''), worth = shallowRef<Improve | null>(null)
const slots = computed(() => (pool.value ? slotsOf(start.value, wants.value, pool.value, place.value) : [])), slot = computed(() => slots.value.find(s => s.id === pickedSlot.value))
/** Something is asked for that the item does not have yet. */
const changed = computed(() => slots.value.some(s => ['up', 'swap', 'new'].includes(s.kind))), kept = computed(() => slots.value.some(s => s.mod && s.want && (s.kind === 'keep' || s.kind === 'fixed')))
/** What the advice says each modifier gives to the build, for whoever chooses one. */
const gains = computed(() => new Map((worth.value?.steps ?? []).filter(s => s.kind === 'add' || s.kind === 'swap').flatMap(s => (s.wants ?? []).filter(w => !mine.value.mods.some(m => m.key === w.key)).map(w => [w.key, { gain: s.gain, tier: w.tier }] as const)).reverse()))
function openSlot(s: Slot) { warn.value = ''; if (shown.value === 'pick' && pickedSlot.value === s.id) { closeSlot(); return } pickedSlot.value = s.id; void show('pick') }
function closeSlot() { pickedSlot.value = ''; warn.value = ''; view.value = changed.value ? 'how' : 'advice' }
/** What a place asks for goes, and what the item has there with it. */
const without = (s: Slot) => { const w = new Map(wants.value); if (s.want) w.delete(s.want.key); if (s.mod) w.delete(s.mod.key); return w }
function choose(s: CraftSeries, tier: number) {
  const at = slot.value, old = wants.value
  if (!at) return
  wants.value = without(at); warn.value = ''
  toggle(s)
  if (!wants.value.has(s.key)) { wants.value = old; return }
  setTier(s.key, tier); place.value = new Map(place.value).set(s.key, at.id)
  pickedSlot.value = ''; void show('how')
}
/** Back to what the item has. */
function restore(s: Slot) {
  const w = without(s)
  if (s.mod) for (const [k, t] of wantsOf([s.mod], pool.value!.list).wants) w.set(k, t)
  wants.value = w; closeSlot()
}
function loosen(s: Slot) { wants.value = without(s); closeSlot() }

/** What the advice asks of each change: the best way that keeps what is good, or the whole strategy when there is nothing to keep. */
const costOf = (list: Want[], signal: AbortSignal) => api<CraftMethods | CraftPlan>(list.some(w => mine.value.mods.some(m => m.key === w.key && m.tier && m.tier <= w.tier)) ? '/craft/methods' : '/craft/plan', { ...setup.value, wants: list, basePrice: Number(basePrice.value) || 0, prices: own.value, item: mine.value }, { signal, quiet: true })
async function howTo(list: Want[]) {
  owned.value = true; from.value = ''; warn.value = ''; lost.value = null; place.value = new Map()
  wants.value = new Map(list.map(w => [w.key, w.tier]))
  await show('how')
}

// ---- an item to make again: all its modifiers become the wanted ones
function copy(mods: CraftMod[]) {
  const r = wantsOf(mods, pool.value!.list)
  wants.value = r.wants; place.value = new Map(); warn.value = ''; from.value = ''; owned.value = false; origin.value = null; held = base.value
  lost.value = { of: mods.length, list: r.lost }
}
/** From the bench: what just came out is the item to go on with. */
const goOn = (item: CraftItem) => { const w = wants.value; leave(); mine.value = item; held = base.value; owned.value = true; wants.value = w; choosing.value = false; void show('how') }
/** From the bench: how what just came out could have been made. */
async function redo(item: CraftItem) {
  leave(); copy(item.mods); startFrom.value = 'base'; choosing.value = true
  await show('how')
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
/** What the exchange does not trade, whoever asked for it. */
const manual = computed(() => plan.value?.manual ?? methods.value?.manual ?? [])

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
/** Somebody is looking at the whole strategy: it is worked out by itself. For whoever is not, only its best route is kept ready. */
const needed = computed(() => tab.value === 'craft' && shown.value === 'how' && !!chosen.value.length && !fixed.value && (short.value ? wholeOpen.value : changed.value || !owned.value))
watch([request, start, own, pool, needed], () => {
  clearTimeout(soon)
  if (ahead && ahead.key !== JSON.stringify(question())) { ahead.stop.abort(); ahead = null }
  soon = setTimeout(() => {
    if (!chosen.value.length || loaded !== JSON.stringify(setup.value)) return
    if (needed.value) { if (!plan.value) void calculate() } else if (!short.value && !fixed.value) void look().catch(() => {})
  }, 400)
})
onUnmounted(() => { clearTimeout(soon); clearTimeout(brief1); clearTimeout(settle); ahead?.stop.abort(); task.abort(); trial.abort() })
/** Work for a goal that has changed is called off. */
let task = new AbortController()
watch([request, start], () => { task.abort(); looking.value = 0; plan.value = null; route.value = 'best' }, { deep: true })
const asked = ref<{ request: Record<string, unknown>; start: CraftItem } | null>(null)
async function calculate() {
  task.abort()
  const { signal } = task = new AbortController(), body = question(), { item, ...full } = body
  busy.value = true; looking.value = 0
  try {
    const p = await look()
    if (signal.aborted) return
    asked.value = { request: full, start: item }
    plan.value = p; error.value = ''
    void others(p, body, signal)
  } catch (e) { if (!signal.aborted) error.value = (e as Error).message } finally { if (!signal.aborted) busy.value = false }
}
// ---- the short way: the item in hand keeps what is good on it
/** an item with something to keep has short ways of its own; anything else is a craft from the start */
const short = computed(() => owned.value && !fixed.value && changed.value && kept.value)
const methods = shallowRef<CraftMethods | null>(null), lookingShort = ref(false)
let trial = new AbortController(), brief1: ReturnType<typeof setTimeout> | undefined
watch([short, shown, request, start, own, pool], () => {
  const body = question(), key = JSON.stringify(body)
  if (!short.value || shown.value !== 'how') { if (!short.value) { clearTimeout(brief1); trial.abort(); methods.value = null; asking = '' } return }
  if (key === asking) return
  asking = key
  clearTimeout(brief1); trial.abort(); methods.value = null; lookingShort.value = true
  brief1 = setTimeout(async () => {
    const { signal } = trial = new AbortController()
    try { const r = await api<CraftMethods>('/craft/methods', body, { signal }); if (!signal.aborted) { methods.value = r; error.value = '' } } catch (e) { if (!signal.aborted) error.value = (e as Error).message } finally { if (!signal.aborted) lookingShort.value = false }
  }, 150)
}, { immediate: true })
/** the whole strategy, new bases included: asked for when somebody opens it */
const wholeOpen = ref(false)
watch(short, () => { wholeOpen.value = false })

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
/** Takes the strategy to the window over the game, one step at a time. */
function follow(steps: Step[], price: string) {
  followed.value = { game: props.game, name: title.value, base: base.value, goal: names.value, cost: price, steps, at: 0 }
  taste.off = taste.off.filter(x => x !== 'craft'); taste.shut = taste.shut.filter(x => x !== 'craft')
  if (!pane.value) void openPane().catch(e => { error.value = (e as Error).message })
}
/** The cheapest strategy does not start from the item in hand, it buys another base. */
const scrapped = computed(() => !!asked.value?.start.mods.length && current.value?.id === 'best' && current.value.steps[0]?.id === 'base'), mineToo = computed(() => plan.value?.routes.find(r => r.id === 'mine'))
const finished = computed(() => chosen.value.map(s => { const tier = wants.value.get(s.key)!; return { type: s.side, affix: s.tiers[tier - 1].affix, tier, lines: s.tiers[tier - 1].text } }))

// ---- what the finished item does to the build
const effect = ref<TryOn | null>(null), at = ref(0), said = ref('')
const baseNow = computed(() => choices.value.find(b => b.name === base.value))
const result = computed(() => gameText(props.game, { type: type.value, base: base.value, ilvl: ilvl.value, implicit: baseNow.value?.implicit, quality: baseNow.value?.quality, mods: finished.value }))
const worn = computed(() => effect.value?.slots[at.value] ?? null)
/** The finished item, on the build and for the trade: as soon as what is wanted stands still. */
let settle: ReturnType<typeof setTimeout> | undefined
watch(() => (shown.value === 'how' && (changed.value || !owned.value) && chosen.value.length ? result.value : ''), raw => {
  clearTimeout(settle); effect.value = null; target.value = null; said.value = ''
  if (raw) settle = setTimeout(() => { void tryIt(raw).catch(e => { error.value = (e as Error).message }); void parseItem(props.game, gameText(props.game, { type: type.value, base: base.value, ilvl: ilvl.value, mods: finished.value }, 0)).then(t => { if (raw === result.value) target.value = t }, () => null) }, 500)
})
async function tryIt(raw: string) {
  at.value = 0
  if (!build.value) return
  const r = await tryOn(build.value.id, raw)
  if (raw !== result.value) return
  const i = r.slots.findIndex(s => s.slot === from.value)
  effect.value = r; at.value = i < 0 ? r.best : i
}
async function put() {
  try { await api('/build/change', { id: build.value!.id, items: [{ slot: worn.value!.slot, raw: result.value }] }); said.value = 'È nella build con roll medi, e il cambio è nel diario.' } catch (e) { error.value = (e as Error).message }
}
const unit = props.state.config.base.label
const divPrice = computed(() => plan.value?.divPrice ?? methods.value?.divPrice ?? worth.value?.divPrice ?? null)
const inDiv = (n: number | null) => (n === null || !divPrice.value ? null : n / divPrice.value)
const cost = computed(() => moneyIn(unit, divPrice.value))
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
const missing = computed(() => manual.value.filter(m => m.price === null).length)
/** the bench goes on by itself while nobody looks: it is made only once somebody has */
const benched = ref(false)
watch(tab, t => { if (t === 'bench') benched.value = true })
/** an item to look at: until then only the question is on the page */
const here = computed(() => !!pool.value && (owned.value || startFrom.value === 'base') || !!fixed.value)
/** What stays on the item only because it is there: when it may go too, the side has more room and the ways work more often. */
const spare = computed(() => (short.value && worth.value ? slots.value.filter(s => { const w = s.at === undefined ? undefined : worth.value!.mods[s.at]; return s.kind === 'keep' && !!w && !w.unknown && w.score < .5 && !w.needed?.length && slots.value.some(x => x.side === s.side && (x.kind === 'swap' || x.kind === 'up' || x.kind === 'new')) }) : []))
const letGo = () => { const w = new Map(wants.value); for (const s of spare.value) w.delete(s.want!.key); wants.value = w }
/** From the table of modifiers to the way to get them: without an item in hand, a white base is the start. */
function toHow() { if (!owned.value) { startFrom.value = 'base'; fixed.value = null } void show('how') }
const title = computed(() => fixed.value?.name ?? origin.value?.name ?? base.value), note = computed(() => { const f = fixed.value ?? origin.value; return f ? [f.name === f.base ? '' : f.base, f.slot && slotInText(f.slot), f.slot ? (f.worn ? 'addosso' : 'da valutare') : '', f.frozen, fixed.value ? '' : `livello ${ilvl.value}`].filter(Boolean).join(', ') : `${owned.value ? ['Bianco', 'Magico', 'Raro'][mine.value.rarity] : chosen.value.length ? `Dovrà essere ${enough.value.toLowerCase()}` : 'Base bianca'}, livello item ${ilvl.value}` })
const rarity = computed(() => fixed.value?.rarity ?? (owned.value ? ['NORMAL', 'MAGIC', 'RARE'][mine.value.rarity] : 'NORMAL'))
const NONE = { done: 'L\'item ha già tutti i mod che vuoi.', stuck: 'Così non si può: un mod fratturato, che nessun orb toglie, occupa il posto che serve. Scegli meno mod da quel lato o parti da una base nuova.', long: 'Questa combinazione è troppo complicata per un metodo breve: guarda la strategia completa qui sotto.', none: 'Partendo da questo item non c\'è un modo di arrivarci tenendo i mod buoni. Prova con un tier più basso o un mod in meno, oppure guarda la strategia completa.' }
</script>

<template>
  <section v-if="!state.engine" class="card stack">
    <h2>Mancano i dati dei mod</h2>
    <p>Arrivano con il motore di Path of Building. Installalo dalla <a :href="`#${game}/lega`">pagina Lega</a>.</p>
  </section>
  <template v-else>
    <p v-if="error" class="notice" role="alert">{{ error }}</p>
    <p v-if="!bases && !error" class="muted" role="status">Leggo i mod dai dati di gioco…</p>
    <div v-if="bases" class="segmented top-tabs" role="group" aria-label="Cosa vuoi fare"><button v-for="[id, t] in TABS" :key="id" :aria-pressed="tab === id" @click="tab = id">{{ t }}</button></div>

    <div v-if="bases" v-show="tab === 'craft'" class="page">
      <StartBar v-if="choosing || !here" v-model:from="startFrom" :game="game" :gear="everything" :build="buildRead && !build ? null : build?.name ?? ''" :picked="picked" :error="trouble" :closable="here" @pick="pick" @paste="paste" @close="choosing = false">
        <BasePick v-model:type="type" v-model:base="base" v-model:ilvl="ilvl" v-model:influence="influence" v-model:second="second" v-model:later="later" :game="game" :bases="bases" />
        <p v-if="startFrom === 'base' && from" class="small">Dal BiS della build, {{ slotInText(from, { base }) }}: i mod sono già scelti, cambiali se vuoi.<template v-if="rival"> Oggi lì hai {{ itemName(rival.item) }}. <button class="quiet" @click="pick(rival.key, true)">Parti da quello</button></template></p>
        <p v-else-if="lost" class="small" :class="{ muted: lost.of && !lost.list.length }">{{ !chosen.length ? 'Non ho trovato mod da rifare su questo item.' : `${lost.list.length ? `Ho copiato ${lost.of - lost.list.length} mod su ${lost.of}. Non si possono chiedere: ${lost.list.join('; ')}.` : 'Ho copiato tutti i mod.'} Togli quelli che non ti servono: ogni mod in più alza molto il costo.` }}</p>
        <p v-else-if="startFrom === 'base'" class="small muted">Vuoi rifare un item che hai già o che hai visto? Sceglilo o incollalo, poi premi «Rifallo da zero».</p>
      </StartBar>

      <div v-if="here" class="desk">
        <div ref="card">
          <ItemSlots :game="game" :base="fixed?.base ?? base" :name="title" :note="note" :rarity="rarity" :item="start" :most="most" :slots="slots" :open="shown === 'pick' ? pickedSlot : ''" :worth="worth?.mods ?? null" :lines="fixed?.lines" @open="openSlot" @undo="restore" @tier="setTier">
            <template #head><button v-if="!choosing" class="quiet" @click="choosing = true">Cambia item</button></template>
            <div v-if="fixed ? fixed.rarity !== 'UNIQUE' : owned" class="row foot">
              <button v-if="!fixed" class="quiet" :aria-pressed="shown === 'edit'" @click="show('edit')">Correggi i mod</button>
              <button v-if="fixed || mine.mods.length" class="quiet" @click="again">Rifallo da zero</button>
            </div>
          </ItemSlots>
        </div>

        <div ref="work" class="card side">
          <div v-if="canAdvise && !fixed && (shown === 'advice' || shown === 'how')" class="segmented" role="group" aria-label="Cosa vuoi vedere"><button :aria-pressed="shown === 'advice'" @click="view = 'advice'">Cosa conviene</button><button :aria-pressed="shown === 'how'" @click="view = 'how'">Come ottenerlo</button></div>
          <ImprovePanel v-if="build && improving" v-show="shown === 'advice'" :game="game" :build="build" :held="improving" :unit="unit" :cost="costOf" :titled="!fixed" @plan="howTo" @found="worth = $event" />
          <ModPicker v-if="shown === 'pick' && slot && pool" :game="game" :pool="pool" :slot="slot" :wants="wants" :gains="gains" :warn="warn" @choose="choose" @keep="restore(slot)" @loose="loosen(slot)" @close="closeSlot" />
          <StartItem v-else-if="shown === 'edit'" :game="game" :base="base" :pool="pool" :item="mine" :read="!!origin" :guessed="!!origin?.slot" @change="edit" @close="choosing = false; closeSlot()" />

          <div v-if="shown === 'how' && !fixed" class="stack">
            <div v-if="owned && !changed" class="stack tight hint">
              <h2>{{ mine.mods.length ? 'Cosa vuoi cambiare?' : 'Che mod ha l\'item?' }}</h2>
              <p v-if="mine.mods.length">Tocca un mod dell'item per tenerlo, alzarlo o cambiarlo con un altro. Tocca un posto libero per riempirlo. Qui trovi subito tutti i modi per arrivarci, passo per passo.</p>
              <div v-else class="row"><button class="primary" @click="show('edit')">Scrivi i mod che ha</button></div>
            </div>
            <div v-else-if="!chosen.length" class="stack tight hint"><h2>Che mod vuoi?</h2><p>Tocca un posto libero dell'item e scegli il mod: la strategia arriva da sola.</p></div>
            <template v-else>
              <h2 v-if="!canAdvise">Come ottenerlo</h2>
              <p v-if="twoAbyss" class="notice">Due mod dell'Abyss insieme li dà solo Omen of Putrefaction: l'item resta corrotto e non si modifica più.</p>
              <template v-if="short">
                <p v-if="spare.length && !methods?.none" class="small spare row"><span class="grow">{{ spare.length > 1 ? 'Anche questi mod non servono' : 'Anche questo mod non serve' }} alla build: {{ spare.map(s => s.mod!.text.join(' / ')).join('; ') }}. Se {{ spare.length > 1 ? 'possono' : 'può' }} andare via, riesce più spesso.</span><button @click="letGo">{{ spare.length > 1 ? 'Lasciali andare' : 'Lascialo andare' }}</button></p>
                <Wait v-if="lookingShort && !methods" :rows="4">Provo blocchi, omen e ordine dei passi…</Wait>
                <p v-else-if="methods?.none" class="notice">{{ NONE[methods.none] }}</p>
                <MethodsView v-else-if="methods" :game="game" :found="methods" :names="names" :sides="chosen.map(s => s.side)" :most="most" :money="cost" @follow="follow" />
              </template>
              <component :is="short ? 'details' : 'div'" class="whole" :open="short ? wholeOpen : undefined" @toggle="short && (wholeOpen = ($event.target as HTMLDetailsElement).open)">
                <summary v-if="short">Strategia completa: insisti finché esce, anche con basi nuove</summary>
                <div v-if="needed" class="stack">
                  <Wait v-if="!plan && !error" :rows="4">Cerco la strategia che costa meno…</Wait>
                  <template v-else-if="plan">
                    <p v-if="plan.done" class="muted">L'item ha già tutti i mod che vuoi.</p>
                    <p v-else-if="!current" class="muted">Con i metodi che l'hub conosce non si arriva a questa combinazione da qui. Prova con meno mod, tier più bassi o una base nuova.</p>
                    <template v-else>
                      <label v-if="plan.routes.length > 1" class="alt">Strategia <select v-model="route"><option v-for="r in plan.routes" :key="r.id" :value="r.id">{{ r.name }}: {{ cost(r.cost) }}</option></select></label>
                      <p v-if="looking > 0" class="muted small" role="status">{{ looking === 1 ? 'Ne manca ancora una…' : `Calcolo altre ${looking} alternative…` }}</p>
                      <p v-if="scrapped" class="notice">{{ mineToo && mineToo.cost < current.cost * 1.05 ? 'Qui si riparte da una base nuova, ma continuare sul tuo item costa quasi uguale.' : 'Conviene ripartire da una base nuova.' }} {{ mineToo ? `Continuare sul tuo item costa in media ${cost(mineToo.cost)}.` : looking > 0 ? 'Calcolo quanto costa continuare sul tuo item…' : 'Continuare sul tuo item costerebbe più di 50 volte tanto, o non è possibile.' }} <button v-if="mineToo" @click="route = 'mine'">Mostrami come</button></p>
                      <RouteView :game="game" :route="current" :names="names" :money="cost" :base="base" @follow="follow" />
                      <p v-if="poe1 && current.steps.some(s => s.prepare)" class="muted small">Le chance del Recombinator sono quelle misurate dai giocatori nella modalità Unpredictable.</p>
                    </template>
                  </template>
                  <label class="buy small">Una base bianca nuova ti costa, in {{ unit }} <input v-model.number="basePrice" type="number" min="0" step="any" /></label>
                </div>
              </component>
              <details v-if="manual.length"><summary>Prezzi da mettere a mano{{ missing ? ` (${missing} ${missing === 1 ? 'manca' : 'mancano'})` : '' }}</summary><div class="stack tight in">
                <p class="muted small">Il currency exchange non li scambia. Senza prezzo i metodi non li usano; se lo scrivi, in {{ unit }}, li ricalcolo.</p>
                <div class="prices small"><label v-for="m in manual" :key="m.name"><span><Art :game="game" :name="m.name" :size="24" />{{ m.name === 'Recombinator' ? 'Recombinator, ogni uso' : m.name }}</span><input :value="typed[m.name] ?? m.price ?? ''" type="number" min="0" step="any" placeholder="?" @input="typed = { ...typed, [m.name]: ($event.target as HTMLInputElement).value }" @change="setPrice(m.name, ($event.target as HTMLInputElement).value)" /></label></div>
              </div></details>
              <details v-if="build"><summary>Cosa cambia per la build <Chips v-if="worn" :c="worn.now ?? worn" class="inline-chips" /></summary><div class="stack in">
                <p v-if="!effect" class="muted" role="status">Provo l'item sulla build…</p>
                <p v-else-if="!worn" class="muted">{{ effect.compared.error ?? 'La build non può equipaggiarlo' }}.</p>
                <template v-else>
                  <div v-if="effect.slots.length > 1" class="segmented" role="group" aria-label="Slot"><button v-for="(s, i) in effect.slots" :key="s.slot" :aria-pressed="at === i" @click="at = i">{{ slotName(s.slot) }}</button></div>
                  <p class="muted small">Base e mod scelti, a roll medi{{ baseNow?.quality ? ', con 20% di qualità e senza rune' : '' }}, al posto di {{ worn.replaces ?? 'uno slot vuoto' }}.</p>
                  <Both :key="worn.slot" :c="worn" :goal-first="!!from" />
                  <p v-if="(worn.now ?? worn).problems.length" class="notice"><b>Se lo metti oggi:</b> {{ mend((worn.now ?? worn).problems, effect.goal, worn.slot) }}.</p>
                  <div v-if="!build.fromPob" class="row"><button @click="put">L'ho craftato, mettilo nella build</button></div>
                  <p v-if="said" class="up" role="status">{{ said }} <a :href="`#${game}/build/diario`">Apri il diario</a></p>
                </template>
              </div></details>
              <details v-if="target"><summary>Oppure compralo già fatto</summary><div class="stack in">
                <TradeSearch :game="game" :league="state.config.current" :item="target" :category="tradeCategory(type)" :share="100" />
                <label class="buy">Prezzo più basso che trovi, in divine <input v-model.number="buy" type="number" min="0" step="any" /></label>
                <p v-if="verdict" role="status"><strong>{{ verdict }}</strong></p>
              </div></details>
              <p class="muted small">Costi medi con i prezzi del currency exchange.{{ poe1 ? '' : ' In PoE 2 sono stime: i pesi dei mod non sono pubblici, quelli dell\'Abyss contano tutti uguali, i catalizzatori valgono ×5 a 20% di qualità.' }}</p>
            </template>
          </div>
        </div>
      </div>
    </div>

    <section v-if="bases && tab === 'combos'" class="card"><Combos :game="game" :unit="unit" /></section>
    <section v-if="bases && tab === 'mods'" class="card stack">
      <BasePick v-model:type="type" v-model:base="base" v-model:ilvl="ilvl" v-model:influence="influence" v-model:second="second" v-model:later="later" :game="game" :bases="bases" />
      <div v-if="chosen.length && (changed || !owned)" class="row"><p class="grow small">Hai scelto: {{ names.join(', ') }}.</p><button class="primary" @click="toHow">Come ottenerli</button></div>
      <p v-if="warn" class="notice" role="alert">{{ warn }}</p>
      <ModTable v-if="pool" :game="game" :pool="pool" :wants="wants" :money="cost" @toggle="toggle" @tier="setTier" />
      <p v-else-if="!error" class="muted" role="status">Leggo i mod della base…</p>
    </section>
    <section v-if="benched && pool && base" v-show="tab === 'bench'" class="card"><Bench :game="game" :base="base" :most="most" :request="asked && plan ? asked.request : settled" :start="asked && plan ? asked.start : start" :route="plan ? current?.id ?? 'best' : 'best'" :steps="plan ? current?.steps.map(s => s.id) : undefined" :known="known" :money="cost" @redo="redo" @start="goOn" /></section>
  </template>
</template>

<style scoped>
.page, .page > *, .side { min-width: 0; } .page { display: grid; gap: 1rem; }
.desk { display: grid; gap: 1rem; grid-template-columns: minmax(19rem, 25rem) minmax(0, 1fr); align-items: start; } .desk > * { min-width: 0; } .side { display: grid; gap: .9rem; scroll-margin-top: 4.5rem; } .side > .segmented { justify-self: start; } .side > * { min-width: 0; }
@media (min-width: 901px) { .desk > :first-child { position: sticky; top: 4.5rem; } } @media (max-width: 900px) { .desk { grid-template-columns: minmax(0, 1fr); } }

.spare { padding: .5rem .7rem; border-radius: 8px; background: var(--sunk); } .top-tabs { justify-self: start; } @media (max-width: 560px) { .top-tabs { font-size: .93rem; } .top-tabs button { padding-inline: .6rem; } } .hint p { max-width: 60ch; } .foot { gap: .3rem .8rem; } .side details { border-top: 1px solid var(--line); padding-top: .7rem; } .side summary { font-weight: 600; } .side :deep(details details) { border-top: 0; padding-top: 0; } .side :deep(details details summary) { font-weight: 400; }
.in { padding-top: .7rem; } .whole[open] > .stack { padding-top: .8rem; } .inline-chips { display: inline-flex; margin-left: .5rem; font-weight: 400; vertical-align: middle; } .alt select { width: 100%; }
.prices { display: grid; grid-template-columns: repeat(auto-fill, minmax(17rem, 1fr)); gap: .4rem 1.2rem; } .prices label { display: flex; align-items: center; justify-content: space-between; gap: .6rem; } .prices span { display: flex; align-items: center; gap: .45rem; min-width: 0; } .prices input { width: 5.5rem; flex: none; }
.buy { max-width: 18rem; }
</style>
