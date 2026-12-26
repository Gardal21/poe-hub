/**
 * The arithmetic of crafting, for both games.
 *
 * An item is reduced to what matters for the goal: rarity, which wanted modifiers are there (good), which are blocked by
 * a tier too low (bad), how many other modifiers fill each side, and which ones are fractured. Every way of crafting is a
 * short list of operations; applied to a state it gives the chance of each state that can follow. The cheapest strategy
 * is then the solution of a Markov decision process: for every state, the action with the lowest expected cost to the end.
 */
export type Side = 0 | 1
export type Rarity = 0 | 1 | 2
export type Op =
  | { do: 'rarity'; to: Rarity }
  /** takes every modifier away, except fractured ones and those of a protected side */
  | { do: 'clear'; keep?: Side }
  /** `room`: the side the next modifier needs; when it is full the removed one comes from there. `full`: only when the next one has no room at all. `marked`: the special modifier */
  | { do: 'remove'; side?: Side; lowest?: boolean; room?: Side; full?: boolean; marked?: boolean; /** something else that may go in place of a modifier, like the lock of the bench */ blank?: number }
  /** `like`: only types that the modifiers on the item already have */
  | { do: 'add'; draw: number; side?: Side; like?: boolean }
  /** adds until the item has as many modifiers as one of the totals, each with its chance */
  | { do: 'fill'; draw: number; totals: [number, number][] }
  /** a modifier known in advance; `want` is the wanted one it touches, -1 when none */
  | { do: 'give'; want: number; good: boolean; side: Side; mod: string; fractured?: boolean; crafted?: boolean }
  /** one of two known modifiers, whichever finds a free slot on its side */
  | { do: 'either'; of: Extract<Op, { do: 'give' }>[] }
  | { do: 'fracture' }
  /** a resistance to another element becomes one to this: which resistances an item has is known only to the simulator */
  | { do: 'flux'; to: string }
  /** `marks` prefixes and suffixes chosen by the player become others of the same side, all fractured. The ones that go are those with a tier too low, then the others that are not wanted */
  | { do: 'reforge'; draw: number; marks: [number, number] }
  | { do: 'craft'; wants: number[]; texts: string[]; meta?: string }
  /** the best of three options for the goal: one from the pool `first`, two from `rest`; `again` offers three more when none is wanted. What is taken is the special modifier of the item */
  | { do: 'reveal'; first: number; rest: number; side?: Side; again?: boolean }
  /** a rare made only of modifiers chosen like that, which nothing can change any more */
  | { do: 'putrefy'; first: number; rest: number; totals: [number, number][] }
  /** an item made for another one is ready */
  | { do: 'take' }
  /** from here on the item rolls the modifiers of its influence too */
  | { do: 'influence' }
  /** splits the item in two and keeps the better half */
  | { do: 'half' }
  /** goes back to how the item was, unless it now has something wanted that it did not have */
  | { do: 'undo' }
  /** recombines the item with one prepared apart */
  | { do: 'merge'; with: number }
  /** the item becomes one prepared apart, or with the rest of the odds is lost */
  | { do: 'become'; item: number; odds: number }

export interface Needs {
  rarity: Rarity[]; min?: number; unfractured?: boolean
  /** at least this many modifiers that a Fracturing Orb could pick: in PoE 2 a desecrated one does not count */
  loose?: number
  /** exactly this many modifiers on a side */
  count?: [Side, number]
  /** a side with a free slot */
  room?: Side
  /** at least this many prefixes and suffixes that are not wanted */
  spare?: [number, number]
  /** without a crafted modifier: an item can have only one in PoE 2 */
  uncrafted?: boolean
  /** with or without a special modifier: unveiled in PoE 1, desecrated in PoE 2 */
  marked?: boolean
  /** before (0) or after (1) an influence is added */
  zone?: 0 | 1
  /** wanted modifiers that must not be there yet, not even with a low tier */
  lacks?: number[]
  /** at least one of these wanted modifiers can still be added: without, there is something cheaper that does the same */
  misses?: number[]
  /** nothing but wanted modifiers, and at least one */
  clean?: boolean
}
/** `last`: only worth it when it finishes the item, like the bench */
export interface Rule { ops: Op[]; needs: Needs; cost: number; last?: boolean }
/** Weights of one random modifier: wanted ones by tier, the others by how many of them the side already has. `apart`: those already on the item come from somewhere else and take no place here. */
export interface Draw { good: number[]; bad: number[]; junk: [number[], number[]]; apart?: boolean }
/** Chance of each required level, for the orbs that take the lowest one away. */
export interface Levels { good: Float64Array[]; bad: Float64Array[]; junk: [Float64Array, Float64Array] }
/** An item made apart from this one: the shapes it comes in, each with its chance. */
export type Spare = [code: number, p: number][]

export const GOAL = -1, LOST = -2
/** `mark` and `made`: which one is the special modifier and which one the crafted one: 0 none, 1 to k a wanted one, k + 1 another prefix, k + 2 another suffix. */
export interface State {
  rarity: Rarity; zone: 0 | 1; mark: number; made: number; status: number[]; junk: [number, number]; count: [number, number]
  /** fractured: which of the wanted ones, how many of the others on each side, and all together */
  locked: boolean[]; held: [number, number]; fractured: number
}
type Shape = Pick<State, 'rarity' | 'status' | 'junk'> & Partial<Pick<State, 'zone' | 'mark' | 'made' | 'locked' | 'held'>>

/** Average weight left on a side after 0, 1, 2… other modifiers took their groups away. */
export function junkLeft(weights: number[]): number[] {
  const all = weights.reduce((n, w) => n + w, 0), squares = weights.reduce((n, w) => n + w * w, 0)
  if (all <= 0) return [0, 0, 0, 0, 0, 0, 0]
  const two = weights.reduce((n, w) => { const rest = all - w; return n + (rest > 1e-9 ? (w / all) * (rest - (squares - w * w) / rest) : 0) }, 0)
  const left = [all, all - squares / all, Math.max(0, two)]
  // further on only the options of a reveal look: the same slope is close enough
  for (let n = 3; n < 7; n++) left.push(n >= weights.length ? 0 : left[n - 1] * (left[n - 2] ? left[n - 1] / left[n - 2] : 0))
  return left
}
/** Modifiers of a side after a recombination, by how many the two items had there together. */
export const RECOMBINED = [[1], [0.53, 0.47], [0.15, 0.81, 0.04], [0, 0.51, 0.43, 0.06], [0, 0.1, 0.6, 0.3], [0, 0, 0.43, 0.57], [0, 0, 0.3, 0.7]]
const choose = (n: number, k: number): number => (k < 0 || k > n ? 0 : k === 0 ? 1 : choose(n - 1, k - 1) * n / k)

export class Model {
  readonly k: number
  readonly sides: Side[]
  readonly draws: Draw[]
  /** the same draws before an influence is added; none when that never happens */
  plain: Draw[] | null = null
  readonly spares: Spare[] = []
  /** the goal has to be taken, so that one can see what else is on the item by then */
  open = false
  like: ((draw: number, status: number[]) => Draw) | null = null
  private likes = new Map<string, Draw>()
  /** prefixes and suffixes of a rare: 3, on jewels 2 */
  readonly most: number
  private F: number
  /** crafted modifiers are kept track of only where they can be more than one */
  private C: number
  private pow: number[]
  private unit: number
  private levels: Levels | null
  /** the wanted ones that must never go: an item without one of them counts as lost */
  private guard: number[] = []
  private seen = new Map<number, State>()
  constructor(sides: Side[], draws: Draw[], levels: Levels | null = null, most = 3, crafts = false) {
    this.sides = sides; this.draws = draws; this.levels = levels; this.most = most
    this.k = sides.length
    this.F = this.k + 3 // none, one of the wanted, another prefix, another suffix
    this.C = crafts ? this.F : 1
    // each wanted one: missing, good, bad, good and fractured, bad and fractured
    this.pow = Array.from({ length: this.k + 1 }, (_, i) => 6 ** i)
    this.unit = 6 * this.F * this.C
  }
  /** The same rules for an item in hand: `guard` are the modifiers it cannot afford to lose, `level` tells the level of those already known. */
  guarded(guard: number[], level: (i: number) => number | undefined): Model {
    const sure = (l: number) => { const a = new Float64Array(101); a[Math.min(100, l)] = 1; return a }, L = this.levels
    const m = new Model(this.sides, this.draws, L && { ...L, good: L.good.map((x, i) => { const l = level(i); return l === undefined ? x : sure(l) }) }, this.most, this.C > 1)
    m.plain = this.plain; m.like = this.like; m.spares.push(...this.spares); m.guard = guard
    return m
  }
  code(s: Shape) {
    let w = 0
    for (let i = 0; i < this.k; i++) w += (s.status[i] + (s.status[i] && s.locked?.[i] ? 2 : 0)) * this.pow[i]
    const [p, q] = s.held ?? [0, 0]
    return ((((q * 4 + s.junk[1]) * 4 + p) * 4 + s.junk[0]) * this.pow[this.k] + w) * this.unit + (((this.C > 1 ? s.made ?? 0 : 0) * this.F + (s.mark ?? 0)) * 2 + (s.zone ?? 0)) * 3 + s.rarity
  }
  state(code: number): State {
    let s = this.seen.get(code)
    if (s) return s
    let x = code
    const next = (n: number) => { const d = x % n; x = (x - d) / n; return d }
    const rarity = next(3) as Rarity, zone = next(2) as 0 | 1, mark = next(this.F), made = next(this.C)
    const status: number[] = [], locked: boolean[] = []
    for (let i = 0; i < this.k; i++) { const d = next(6); status.push(d > 2 ? d - 2 : d); locked.push(d > 2) }
    const a = next(4), p = next(4), b = next(4), junk: [number, number] = [a, b], held: [number, number] = [p, x], count: [number, number] = [a, b]
    status.forEach((d, i) => { if (d) count[this.sides[i]]++ })
    this.seen.set(code, s = { rarity, zone, mark, made, status, junk, count, locked, held, fractured: locked.filter(Boolean).length + p + x })
    return s
  }
  private want(code: number, i: number, to: number, from = 0) { return code + (to - from) * this.pow[i] * this.unit }
  private other(code: number, side: Side, by: number) { return code + by * (side ? 16 : 1) * this.pow[this.k] * this.unit }
  /** Fractures a modifier, named by its place like `mark`. */
  private fracture(code: number, at: number) { return at <= this.k ? code + 2 * this.pow[at - 1] * this.unit : code + (at === this.k + 1 ? 4 : 64) * this.pow[this.k] * this.unit }
  private mark(code: number, m: number) { return code + m * 6 }
  private craft(code: number, m: number) { return this.C > 1 ? code + m * 6 * this.F : code }
  private draw(i: number, s: State) { return this.plain && !s.zone ? this.plain[i] : this.draws[i] }
  private cap = (s: State) => (s.rarity === 2 ? this.most : s.rarity)

  /** Modifiers of a side that are not worth keeping. */
  private spare = (s: State, side: Side) => s.junk[side] - s.held[side] + s.status.reduce((n, x, i) => n + (x === 2 && !s.locked[i] && this.sides[i] === side ? 1 : 0), 0)
  fits(n: Needs, code: number) {
    const s = this.state(code)
    return n.rarity.includes(s.rarity) && (!n.unfractured || !s.fractured) && s.count[0] + s.count[1] >= (n.min ?? 0) && s.count[0] + s.count[1] - (s.mark ? 1 : 0) >= (n.loose ?? 0)
      && (!n.count || s.count[n.count[0]] === n.count[1]) && (n.room === undefined || s.count[n.room] < this.most) && (!n.uncrafted || !s.made)
      && (!n.spare || ([0, 1] as const).every(side => this.spare(s, side) >= n.spare![side]))
      && (n.marked === undefined || n.marked === !!s.mark) && (n.zone === undefined || n.zone === s.zone)
      && (!n.lacks || n.lacks.every(i => !s.status[i])) && (!n.misses || n.misses.some(i => !s.status[i] && s.count[this.sides[i]] < this.cap(s))) && (!n.clean || (!s.junk[0] && !s.junk[1] && s.status.some(Boolean)))
  }

  /** Operations with a single outcome; undefined when the game would refuse, null when chance is involved. */
  private sure(op: Op, code: number): number | null | undefined {
    const s = this.state(code)
    if (op.do === 'rarity') {
      // a fractured item cannot go back to normal
      const to = op.to === 0 && s.count[0] + s.count[1] ? 1 : op.to
      return code + to - s.rarity
    }
    if (op.do === 'clear') {
      const status = s.status.map((x, i) => (x && (s.locked[i] || this.sides[i] === op.keep) ? x : 0))
      const junk = ([0, 1] as const).map(side => (side === op.keep ? s.junk[side] : s.held[side])) as [number, number]
      const stays = (at: number) => (at && (at <= this.k ? status[at - 1] : at - this.k - 1 === op.keep) ? at : 0)
      return this.code({ ...s, status, junk, mark: stays(s.mark), made: stays(s.made) })
    }
    if (op.do === 'give') {
      if (s.count[op.side] >= this.cap(s) || (op.want >= 0 && s.status[op.want])) return undefined
      if (op.crafted && s.made) return undefined
      const at = op.want < 0 ? this.k + 1 + op.side : op.want + 1, next = op.want < 0 ? this.other(code, op.side, 1) : this.want(code, op.want, op.good ? 1 : 2), made = op.crafted ? this.craft(next, at) : next
      return op.fractured ? this.fracture(made, at) : made
    }
    if (op.do === 'craft') {
      const count = [...s.count]
      if (op.meta) count[1]++
      for (const i of op.wants) { if (s.status[i]) return undefined; count[this.sides[i]]++; code = this.want(code, i, 1) }
      return count[0] > this.most || count[1] > this.most ? undefined : code
    }
    if (op.do === 'take') return s.status.every(x => x === 1) ? GOAL : undefined
    if (op.do === 'influence') return s.zone ? undefined : code + 3
    return null
  }

  private similar(draw: number, s: State) {
    const key = `${draw}|${s.status.map(x => (x ? 1 : 0)).join('')}`
    return this.likes.get(key) ?? this.likes.set(key, this.like!(draw, s.status)).get(key)!
  }
  private add(from: Map<number, number>, draw: number, only?: Side, like = false, lock = false): { to: Map<number, number>; stuck: Map<number, number> } {
    const to = new Map<number, number>(), stuck = new Map<number, number>()
    for (const [code, p] of from) {
      const s = this.state(code), cap = this.cap(s), d = like ? this.similar(draw, s) : this.draw(draw, s)
      const open = [s.count[0] < cap && only !== 1, s.count[1] < cap && only !== 0]
      const junk = ([0, 1] as const).map(side => (open[side] ? d.junk[side][d.apart ? 0 : s.junk[side]] : 0))
      let all = junk[0] + junk[1]
      for (let i = 0; i < this.k; i++) if (!s.status[i] && open[this.sides[i]]) all += d.good[i] + d.bad[i]
      if (all <= 0) { stuck.set(code, (stuck.get(code) ?? 0) + p); continue }
      const put = (c: number, w: number, at: number) => { if (w > 0) { if (lock) c = this.fracture(c, at); to.set(c, (to.get(c) ?? 0) + p * w / all) } }
      put(this.other(code, 0, 1), junk[0], this.k + 1); put(this.other(code, 1, 1), junk[1], this.k + 2)
      for (let i = 0; i < this.k; i++) if (!s.status[i] && open[this.sides[i]]) { put(this.want(code, i, 1), d.good[i], i + 1); put(this.want(code, i, 2), d.bad[i], i + 1) }
    }
    return { to, stuck }
  }

  private offers = new Map<string, { good: number[]; bad: number[]; junk: number }>()
  /** What the best of the three options is, on one side. The rarest wanted modifier is taken first, then a harmless one. */
  private offer(op: Extract<Op, { do: 'reveal' }>, side: Side, s: State, marked: boolean) {
    const mine = this.sides.flatMap((x, i) => (x === side ? [i] : [])), key = [op.first, op.rest, marked, side, s.zone, s.junk[side], ...mine.map(i => (s.status[i] ? 1 : 0))].join()
    let r = this.offers.get(key)
    if (!r) {
      const pools = [this.draw(op.first, s), this.draw(op.rest, s), this.draw(op.rest, s)], free = mine.filter(i => !s.status[i])
      const rare = free.filter(i => pools.some(d => d.good[i])).sort((a, b) => pools.reduce((n, d) => n + d.good[a] - d.good[b], 0))
      r = { good: this.sides.map(() => 0), bad: this.sides.map(() => 0), junk: 0 }
      // best: place among the wanted ones; one more for a harmless modifier; then the ones with a tier too low
      const none = rare.length + 1 + this.k, visit = (n: number, taken: number, others: number, best: number, p: number) => {
        if (n === 3) {
          if (best < rare.length) r!.good[rare[best]] += p; else if (best === rare.length) r!.junk += p; else if (best < none) r!.bad[best - rare.length - 1] += p
          return
        }
        const d = pools[n], junk = d.junk[side][Math.min(6, (d.apart && marked ? 0 : s.junk[side]) + others)], list = free.filter(i => !(taken >> i & 1))
        const all = junk + list.reduce((x, i) => x + d.good[i] + d.bad[i], 0)
        if (all <= 0) return visit(n + 1, taken, others, best, p)
        if (junk > 0) visit(n + 1, taken, others + 1, Math.min(best, rare.length), p * junk / all)
        for (const i of list) {
          if (d.good[i]) visit(n + 1, taken | 1 << i, others, Math.min(best, rare.indexOf(i)), p * d.good[i] / all)
          if (d.bad[i]) visit(n + 1, taken | 1 << i, others, Math.min(best, rare.length + 1 + i), p * d.bad[i] / all)
        }
      }
      visit(0, 0, 0, none, 1)
      this.offers.set(key, r)
    }
    if (!op.again) return r
    const hit = r.good.reduce((n, x) => n + x, 0), x = 1 + (1 - hit)
    return { good: r.good.map(g => g * x), bad: r.bad.map(g => g * (1 - hit)), junk: r.junk * (1 - hit) }
  }
  private reveal(from: Map<number, number>, op: Extract<Op, { do: 'reveal' }>, marked = true): Map<number, number> | null {
    const to = new Map<number, number>()
    for (const [code, p] of from) {
      const s = this.state(code)
      if (s.mark) return null
      const open = ([0, 1] as const).filter(side => (op.side ?? side) === side && s.count[side] < this.cap(s)).map(side => ({ side, r: this.offer(op, side, s, marked) }))
        .map(x => ({ ...x, all: x.r.junk + x.r.good.reduce((n, y) => n + y, 0) + x.r.bad.reduce((n, y) => n + y, 0) })).filter(x => x.all > 0)
      if (!open.length) return null
      for (const { side, r, all } of open) {
        const put = (c: number, x: number) => { if (x > 0) to.set(c, (to.get(c) ?? 0) + p * x / all / open.length) }
        const on = (c: number, m: number) => (marked ? this.mark(c, m) : c)
        put(on(this.other(code, side, 1), this.k + 1 + side), r.junk)
        r.good.forEach((x, i) => put(on(this.want(code, i, 1), i + 1), x)); r.bad.forEach((x, i) => put(on(this.want(code, i, 2), i + 1), x))
      }
    }
    return to
  }

  private lowest = new Map<number, number[]>()
  /** Chance that each part of the item has the lowest level: the wanted ones in order, then the other prefixes and suffixes. */
  private lowestOdds(code: number): number[] {
    const s = this.state(code), key = this.code({ ...s, mark: 0, made: 0 })
    let odds = this.lowest.get(key)
    if (odds) return odds
    const parts: { at: number; pmf: Float64Array }[] = [], L = this.levels!
    s.status.forEach((x, i) => { if (x && !s.locked[i]) parts.push({ at: i, pmf: (x === 1 ? L.good : L.bad)[i] }) })
    for (const side of [0, 1] as const) for (let n = s.junk[side] - s.held[side]; n > 0; n--) parts.push({ at: this.k + side, pmf: L.junk[side] })
    odds = new Array(this.k + 2).fill(0)
    const above = parts.map(() => 1)
    for (let l = 0; l <= 100; l++) {
      parts.forEach((p, i) => { above[i] -= p.pmf[l] })
      parts.forEach((p, i) => { if (p.pmf[l]) odds![p.at] += p.pmf[l] * parts.reduce((n, q, j) => (i === j ? n : n * Math.max(0, above[j] + q.pmf[l] / 2)), 1) })
    }
    const all = odds.reduce((n, x) => n + x, 0)
    this.lowest.set(key, odds = odds.map(x => x / all))
    return odds
  }

  private remove(from: Map<number, number>, op: Extract<Op, { do: 'remove' }>): Map<number, number> | null {
    const to = new Map<number, number>()
    for (const [code, p] of from) {
      const s = this.state(code), put = (c: number, x: number) => { if (x > 0) to.set(c, (to.get(c) ?? 0) + p * x) }
      // what goes may be the special modifier
      const lose = (i: number, x: number) => put(this.craft(this.mark(this.want(code, i, 0, s.status[i]), s.mark === i + 1 ? -s.mark : 0), s.made === i + 1 ? -s.made : 0), x)
      const loose = ([0, 1] as const).map(side => s.junk[side] - s.held[side])
      const drop = (side: Side, x: number) => {
        const c = this.other(code, side, -1), at = this.k + 1 + side, m = s.mark === at ? 1 / loose[side] : 0, n = this.C > 1 && s.made === at ? 1 / loose[side] : 0
        put(c, x * (1 - m - n)); put(this.mark(c, -s.mark), x * m); put(this.craft(c, -s.made), x * n)
      }
      if (op.marked) {
        if (!s.mark) return null
        if (s.mark <= this.k) lose(s.mark - 1, 1); else put(this.mark(this.other(code, (s.mark - this.k - 1) as Side, -1), -s.mark), 1)
        continue
      }
      if (op.full && (op.side === undefined ? s.count[0] + s.count[1] < 2 * this.most : s.count[op.side] < this.most)) { put(code, 1); continue }
      const forced = op.room !== undefined && s.count[op.room] >= this.most ? op.room : undefined
      if (forced !== undefined && op.side !== undefined && op.side !== forced) return null
      const only = op.side ?? forced
      if (op.lowest) {
        if (s.count[0] + s.count[1] <= s.fractured) return null
        const odds = this.lowestOdds(code)
        for (let i = 0; i < this.k; i++) if (odds[i]) lose(i, odds[i])
        for (const side of [0, 1] as const) if (odds[this.k + side]) drop(side, odds[this.k + side])
        continue
      }
      const mine = loose.map((n, side) => (only !== undefined && only !== side ? 0 : n))
      const wanted = s.status.map((x, i) => (x && !s.locked[i] && (only === undefined || only === this.sides[i]) ? 1 : 0))
      const real = mine[0] + mine[1] + wanted.filter(Boolean).length, n = real + (op.blank ?? 0)
      if (!real) return null
      if (op.blank) put(code, op.blank / n)
      for (const side of [0, 1] as const) if (mine[side]) drop(side, mine[side] / n)
      wanted.forEach((x, i) => { if (x) lose(i, 1 / n) })
    }
    return to
  }

  /** The marked modifiers go, and as many come on the same side, one after the other. */
  private reforge(code: number, op: Extract<Op, { do: 'reforge' }>): Map<number, number> | null {
    const s = this.state(code), status = [...s.status], junk: [number, number] = [...s.junk]
    let { mark, made } = s
    for (const side of [0, 1] as const) {
      let n = op.marks[side]
      if (this.spare(s, side) < n) return null
      for (let i = 0; i < this.k && n; i++) if (status[i] === 2 && !s.locked[i] && this.sides[i] === side) { status[i] = 0; n--; if (mark === i + 1) mark = 0; if (made === i + 1) made = 0 }
      // among the others the special ones go first: they leave room for another try
      if (n) { junk[side] -= n; if (mark === this.k + 1 + side) { mark = 0; n-- } if (n && made === this.k + 1 + side) made = 0 }
    }
    let now = new Map([[this.code({ ...s, status, junk, mark, made }), 1]])
    for (const side of [0, 1] as const) for (let n = op.marks[side]; n > 0; n--) { const r = this.add(now, op.draw, side, false, true); if (r.stuck.size) return null; now = r.to }
    return now
  }

  /** How many of the wanted modifiers `mine` and of `junk` others stay when `keep` out of them all are drawn. */
  private drawn(mine: number[], junk: [number, number], keep: number): { wants: number[]; junk: [number, number]; p: number }[] {
    const n = mine.length + junk[0] + junk[1], out: { wants: number[]; junk: [number, number]; p: number }[] = []
    for (let set = 0; set < 1 << mine.length; set++) {
      const wants = mine.filter((_, i) => set >> i & 1)
      for (let a = 0; a <= junk[0]; a++) { const b = keep - wants.length - a; if (b >= 0 && b <= junk[1]) out.push({ wants, junk: [a, b], p: choose(junk[0], a) * choose(junk[1], b) / choose(n, keep) }) }
    }
    return out
  }
  private half(code: number): Map<number, number> {
    const s = this.state(code), all = s.status.flatMap((x, i) => (x ? [i] : [])), n = s.count[0] + s.count[1], out = new Map<number, number>()
    const worth = (w: number[], junk: number) => w.reduce((x, i) => x + (s.status[i] === 1 ? 100 : -10), 0) - junk
    for (const h of this.drawn(all, s.junk, n >> 1)) {
      const rest = { wants: all.filter(i => !h.wants.includes(i)), junk: [s.junk[0] - h.junk[0], s.junk[1] - h.junk[1]] as [number, number] }
      const best = worth(h.wants, h.junk[0] + h.junk[1]) >= worth(rest.wants, rest.junk[0] + rest.junk[1]) ? h : rest
      const status = s.status.map((x, i) => (best.wants.includes(i) ? x : 0)), at = s.mark - this.k - 1
      // the special one may be in the half that goes
      const stays = !s.mark ? 0 : at < 0 ? Number(best.wants.includes(s.mark - 1)) : best.junk[at] / s.junk[at]
      for (const [mark, p] of [[s.mark, stays], [0, 1 - stays]]) if (p > 0) { const c = this.code({ ...s, status, junk: best.junk, mark }); out.set(c, (out.get(c) ?? 0) + h.p * p) }
    }
    return out
  }
  private merge(code: number, spare: Spare): Map<number, number> | null {
    const a = this.state(code), out = new Map<number, number>()
    for (const [other, chance] of spare) {
      const b = this.state(other), status = a.status.map((x, i) => x || b.status[i])
      if (a.status.some((x, i) => x && b.status[i])) return null
      const sides = ([0, 1] as const).map(side => {
        const mine = status.flatMap((x, i) => (x && this.sides[i] === side ? [i] : [])), junk = a.junk[side] + b.junk[side]
        return RECOMBINED[mine.length + junk].flatMap((p, keep) => (p ? this.drawn(mine, [junk, 0], keep).map(x => ({ ...x, p: x.p * p })) : []))
      })
      for (const x of sides[0]) for (const y of sides[1]) {
        const kept = [...x.wants, ...y.wants], few = x.wants.length + x.junk[0] < 2 && y.wants.length + y.junk[0] < 2
        const c = this.code({ rarity: a.rarity === 2 || b.rarity === 2 || !few ? 2 : 1, zone: a.zone, status: status.map((v, i) => (kept.includes(i) ? v : 0)), junk: [x.junk[0], y.junk[0]] })
        out.set(c, (out.get(c) ?? 0) + chance * x.p * y.p)
      }
    }
    return out
  }

  /** One name for every finished item, and one for every item that can no longer get there. */
  private end(code: number) {
    if (code < 0 || this.open) return code
    const s = this.state(code)
    if (s.rarity === 2 && s.status.every(x => x === 1)) return GOAL
    if (this.guard.some(i => s.status[i] !== 1)) return LOST
    // a fractured one stays for ever: with a tier too low, or in the place that a wanted one needs
    return s.fractured && (s.locked.some((x, i) => x && s.status[i] === 2) || s.held[0] + this.need[0] > this.most || s.held[1] + this.need[1] > this.most) ? LOST : code
  }
  private get need() { return this.needed ??= [this.sides.filter(x => !x).length, this.sides.filter(x => x).length] }
  private needed?: number[]

  /** The certain operations an action starts with: actions that wipe the item lead to the same place from everywhere. */
  lead(ops: Op[], code: number): { code: number; from: number } | null {
    let i = 0
    // what may be undone has to remember where it started
    if (ops.some(o => o.do === 'undo')) return { code, from: 0 }
    for (; i < ops.length; i++) {
      const next: number | null | undefined = this.sure(ops[i], code)
      if (next === undefined) return null
      if (next === null) break
      code = next
    }
    return { code, from: i }
  }
  /** What can come out of the operations from `from` to `to`, item by item; null when the game refuses. */
  steps(ops: Op[], code: number, from = 0, to = ops.length): Map<number, number> | null {
    let now = new Map([[code, 1]])
    const aside = new Map<number, number>(), put = (m: Map<number, number>, c: number, p: number) => { if (p > 0) m.set(c, (m.get(c) ?? 0) + p) }
    const each = (f: (c: number) => Map<number, number> | null) => {
      const out = new Map<number, number>()
      for (const [c, p] of now) { const r = f(c); if (!r) return null; for (const [t, q] of r) put(out, t, p * q) }
      return out
    }
    for (let at = from; at < to; at++) {
      const op = ops[at]
      let next: Map<number, number> | null
      if (op.do === 'add') {
        const r = this.add(now, op.draw, op.side, op.like)
        next = r.stuck.size ? null : r.to
      } else if (op.do === 'fill') {
        next = new Map()
        const s = this.state(now.keys().next().value!)
        let n = s.count[0] + s.count[1], left = 1
        for (const [total, share] of op.totals) {
          for (; n < total && now.size; n++) { const r = this.add(now, op.draw); for (const [c, p] of r.stuck) put(next, c, p * left); now = r.to }
          for (const [c, p] of now) put(next, c, p * share)
          left -= share
        }
      } else if (op.do === 'remove') next = this.remove(now, op)
      else if (op.do === 'reveal') next = this.reveal(now, op)
      else if (op.do === 'putrefy') {
        let n = 0, left = 1, good = 0
        const all = (m: Map<number, number>) => [...m].reduce((x, [c, p]) => x + (this.state(c).status.every(v => v === 1) ? p : 0), 0)
        for (const [total, share] of op.totals) {
          for (; n < total; n++) now = this.reveal(now, { ...op, do: 'reveal' }, false) ?? now
          good += share * all(now); left -= share
        }
        next = new Map([[GOAL, good], [LOST, 1 - good]].filter(x => x[1] > 0) as [number, number][])
      } else if (op.do === 'half') next = each(c => this.half(c))
      else if (op.do === 'merge') next = each(c => this.merge(c, this.spares[op.with]))
      else if (op.do === 'undo') {
        const old = this.state(code).status
        next = each(c => { const { status } = this.state(c); return new Map([[status.some((x, i) => x === 1 && old[i] !== 1) && old.every((x, i) => x !== 1 || status[i] === 1) ? c : code, 1]]) })
      } else if (op.do === 'become') {
        next = new Map(this.spares[op.item].map(([c, p]) => [c, p * op.odds]))
        put(aside, code, 1 - op.odds)
      } else if (op.do === 'flux') next = null
      else if (op.do === 'reforge') next = each(c => this.reforge(c, op))
      else if (op.do === 'either') next = each(c => { const all = op.of.map(o => this.sure(o, c)).filter(t => typeof t === 'number'), out = new Map<number, number>()
        // two of them may be the same to the goal
        for (const t of all) put(out, t, 1 / all.length)
        return all.length ? out : null
      })
      else if (op.do === 'fracture') next = each(c => {
        // a desecrated modifier can never be the one
        const s = this.state(c), out = new Map<number, number>(), n = s.count[0] + s.count[1] - (s.mark ? 1 : 0)
        s.status.forEach((x, i) => put(out, this.fracture(c, i + 1), x && s.mark !== i + 1 ? 1 / n : 0))
        for (const side of [0, 1] as const) put(out, this.fracture(c, this.k + 1 + side), (s.junk[side] - s.held[side] - (s.mark === this.k + 1 + side ? 1 : 0)) / n)
        return out
      })
      else next = each(c => { const t = this.sure(op, c); return t === undefined || t === null ? null : new Map([[t, 1]]) })
      if (!next) return null
      now = next
    }
    for (const [c, p] of aside) put(now, c, p)
    return now
  }
  /** What can come out, starting from operation `from`, with the finished and the lost items under one name. */
  run(ops: Op[], code: number, from = 0): Map<number, number> | null {
    const now = this.steps(ops, code, from)
    if (!now) return null
    const out = new Map<number, number>()
    for (const [c, p] of now) { const e = this.end(c); out.set(e, (out.get(e) ?? 0) + p) }
    return out
  }
  finish = (code: number) => this.end(code)
}

// ---------------------------------------------------------------- linear systems

/**
 * Restarted GMRES: x with A x = b, for the sparse systems that a strategy gives. A strategy that goes round for a million
 * steps is almost singular, and what a restart forgets is what matters most: so each one also starts from the last few
 * corrections, and works longer when it gets nowhere.
 */
export function gmres(n: number, apply: (x: Float64Array, out: Float64Array) => void, b: Float64Array, x: Float64Array, enough = 1e-10, rounds = 60, m = 40) {
  const r = new Float64Array(n), norm = (v: Float64Array) => { let s = 0; for (let i = 0; i < n; i++) s += v[i] * v[i]; return Math.sqrt(s) }
  let old: Float64Array[] = []
  for (let round = 0, last = Infinity, size = m; round < rounds; round++) {
    apply(x, r)
    for (let i = 0; i < n; i++) r[i] = b[i] - r[i]
    const beta = norm(r)
    if (beta <= enough) break
    // the last digits are out of reach
    if (beta > last * 0.5) { if (size >= 320 || (beta > last * 0.95 && size > m)) break; size *= 2 }
    last = beta
    const V: Float64Array[] = [r.map(v => v / beta)], from: Float64Array[] = [], H: number[][] = [], cs: number[] = [], sn: number[] = [], g = [beta]
    let j = 0
    for (; j < size + old.length; j++) {
      const w = new Float64Array(n), h: number[] = []
      from.push(j < size ? V[j] : old[j - size])
      apply(from[j], w)
      for (let i = 0; i <= j; i++) { let d = 0; const v = V[i]; for (let q = 0; q < n; q++) d += w[q] * v[q]; h.push(d); for (let q = 0; q < n; q++) w[q] -= d * v[q] }
      const rest = norm(w)
      for (let i = 0; i < j; i++) { const t = cs[i] * h[i] + sn[i] * h[i + 1]; h[i + 1] = -sn[i] * h[i] + cs[i] * h[i + 1]; h[i] = t }
      const d = Math.hypot(h[j], rest) || 1e-300
      cs.push(h[j] / d); sn.push(rest / d); h[j] = d; H.push(h)
      g.push(-sn[j] * g[j]); g[j] = cs[j] * g[j]
      if (rest < 1e-14 || Math.abs(g[j + 1]) <= enough / 2) { j++; break }
      V.push(w.map(v => v / rest))
    }
    const y = new Array(j).fill(0), step = new Float64Array(n)
    for (let i = j - 1; i >= 0; i--) { let s = g[i]; for (let q = i + 1; q < j; q++) s -= H[q][i] * y[q]; y[i] = s / H[i][i] }
    for (let i = 0; i < j; i++) { const v = from[i], c = y[i]; for (let q = 0; q < n; q++) step[q] += c * v[q] }
    for (let q = 0; q < n; q++) x[q] += step[q]
    const long = norm(step)
    if (long) old = [step.map(v => v / long), ...old].slice(0, 4)
  }
  return x
}

/**
 * A fixed strategy, seen from its steps. Two states that lead to the same place share one step, and only the steps that
 * close a loop are left to iterate on: everything else follows from them in a single pass. `row`: the step of each state,
 * negative where there is none; `used`: all the steps.
 */
function loops(next: (d: number) => Outcomes, row: Int32Array, used: number[]) {
  const m = used.length, at = new Map(used.map((d, i) => [d, i])), first = new Int32Array(m + 1), seen = new Int32Array(m).fill(-1), place = row.map(d => (d < 0 ? -1 : at.get(d)!))
  let size = 0
  for (const d of used) size += next(d).to.length
  const link = new Int32Array(size), odds = new Float64Array(size)
  for (let i = 0, n = 0; i < m; i++) {
    const { to, p } = next(used[i]), from = n
    for (let j = 0; j < to.length; j++) {
      const e = place[to[j]]
      if (e < 0) continue
      if (seen[e] >= from) odds[seen[e]] += p[j]
      else { seen[e] = n; link[n] = e; odds[n++] = p[j] }
    }
    first[i + 1] = n
  }
  // depth first: the order in which the steps are finished, and the ones met again while still open
  const order = new Int32Array(m), open = new Uint8Array(m), closing: number[] = [], slot = new Int32Array(m).fill(-1), stack = new Int32Array(m), cursor = new Int32Array(m), back = new Uint8Array(size)
  let done = 0
  for (let root = 0; root < m; root++) if (!open[root]) {
    let top = 0
    stack[0] = root; cursor[root] = first[root]; open[root] = 1
    while (top >= 0) {
      const u = stack[top]
      if (cursor[u] === first[u + 1]) { open[u] = 2; order[done++] = u; top--; continue }
      const e = cursor[u]++, v = link[e]
      if (!open[v]) { open[v] = 1; cursor[v] = first[v]; stack[++top] = v } else if (open[v] === 1) { back[e] = 1; if (slot[v] < 0) { slot[v] = closing.length; closing.push(v) } }
    }
  }
  const h = closing.length, y = new Float64Array(m), z = new Float64Array(h)
  return {
    /** What each step costs from there to the end, given what the states it leads to cost by themselves. `out` has a first guess. */
    costs(cost: Float64Array, out: Float64Array, enough: number) {
      const base = Float64Array.from(used, d => { const { to, p } = next(d); let s = 0; for (let j = 0; j < to.length; j++) s += p[j] * cost[to[j]]; return s })
      const pass = (z: Float64Array, constant: boolean) => {
        for (let k = 0; k < m; k++) { const u = order[k]; let s = constant ? base[u] : 0; for (let e = first[u]; e < first[u + 1]; e++) s += odds[e] * (back[e] ? z[slot[link[e]]] : y[link[e]]); y[u] = s }
      }
      if (h) {
        pass(z.fill(0), true)
        const b = Float64Array.from(closing, v => y[v])
        closing.forEach((v, i) => { z[i] = out[used[v]] })
        gmres(h, (x, r) => { pass(x, false); for (let i = 0; i < h; i++) r[i] = x[i] - y[closing[i]] }, b, z, enough)
      }
      pass(z, true)
      for (let i = 0; i < m; i++) out[used[i]] = y[i]
    },
    /** How many times each step is taken, starting from one of them. */
    times(start: number) {
      const r = new Float64Array(h), pass = (z: Float64Array, constant: boolean) => {
        y.fill(0); r.fill(0)
        if (constant) y[at.get(start)!] = 1
        for (let i = 0; i < h; i++) y[closing[i]] += z[i]
        for (let k = m - 1; k >= 0; k--) { const u = order[k], n = y[u]; if (n) for (let e = first[u]; e < first[u + 1]; e++) if (back[e]) r[slot[link[e]]] += odds[e] * n; else y[link[e]] += odds[e] * n }
      }
      if (h) {
        pass(z.fill(0), true)
        const b = r.slice()
        gmres(h, (x, out) => { pass(x, false); for (let i = 0; i < h; i++) out[i] = x[i] - r[i] }, b, z)
      }
      pass(z, true)
      return new Map(used.map((d, i) => [d, y[i]]))
    },
  }
}

// ---------------------------------------------------------------- the cheapest strategy

/**
 * Prices of giving up, tried one after the other. A strategy exists before a real one is found, and nothing costs more: with
 * costs that go from one to billions the sums would lose the small ones.
 */
const LIMITS = [1e5, 1e7, 1e9, 1e11]
/** Where something leads, and how likely it is. */
interface Outcomes { to: Int32Array; p: Float64Array }
/** `pick`: which of its actions each state takes. */
export interface Solution { cost: Float64Array; pick: Int32Array; /** price of giving up */ limit: number; /** the states that may end up there */ lost?: Uint8Array }

/** Numbers one after the other, with room for more: millions of small arrays would take most of the time only to be made. */
class Pile<T extends Int32Array | Float64Array> {
  data: T
  size: number
  constructor(data: T, size = data.length) { this.data = data; this.size = size }
  push(x: number) {
    if (this.size === this.data.length) { const wider = new (this.data.constructor as new (n: number) => T)(Math.max(1024, this.size * 2)); wider.set(this.data); this.data = wider }
    this.data[this.size++] = x
  }
}
const ints = (...x: number[]): Pile<Int32Array> => new Pile<Int32Array>(Int32Array.from(x))
/** A space already explored, in memory that every worker can read. */
export interface Atlas { codes: Int32Array; to: Int32Array; p: Float64Array; cut: Int32Array; of: Int32Array; rule: Int32Array; then: Int32Array; first: Int32Array }
const shared = <T extends Int32Array | Float64Array>(x: T): T => { const out = new (x.constructor as new (b: SharedArrayBuffer) => T)(new SharedArrayBuffer(x.byteLength)); out.set(x); return out }

interface Ask { allowed?: (rule: number) => boolean; start?: number; from?: Solution; enough?: number; keep?: boolean; limit?: number; whom?: number }

/** Whoever runs long work can say here that nobody waits for it any more: it stops within moments, wherever it is. */
export const work = { dropped: () => false }
export class Dropped extends Error {}
const check = () => { if (work.dropped()) throw new Dropped('Richiesta annullata.') }

/** Every state that can be met and what each action does there; strategies with fewer actions reuse it. */
export class Space {
  readonly model: Model
  readonly rules: Rule[]
  /** state 0 is the finished item, state 1 the one to throw away */
  readonly codes: number[] = [GOAL, LOST]
  readonly at = new Map<number, number>([[GOAL, 0], [LOST, 1]])
  /**
   * Outcomes: those of number d go from cut[d] to cut[d + 1] and lead `to` a state with chance `p` or, where `of` is set, to
   * other outcomes, shared by the many actions that end the same way.
   */
  private to = ints(2)
  private p: Pile<Float64Array> = new Pile<Float64Array>(Float64Array.of(1))
  private cut = ints(0, 1)
  private of = ints(0)
  /** Actions: those of state s go from first[s] to first[s + 1], each with its rule and the number of its outcomes. */
  private rule: Pile<Int32Array>
  private then = ints(0)
  private first = ints(0, 0, 1)
  private limit: number
  private fresh: number
  private keep: boolean
  /** `fresh` is the action that starts over from a new base, the only one left for a lost item; with `keep` it is there only for that */
  constructor(model: Model, rules: Rule[], fresh: number, keep = false, limit = 150_000, atlas?: Atlas) {
    this.model = model; this.rules = rules; this.limit = limit; this.fresh = fresh; this.keep = keep
    this.rule = ints(fresh)
    const blank = model.code({ rarity: 0, status: new Array(model.k).fill(0), junk: [0, 0] })
    this.codes.push(blank); this.at.set(blank, 2)
    if (atlas) {
      for (let s = 3; s < atlas.codes.length; s++) { this.at.set(atlas.codes[s], s); this.codes.push(atlas.codes[s]) }
      for (const x of ['to', 'cut', 'of', 'rule', 'then', 'first'] as const) this[x] = new Pile(atlas[x])
      this.p = new Pile(atlas.p)
    }
    // the same operations get the same number, whatever the action they belong to
    const names = new Map<string, number>(), name = (o: unknown) => { const n = JSON.stringify(o); return names.get(n) ?? names.set(n, names.size).get(n)! }
    this.plan = rules.map(r => ({ ops: r.ops, names: r.ops.map((_, i) => name(r.ops.slice(i))), before: r.ops.map((_, i) => name([r.ops.slice(i, -1), 'then'])), split: ['add', 'reveal'].includes(r.ops.at(-1)?.do ?? '') && !r.ops.some(o => o.do === 'become') }))
    this.grow()
  }
  private plan: { ops: Op[]; names: number[]; before: number[]; split: boolean }[]
  /** by the number of the operations, then by the item they start from */
  private memo: Map<number, number>[] = []
  private middle: Map<number, Map<number, number> | null>[] = []
  share(): Atlas {
    const all = <T extends Int32Array | Float64Array>(x: Pile<T>) => shared(x.data.subarray(0, x.size) as T)
    return { codes: shared(Int32Array.from(this.codes)), to: all(this.to), p: all(this.p), cut: all(this.cut), of: all(this.of), rule: all(this.rule), then: all(this.then), first: all(this.first) }
  }
  /**
   * What a strategy with only some of the actions (`rules`, in their new order) can meet from a state, and what is known of its
   * costs: taken from here, where everything has been explored already.
   */
  part(rules: number[], start: number, sol: Solution, keep: boolean): { atlas: Atlas; at: number; sol: Solution } {
    const T = this.to.data, P = this.p.data, C = this.cut.data, O = this.of.data, R = this.rule.data, F = this.first.data, D = this.then.data
    const number = new Int32Array(this.rules.length).fill(-1), place = new Int32Array(this.codes.length).fill(-1), index = new Int32Array(this.of.size).fill(-1), states: number[] = []
    rules.forEach((r, i) => { number[r] = i })
    const meet = (s: number) => { if (place[s] < 0) { place[s] = states.length; states.push(s) } return place[s] }
    const to = ints(), p: Pile<Float64Array> = new Pile<Float64Array>(new Float64Array(0)), cut = ints(0), of = ints(), rule = ints(), then = ints(), first = ints(0), pick: number[] = []
    const local = (d: number): number => {
      if (index[d] < 0) {
        const next: number[] = []
        for (let i = C[d]; i < C[d + 1]; i++) next.push(O[d] ? local(T[i]) : meet(T[i]))
        next.forEach((t, i) => { to.push(t); p.push(P[C[d] + i]) })
        cut.push(to.size); of.push(O[d]); index[d] = of.size - 1
      }
      return index[d]
    }
    // the finished item, the lost one and the white base have the first places everywhere
    for (const s of [0, 1, 2, start]) meet(s)
    for (let i = 0; i < states.length; i++) {
      const s = states[i], row = rule.size
      pick.push(-1)
      for (let j = F[s]; j < F[s + 1]; j++) {
        const r = number[R[j]]
        if (r < 0 || (keep && s !== 1 && R[j] === this.fresh)) continue
        if (j - F[s] === sol.pick[s]) pick[i] = rule.size - row
        rule.push(r); then.push(local(D[j]))
      }
      first.push(rule.size)
    }
    const all = <T extends Int32Array | Float64Array>(x: Pile<T>) => x.data.subarray(0, x.size) as T
    return { atlas: { codes: Int32Array.from(states, s => this.codes[s]), to: all(to), p: all(p), cut: all(cut), of: all(of), rule: all(rule), then: all(then), first: all(first) }, at: place[start], sol: { cost: Float64Array.from(states, s => sol.cost[s]), pick: Int32Array.from(pick), limit: sol.limit } }
  }
  private id(code: number) { let i = this.at.get(code); if (i === undefined) { this.at.set(code, i = this.codes.length); this.codes.push(code) } return i }
  /** The index of a state, exploring everything that can follow it. */
  reach(code: number) { const i = this.id(this.model.finish(code)); this.grow(); return i }
  private save(to: Iterable<number>, p: Iterable<number>, of = 0) { for (const x of to) this.to.push(x); for (const x of p) this.p.push(x); this.cut.push(this.to.size); this.of.push(of); return this.of.size - 1 }
  /** The number of the outcome of the operations of an action from one of them on; -1 when the game refuses. */
  private follow(a: number, code: number, from: number): number {
    const { ops, names, before, split } = this.plan[a], memo = this.memo[names[from]] ??= new Map(), known = memo.get(code)
    if (known !== undefined) return known
    let d = -1
    if (split && from < ops.length - 1) {
      const middle = this.middle[before[from]] ??= new Map()
      let now = middle.get(code)
      if (now === undefined) middle.set(code, now = this.model.steps(ops, code, from, ops.length - 1))
      if (now) {
        const parts = [...now.keys()].map(c => this.follow(a, c, ops.length - 1))
        if (!parts.includes(-1)) d = parts.length === 1 ? parts[0] : this.save(parts, now.values(), 1)
      }
    } else {
      const r = this.model.run(ops, code, from)
      if (r) d = this.save([...r.keys()].map(c => this.id(c)), r.values())
    }
    memo.set(code, d)
    return d
  }
  private ends(d: number) { for (let i = this.cut.data[d]; i < this.cut.data[d + 1]; i++) if (!this.to.data[i]) return true; return false }
  private grow() {
    for (let s = this.first.size - 1; s < this.codes.length; s++) {
      if (s > this.limit) throw new Error('troppi casi')
      if (s % 256 === 0) check()
      const code = this.codes[s], add = (a: number, d: number) => { this.rule.push(a); this.then.push(d) }
      if (!this.keep) add(this.fresh, 0)
      for (let a = 0; a < this.rules.length; a++) {
        const rule = this.rules[a]
        if (a === this.fresh || !this.model.fits(rule.needs, code)) continue
        const lead = this.model.lead(rule.ops, code)
        if (!lead) continue
        const d = lead.from < rule.ops.length ? this.follow(a, lead.code, lead.from) : this.certain(lead.code)
        if (d >= 0 && (!rule.last || this.ends(d))) add(a, d)
      }
      this.first.push(this.rule.size)
    }
  }
  private sure = new Map<number, number>()
  private certain(code: number) { let d = this.sure.get(code); if (d === undefined) this.sure.set(code, d = this.save([this.id(this.model.finish(code))], [1])); return d }
  private whole = new Map<number, Outcomes>()
  /** An outcome with its states written out: always the same object for the same number. */
  private flat(d: number): Outcomes {
    let r = this.whole.get(d)
    if (!r) {
      const cut = this.cut.data, to = this.to.data, p = this.p.data
      if (!this.of.data[d]) r = { to: to.subarray(cut[d], cut[d + 1]), p: p.subarray(cut[d], cut[d + 1]) }
      else {
        const all = new Map<number, number>()
        for (let i = cut[d]; i < cut[d + 1]; i++) for (let j = cut[to[i]]; j < cut[to[i] + 1]; j++) all.set(to[j], (all.get(to[j]) ?? 0) + p[i] * p[j])
        r = { to: Int32Array.from(all.keys()), p: Float64Array.from(all.values()) }
      }
      this.whole.set(d, r)
    }
    return r
  }

  /**
   * Policy iteration: evaluate a strategy exactly, then change every state where another action costs less.
   * - `start`: only the states that can follow it are looked at.
   * - `from`: the solution with more actions allowed. What is still valid of it is a much better beginning than nothing.
   * - `enough`: it stops as soon as the start is known to cost less, or to stay above.
   * - `keep`: a new base only for a lost item.
   * - `limit`: whatever costs more is given up. Left out, it is the first that is enough for the start, or for the state `whom` when all are looked at.
   */
  solve(o: Ask = {}): Solution {
    const who = o.whom ?? o.start ?? 2
    if (o.limit) {
      const sol = this.settle({ ...o, limit: o.limit })
      // it would take a small chance of getting stuck: with a higher price it looks for a way without
      return sol.cost[who] < o.limit / 2 && !this.possible(sol, who) ? this.settle({ ...o, from: sol, limit: o.limit * 1e3 }) : sol
    }
    let from = o.from
    // near the price of giving up, giving up looks as good as getting there
    for (const limit of LIMITS) { from = this.settle({ ...o, from, limit }); if (this.possible(from, who) && from.cost[who] < limit / 2) break }
    return from!
  }
  /** Whether a strategy always gets to the end from a state, for less than the price of giving up. */
  possible(sol: Solution, s: number) {
    if (sol.pick[s] < 0 || sol.cost[s] >= sol.limit) return !s
    if (!sol.lost) {
      const into = new Map<number, number[]>(), lost = sol.lost = new Uint8Array(sol.pick.length), queue: number[] = [], of = new Map<Outcomes, number[]>()
      for (let i = 1; i < lost.length; i++) { const a = this.action(sol, i); if (!a) { lost[i] = 1; queue.push(i) } else { const l = of.get(a.next); if (l) l.push(i); else of.set(a.next, [i]) } }
      for (const [next, who] of of) for (const t of next.to) { const l = into.get(t); if (l) l.push(...who); else into.set(t, [...who]) }
      for (let q = 0; q < queue.length; q++) for (const i of into.get(queue[q]) ?? []) if (!lost[i]) { lost[i] = 1; queue.push(i) }
    }
    return !sol.lost[s]
  }
  private settle({ allowed = () => true, start, from, enough = 0, keep = this.keep, limit }: Ask & { limit: number }): Solution {
    const on = this.rules.map((_, a) => allowed(a)), place = new Int32Array(this.codes.length).fill(-1), states: number[] = []
    const meet = (s: number) => { if (place[s] < 0) { place[s] = states.length; states.push(s) } }
    meet(0)
    if (start === undefined) for (let s = 1; s < this.codes.length; s++) meet(s); else meet(start)
    // the same problem with only the states and outcomes that count, numbered from zero and laid out one after the other
    const T = this.to.data, P = this.p.data, C = this.cut.data, of = this.of.data, R = this.rule.data, F = this.first.data, D = this.then.data, all = this.of.size
    const index = new Int32Array(all).fill(-1), origin = new Int32Array(all), made = new Uint8Array(all)
    const to = new Int32Array(this.to.size), p = new Float64Array(this.to.size), cut = new Int32Array(all + 1)
    let count = 0
    const local = (d: number) => {
      if (index[d] < 0) {
        const end = C[d + 1]
        if (of[d]) for (let i = C[d]; i < end; i++) local(T[i])
        const k = count++; let at = cut[k]
        for (let i = C[d]; i < end; i++, at++) { const t = T[i]; if (of[d]) to[at] = index[t]; else { meet(t); to[at] = place[t] } p[at] = P[i] }
        if (of[d]) made[k] = 1
        cut[k + 1] = at; index[d] = k; origin[k] = d
      }
      return index[d]
    }
    const written = new Map<number, Outcomes>(), flat = (d: number) => {
      let r = written.get(d)
      if (!r) { const w = this.flat(origin[d]); written.set(d, r = { to: w.to.map(t => place[t]), p: w.p }) }
      return r
    }
    const at = new Int32Array(this.rule.size), price = new Float64Array(this.rule.size), then = new Int32Array(this.rule.size), list: number[] = [0]
    let total = 0
    for (let i = 0; i < states.length; i++) {
      const s = states[i]
      for (let j = F[s]; j < F[s + 1]; j++) if (on[R[j]] && !(keep && s !== 1 && R[j] === this.fresh)) { at[total] = j - F[s]; price[total] = this.rules[R[j]].cost; then[total++] = local(D[j]) }
      list.push(total)
    }
    const n = states.length, V = new Float64Array(n).fill(limit), pick = new Int32Array(n).fill(-1), dots = new Float64Array(count)
    V[0] = 0
    // the shared outcomes come before the ones made of them
    const average = () => { for (let d = 0, i = 0; d < dots.length; d++) { const x = made[d] ? dots : V, end = cut[d + 1]; let s = 0; for (; i < end; i++) s += p[i] * x[to[i]]; dots[d] = s } }
    const improve = (sweep: boolean, least: number) => {
      average()
      let changed = 0
      for (let s = 1; s < n; s++) {
        let best = V[s], b = -1
        // from a state given up even a small chance counts: it is where every other one starts
        for (let i = list[s]; i < list[s + 1]; i++) { const q = price[i] + dots[then[i]]; if (q < best - (best >= limit ? least * 1e-3 : least) * Math.max(1, best)) { best = q; b = i } }
        if (b < 0) { if (best >= limit && pick[s] >= 0) { pick[s] = -1; changed++ } } else { if (b !== pick[s] || sweep) { pick[s] = b; changed++ } if (sweep) V[s] = best }
      }
      return changed
    }
    // the old strategy where it still holds, elsewhere what looks best with the old costs; whatever no longer gets to the end is given up, to be improved
    const resume = (old: Solution) => {
      states.forEach((s, i) => { V[i] = Math.min(limit, old.cost[s]) })
      average()
      const into: number[][] = states.map(() => []), who: number[][] = Array.from({ length: count }, () => [])
      for (let s = 1; s < n; s++) {
        const was = old.pick[states[s]] ?? -1
        let b = -1
        if (was >= 0) for (let i = list[s]; i < list[s + 1]; i++) if (at[i] === was) { b = i; break }
        if (b < 0) for (let i = list[s], best = Infinity; i < list[s + 1]; i++) { const q = price[i] + dots[then[i]]; if (q < best) { best = q; b = i } }
        pick[s] = b
        if (b >= 0) who[then[b]].push(s)
      }
      who.forEach((list, d) => { if (list.length) { const { to, p } = flat(d); to.forEach((x, i) => { if (p[i] > 0) into[x].push(d) }) } })
      const ends = new Uint8Array(n), done = new Uint8Array(count), queue = [0]
      ends[0] = 1
      for (let q = 0; q < queue.length; q++) for (const d of into[queue[q]]) if (!done[d]) { done[d] = 1; for (const s of who[d]) if (!ends[s]) { ends[s] = 1; queue.push(s) } }
      for (let s = 1; s < n; s++) if (!ends[s]) pick[s] = -1
    }
    if (from) resume(from)
    else {
      // a few rounds of plain value iteration find a strategy that works, then it is refined: roughly at first, exactly at the end
      for (let i = 0; i < 25; i++) if (!improve(true, 1e-7)) break
    }
    // rough at first: only clear gains, on costs known well enough to tell them; exact as soon as the start hardly moves
    for (let round = 0, exact = false, before = Infinity; round < 80; round++) {
      check()
      let real = 0
      for (const v of V) real += v * v
      const b = new Float64Array(n), row = new Int32Array(n).fill(-1), used = new Set<number>()
      for (let s = 1; s < n; s++) if (pick[s] < 0) b[s] = limit; else { b[s] = price[pick[s]]; used.add(row[s] = then[pick[s]]) }
      loops(flat, row, [...used]).costs(b, dots, (exact ? 1e-12 : 1e-8) * Math.sqrt(real / n) + 1e-12)
      for (let s = 1; s < n; s++) V[s] = row[s] < 0 ? b[s] : Math.min(limit, b[s] + dots[row[s]])
      const now = start === undefined ? 0 : V[place[start]], drop = before - now
      before = now
      if (enough && now < enough * (1 - 1e-3)) break
      if (exact) {
        // still above what was asked, and at this pace it stays there
        if (enough && now > enough && drop < 0.05 * (now - enough)) break
        if (!improve(false, 1e-7)) break
      } else if ((start !== undefined && now < limit && drop < 1e-3 * now) || !improve(false, 1e-4)) {
        if (enough && now > enough * 1.5 && (now >= limit || drop >= 1e-3 * now)) break
        exact = true
        improve(false, 1e-7)
      }
    }
    const cost = new Float64Array(this.codes.length).fill(limit), chosen = new Int32Array(this.codes.length).fill(-1)
    states.forEach((s, i) => { cost[s] = V[i]; if (pick[i] >= 0) chosen[s] = at[pick[i]] })
    return { cost, pick: chosen, limit }
  }

  action(sol: Solution, s: number) { if (sol.pick[s] < 0) return null; const i = this.first.data[s] + sol.pick[s]; return { rule: this.rule.data[i], next: this.flat(this.then.data[i]) } }

  /** How many times each state is met on average before the end. */
  visits(sol: Solution, start: number): Map<number, number> { return new Map([...this.met(sol, start)].filter(([s]) => s)) }
  /**
   * The best way for an item that must not be lost: `loss` is what losing it costs, or giving it up halfway. No new bases: the
   * states where nothing is worth doing have no action.
   */
  careful(start: number, loss: number, allowed: (rule: number) => boolean, from?: Solution): Solution { return this.settle({ start, limit: loss, keep: true, allowed: a => a !== this.fresh && allowed(a), from }) }
  /** The chance of getting to the end, and how many times each state is met before, whatever way it ends. */
  outcome(sol: Solution, start: number) { const met = this.met(sol, start); return { done: Math.min(1, met.get(0) ?? 0), met } }
  /** The chance of getting to the end without ever going through a state that `lost` tells of. */
  safely(sol: Solution, start: number, lost: (code: number) => boolean) { return Math.min(1, this.met(sol, start, lost).get(0) ?? 0) }
  /** As `visits`, the end included; nothing goes on from where `stop` says so. */
  private met(sol: Solution, start: number, stop?: (code: number) => boolean): Map<number, number> {
    const local = new Map<number, number>([[start, 0]]), states = [start], steps: Outcomes[] = [], number = new Map<Outcomes, number>(), row: number[] = []
    for (let i = 0; i < states.length; i++) {
      const next = states[i] && !stop?.(this.codes[states[i]]) ? this.action(sol, states[i])?.next : undefined
      if (!next) { row.push(-1); continue }
      let d = number.get(next)
      if (d === undefined) { number.set(next, d = steps.length); steps.push(next); for (const t of next.to) if (!local.has(t)) { local.set(t, states.length); states.push(t) } }
      row.push(d)
    }
    const out = new Float64Array(states.length)
    out[0] = 1
    if (row[0] >= 0) {
      const here = steps.map(({ to, p }) => ({ to: to.map(t => local.get(t)!), p }))
      for (const [d, n] of loops(d => here[d], Int32Array.from(row), steps.map((_, d) => d)).times(row[0])) here[d].to.forEach((t, i) => { out[t] += n * here[d].p[i] })
    }
    return new Map(states.map((s, i): [number, number] => [s, out[i]]))
  }

  /** What it costs when luck is bad: nine crafts out of ten stay below. */
  unlucky(sol: Solution, start: number, steps: number, rnd = random(), budget = 1_500_000) {
    const mean = sol.cost[start]
    if (!start) return 0
    // a long road is a long series of independent attempts: its length has no memory
    if (steps * 300 > budget) return mean * Math.log(10)
    let left = budget * 20
    const runs = Math.min(4000, Math.floor(budget / Math.max(1, steps))), costs = new Float64Array(runs), sums = new Map<Outcomes, Float64Array>()
    for (let r = 0; r < runs; r++) {
      let s = start, cost = 0
      while (s) {
        // never seen, but a page that waits for ever is worse than a rough figure
        if (!left--) return mean * Math.log(10)
        const a = this.action(sol, s)!, { to, p } = a.next
        cost += this.rules[a.rule].cost
        if (to.length === 1) { s = to[0]; continue }
        let sum = sums.get(a.next)
        if (!sum) { sum = new Float64Array(p.length); let t = 0; for (let i = 0; i < p.length; i++) sum[i] = t += p[i]; sums.set(a.next, sum) }
        const x = rnd() * sum[sum.length - 1]; let lo = 0, hi = sum.length - 1
        while (lo < hi) { const mid = (lo + hi) >> 1; if (sum[mid] > x) hi = mid; else lo = mid + 1 }
        s = to[lo]
      }
      costs[r] = cost
    }
    return costs.sort()[Math.floor(runs * 0.9)]
  }
}

/** Small seeded generator: the same question always gets the same answer. */
export function random(seed = 0x9e3779b9) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}
