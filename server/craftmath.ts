/**
 * The arithmetic of crafting, for both games.
 *
 * An item is reduced to what matters for the goal: rarity, which wanted modifiers are there (good), which are blocked by
 * a tier too low (bad), how many other modifiers fill each side, and which one is fractured. Every way of crafting is a
 * short list of operations; applied to a state it gives the chance of each state that can follow. The cheapest strategy
 * is then the solution of a Markov decision process: for every state, the action with the lowest expected cost to the end.
 */
export type Side = 0 | 1
export type Rarity = 0 | 1 | 2
export type Op =
  | { do: 'rarity'; to: Rarity }
  /** takes every modifier away, except fractured ones and those of a protected side */
  | { do: 'clear'; keep?: Side }
  /** `room`: the side the next modifier needs; when it is full the removed one comes from there */
  | { do: 'remove'; side?: Side; lowest?: boolean; room?: Side }
  | { do: 'add'; draw: number; side?: Side }
  /** adds until the item has as many modifiers as one of the totals, each with its chance */
  | { do: 'fill'; draw: number; totals: [number, number][] }
  /** a modifier known in advance; `want` is the wanted one it touches, -1 when none */
  | { do: 'give'; want: number; good: boolean; side: Side; mod: string }
  | { do: 'fracture' }
  | { do: 'craft'; wants: number[]; texts: string[]; meta?: string }

export interface Needs { rarity: Rarity[]; min?: number; unfractured?: boolean; /** exactly this many modifiers on a side */ count?: [Side, number]; /** a side with a free slot */ room?: Side }
/** `last`: only worth it when it finishes the item, like the bench */
export interface Rule { ops: Op[]; needs: Needs; cost: number; last?: boolean }
/** Weights of one random modifier: wanted ones by tier, the others by how many of them the side already has. */
export interface Draw { good: number[]; bad: number[]; junk: [number[], number[]] }
/** Chance of each required level, for the orbs that take the lowest one away. */
export interface Levels { good: Float64Array[]; bad: Float64Array[]; junk: [Float64Array, Float64Array] }

export const GOAL = -1, LOST = -2
export interface State { rarity: Rarity; fractured: number; status: number[]; junk: [number, number]; count: [number, number] }

/** Average weight left on a side after 0, 1, 2 other modifiers took their groups away. */
export function junkLeft(weights: number[]): number[] {
  const all = weights.reduce((n, w) => n + w, 0), squares = weights.reduce((n, w) => n + w * w, 0)
  if (all <= 0) return [0, 0, 0, 0]
  const two = weights.reduce((n, w) => { const rest = all - w; return n + (rest > 1e-9 ? (w / all) * (rest - (squares - w * w) / rest) : 0) }, 0)
  return [all, all - squares / all, Math.max(0, two), 0]
}

export class Model {
  readonly k: number
  readonly sides: Side[]
  readonly draws: Draw[]
  private F: number
  private pow: number[]
  private levels: Levels | null
  private seen = new Map<number, State>()
  constructor(sides: Side[], draws: Draw[], levels: Levels | null = null) {
    this.sides = sides; this.draws = draws; this.levels = levels
    this.k = sides.length
    this.F = this.k + 3 // none, one of the wanted, another prefix, another suffix
    this.pow = Array.from({ length: this.k + 1 }, (_, i) => 3 ** i)
  }
  code(s: Pick<State, 'rarity' | 'fractured' | 'status' | 'junk'>) {
    let w = 0
    for (let i = 0; i < this.k; i++) w += s.status[i] * this.pow[i]
    return (((s.junk[1] * 4 + s.junk[0]) * this.pow[this.k] + w) * this.F + s.fractured) * 3 + s.rarity
  }
  state(code: number): State {
    let s = this.seen.get(code)
    if (s) return s
    let x = code
    const rarity = (x % 3) as Rarity; x = (x - rarity) / 3
    const fractured = x % this.F; x = (x - fractured) / this.F
    let w = x % this.pow[this.k]; x = (x - w) / this.pow[this.k]
    const status: number[] = [], junk: [number, number] = [x % 4, Math.floor(x / 4)], count: [number, number] = [junk[0], junk[1]]
    for (let i = 0; i < this.k; i++) { const d = w % 3; status.push(d); w = (w - d) / 3; if (d) count[this.sides[i]]++ }
    this.seen.set(code, s = { rarity, fractured, status, junk, count })
    return s
  }
  private want(code: number, i: number, to: number, from = 0) { return code + (to - from) * this.pow[i] * this.F * 3 }
  private other(code: number, side: Side, by: number) { return code + by * (side ? 4 : 1) * this.pow[this.k] * this.F * 3 }
  private fracture(code: number, f: number) { return code + f * 3 }

  fits(n: Needs, code: number) {
    const s = this.state(code)
    return n.rarity.includes(s.rarity) && (!n.unfractured || !s.fractured) && s.count[0] + s.count[1] >= (n.min ?? 0)
      && (!n.count || s.count[n.count[0]] === n.count[1]) && (n.room === undefined || s.count[n.room] < 3)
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
      const status = s.status.map((x, i) => (x && (s.fractured === i + 1 || this.sides[i] === op.keep) ? x : 0))
      const junk = ([0, 1] as const).map(side => (side === op.keep ? s.junk[side] : s.fractured === this.k + 1 + side ? 1 : 0)) as [number, number]
      return this.code({ rarity: s.rarity, fractured: s.fractured, status, junk })
    }
    if (op.do === 'give') {
      if (s.count[op.side] >= (s.rarity === 2 ? 3 : 1) || (op.want >= 0 && s.status[op.want])) return undefined
      return op.want < 0 ? this.other(code, op.side, 1) : this.want(code, op.want, op.good ? 1 : 2)
    }
    if (op.do === 'craft') {
      const count = [...s.count]
      if (op.meta) count[1]++
      for (const i of op.wants) { if (s.status[i]) return undefined; count[this.sides[i]]++; code = this.want(code, i, 1) }
      return count[0] > 3 || count[1] > 3 ? undefined : code
    }
    return null
  }

  private add(from: Map<number, number>, draw: Draw, only?: Side): { to: Map<number, number>; stuck: Map<number, number> } {
    const to = new Map<number, number>(), stuck = new Map<number, number>()
    for (const [code, p] of from) {
      const s = this.state(code), cap = s.rarity === 2 ? 3 : s.rarity
      const open = [s.count[0] < cap && only !== 1, s.count[1] < cap && only !== 0]
      const junk = [open[0] ? draw.junk[0][s.junk[0]] : 0, open[1] ? draw.junk[1][s.junk[1]] : 0]
      let all = junk[0] + junk[1]
      for (let i = 0; i < this.k; i++) if (!s.status[i] && open[this.sides[i]]) all += draw.good[i] + draw.bad[i]
      if (all <= 0) { stuck.set(code, (stuck.get(code) ?? 0) + p); continue }
      const put = (c: number, w: number) => { if (w > 0) to.set(c, (to.get(c) ?? 0) + p * w / all) }
      put(this.other(code, 0, 1), junk[0]); put(this.other(code, 1, 1), junk[1])
      for (let i = 0; i < this.k; i++) if (!s.status[i] && open[this.sides[i]]) { put(this.want(code, i, 1), draw.good[i]); put(this.want(code, i, 2), draw.bad[i]) }
    }
    return { to, stuck }
  }

  private lowest = new Map<number, number[]>()
  /** Chance that each part of the item has the lowest level: the wanted ones in order, then the other prefixes and suffixes. */
  private lowestOdds(code: number): number[] {
    let odds = this.lowest.get(code)
    if (odds) return odds
    const s = this.state(code), parts: { at: number; pmf: Float64Array }[] = [], L = this.levels!
    s.status.forEach((x, i) => { if (x && s.fractured !== i + 1) parts.push({ at: i, pmf: (x === 1 ? L.good : L.bad)[i] }) })
    for (const side of [0, 1] as const) for (let n = s.junk[side] - (s.fractured === this.k + 1 + side ? 1 : 0); n > 0; n--) parts.push({ at: this.k + side, pmf: L.junk[side] })
    odds = new Array(this.k + 2).fill(0)
    const above = parts.map(() => 1)
    for (let l = 0; l <= 100; l++) {
      parts.forEach((p, i) => { above[i] -= p.pmf[l] })
      parts.forEach((p, i) => { if (p.pmf[l]) odds![p.at] += p.pmf[l] * parts.reduce((n, q, j) => (i === j ? n : n * Math.max(0, above[j] + q.pmf[l] / 2)), 1) })
    }
    const all = odds.reduce((n, x) => n + x, 0)
    this.lowest.set(code, odds = odds.map(x => x / all))
    return odds
  }

  private remove(from: Map<number, number>, op: Extract<Op, { do: 'remove' }>): Map<number, number> | null {
    const to = new Map<number, number>()
    for (const [code, p] of from) {
      const s = this.state(code), forced = op.room !== undefined && s.count[op.room] >= 3 ? op.room : undefined
      if (forced !== undefined && op.side !== undefined && op.side !== forced) return null
      const only = op.side ?? forced, put = (c: number, x: number) => { if (x > 0) to.set(c, (to.get(c) ?? 0) + p * x) }
      if (op.lowest) {
        if (s.count[0] + s.count[1] <= (s.fractured ? 1 : 0)) return null
        const odds = this.lowestOdds(code)
        for (let i = 0; i < this.k; i++) if (odds[i]) put(this.want(code, i, 0, s.status[i]), odds[i])
        put(this.other(code, 0, -1), odds[this.k]); put(this.other(code, 1, -1), odds[this.k + 1])
        continue
      }
      const loose = [0, 1].map(side => (only !== undefined && only !== side ? 0 : s.junk[side] - (s.fractured === this.k + 1 + side ? 1 : 0)))
      const wanted = s.status.map((x, i) => (x && s.fractured !== i + 1 && (only === undefined || only === this.sides[i]) ? 1 : 0))
      const n = loose[0] + loose[1] + wanted.filter(Boolean).length
      if (!n) return null
      if (loose[0]) put(this.other(code, 0, -1), loose[0] / n)
      if (loose[1]) put(this.other(code, 1, -1), loose[1] / n)
      wanted.forEach((x, i) => { if (x) put(this.want(code, i, 0, s.status[i]), 1 / n) })
    }
    return to
  }

  /** One name for every finished item, and one for every item that can no longer get there. */
  private end(code: number) {
    const s = this.state(code)
    if (s.rarity === 2 && s.status.every(x => x === 1)) return GOAL
    return s.fractured && s.fractured <= this.k && s.status[s.fractured - 1] === 2 ? LOST : code
  }

  /** The certain operations an action starts with: actions that wipe the item lead to the same place from everywhere. */
  lead(ops: Op[], code: number): { code: number; from: number } | null {
    let i = 0
    for (; i < ops.length; i++) {
      const next: number | null | undefined = this.sure(ops[i], code)
      if (next === undefined) return null
      if (next === null) break
      code = next
    }
    return { code, from: i }
  }
  /** What can come out, starting from operation `from`; null when the game refuses. */
  run(ops: Op[], code: number, from = 0): Map<number, number> | null {
    let now = new Map([[code, 1]])
    for (const op of ops.slice(from)) {
      if (op.do === 'add') {
        const r = this.add(now, this.draws[op.draw], op.side)
        if (r.stuck.size) return null
        now = r.to
      } else if (op.do === 'fill') {
        const out = new Map<number, number>(), put = (m: Map<number, number>, x: number) => { for (const [c, p] of m) out.set(c, (out.get(c) ?? 0) + p * x) }
        const s = this.state(now.keys().next().value!)
        let n = s.count[0] + s.count[1], left = 1
        for (const [total, share] of op.totals) {
          for (; n < total && now.size; n++) { const r = this.add(now, this.draws[op.draw]); put(r.stuck, left); now = r.to }
          put(now, share); left -= share
        }
        now = out
      } else if (op.do === 'remove') {
        const r = this.remove(now, op)
        if (!r) return null
        now = r
      } else if (op.do === 'fracture') {
        const out = new Map<number, number>()
        for (const [c, p] of now) {
          const s = this.state(c), n = s.count[0] + s.count[1], put = (f: number, x: number) => { if (x) out.set(this.fracture(c, f), p * x / n) }
          s.status.forEach((x, i) => put(i + 1, x ? 1 : 0)); put(this.k + 1, s.junk[0]); put(this.k + 2, s.junk[1])
        }
        now = out
      } else {
        const out = new Map<number, number>()
        for (const [c, p] of now) { const next = this.sure(op, c); if (next === undefined || next === null) return null; out.set(next, (out.get(next) ?? 0) + p) }
        now = out
      }
    }
    const out = new Map<number, number>()
    for (const [c, p] of now) { const e = this.end(c); out.set(e, (out.get(e) ?? 0) + p) }
    return out
  }
  finish = (code: number) => this.end(code)
}

// ---------------------------------------------------------------- linear systems

/** Restarted GMRES: x with A x = b, for the sparse and well separated systems that a strategy gives. */
export function gmres(n: number, apply: (x: Float64Array, out: Float64Array) => void, b: Float64Array, x: Float64Array, enough = 1e-10, rounds = 40, m = 40) {
  const r = new Float64Array(n), norm = (v: Float64Array) => { let s = 0; for (let i = 0; i < n; i++) s += v[i] * v[i]; return Math.sqrt(s) }
  for (let round = 0, last = Infinity; round < rounds; round++) {
    apply(x, r)
    for (let i = 0; i < n; i++) r[i] = b[i] - r[i]
    const beta = norm(r)
    if (beta <= enough || beta > last * 0.9) break
    last = beta
    const V: Float64Array[] = [r.map(v => v / beta)], H: number[][] = [], cs: number[] = [], sn: number[] = [], g = [beta]
    let j = 0
    for (; j < m; j++) {
      const w = new Float64Array(n), h: number[] = []
      apply(V[j], w)
      for (let i = 0; i <= j; i++) { let d = 0; const v = V[i]; for (let q = 0; q < n; q++) d += w[q] * v[q]; h.push(d); for (let q = 0; q < n; q++) w[q] -= d * v[q] }
      const rest = norm(w)
      for (let i = 0; i < j; i++) { const t = cs[i] * h[i] + sn[i] * h[i + 1]; h[i + 1] = -sn[i] * h[i] + cs[i] * h[i + 1]; h[i] = t }
      const d = Math.hypot(h[j], rest) || 1e-300
      cs.push(h[j] / d); sn.push(rest / d); h[j] = d; H.push(h)
      g.push(-sn[j] * g[j]); g[j] = cs[j] * g[j]
      if (rest < 1e-14 || Math.abs(g[j + 1]) <= enough / 2) { j++; break }
      V.push(w.map(v => v / rest))
    }
    const y = new Array(j).fill(0)
    for (let i = j - 1; i >= 0; i--) { let s = g[i]; for (let q = i + 1; q < j; q++) s -= H[q][i] * y[q]; y[i] = s / H[i][i] }
    for (let i = 0; i < j; i++) { const v = V[i], c = y[i]; for (let q = 0; q < n; q++) x[q] += c * v[q] }
  }
  return x
}

// ---------------------------------------------------------------- the cheapest strategy

/** Price of giving up: only there so that a strategy exists before a real one is found. */
const HOPELESS = 1e10
interface Outcomes { to: Int32Array; p: Float64Array }
export interface Solution { cost: Float64Array; pick: Int32Array }

/** Every state that can be met and what each action does there; strategies with fewer actions reuse it. */
export class Space {
  readonly model: Model
  readonly rules: Rule[]
  /** state 0 is the finished item, state 1 the one to throw away */
  readonly codes: number[] = [GOAL, LOST]
  readonly at = new Map<number, number>([[GOAL, 0], [LOST, 1]])
  readonly outcomes: Outcomes[] = []
  /** per state: action, outcomes, action, outcomes… */
  readonly moves: number[][] = [[]]
  private memo = new Map<string, number>()
  private limit: number
  /** `fresh` is the action that starts over from a new base, the only one left for a lost item */
  constructor(model: Model, rules: Rule[], fresh: number, limit = 60_000) {
    this.model = model; this.rules = rules; this.limit = limit
    const blank = model.code({ rarity: 0, fractured: 0, status: new Array(model.k).fill(0), junk: [0, 0] })
    this.codes.push(blank); this.at.set(blank, 2)
    this.outcomes.push({ to: Int32Array.of(2), p: Float64Array.of(1) })
    this.moves.push([fresh, 0])
    this.fresh = fresh
    this.grow()
  }
  private fresh: number
  private id(code: number) { let i = this.at.get(code); if (i === undefined) { this.at.set(code, i = this.codes.length); this.codes.push(code) } return i }
  /** The index of a state, exploring everything that can follow it. */
  reach(code: number) { const i = this.id(this.model.finish(code)); this.grow(); return i }
  private grow() {
    for (let s = this.moves.length; s < this.codes.length; s++) {
      if (s > this.limit) throw new Error('troppi casi')
      const code = this.codes[s], moves: number[] = [this.fresh, 0]
      this.rules.forEach((rule, a) => {
        if (a === this.fresh || !this.model.fits(rule.needs, code)) return
        const lead = this.model.lead(rule.ops, code)
        if (!lead) return
        const key = lead.from ? `${a}|${lead.code}` : ''
        let d = key ? this.memo.get(key) : undefined
        if (d === undefined) {
          let r = this.model.run(rule.ops, lead.code, lead.from)
          if (rule.last && !r?.has(GOAL)) r = null
          d = -1
          if (r) { d = this.outcomes.length; this.outcomes.push({ to: Int32Array.from(r.keys(), c => this.id(c)), p: Float64Array.from(r.values()) }) }
          if (key) this.memo.set(key, d)
        }
        if (d >= 0) moves.push(a, d)
      })
      this.moves.push(moves)
    }
  }

  /**
   * Policy iteration: evaluate a strategy exactly, then change every state where another action costs less.
   * With `start`, only the states that can follow it are looked at. `from` is the solution with more actions allowed: what
   * is still valid of it is a much better beginning than nothing. `enough` stops as soon as the start is known to cost less.
   */
  solve(allowed: (rule: number) => boolean = () => true, start?: number, from?: Solution, enough = 0): Solution {
    const on = this.rules.map((_, a) => allowed(a)), place = new Int32Array(this.codes.length).fill(-1), states: number[] = []
    const meet = (s: number) => { if (place[s] < 0) { place[s] = states.length; states.push(s) } }
    meet(0)
    if (start === undefined) for (let s = 1; s < this.codes.length; s++) meet(s); else meet(start)
    // the same problem with only the states and outcomes that count, numbered from zero
    const index = new Int32Array(this.outcomes.length).fill(-1), next: Outcomes[] = [], moves: { at: number[]; cost: number[]; next: number[] }[] = []
    for (let i = 0; i < states.length; i++) {
      const m = this.moves[states[i]], mine = { at: [] as number[], cost: [] as number[], next: [] as number[] }
      for (let j = 0; j < m.length; j += 2) if (on[m[j]]) {
        const d = m[j + 1]
        if (index[d] < 0) { index[d] = next.length; const { to, p } = this.outcomes[d]; to.forEach(meet); next.push({ to: to.map(t => place[t]), p }) }
        mine.at.push(j); mine.cost.push(this.rules[m[j]].cost); mine.next.push(index[d])
      }
      moves.push(mine)
    }
    const n = states.length, V = new Float64Array(n).fill(HOPELESS), pick = new Int32Array(n).fill(-1), dots = new Float64Array(next.length), every = next.map((_, d) => d)
    V[0] = 0
    const average = (list: number[], x: Float64Array) => { for (const d of list) { const { to, p } = next[d]; let s = 0; for (let i = 0; i < to.length; i++) s += p[i] * x[to[i]]; dots[d] = s } }
    const improve = (sweep: boolean, least: number) => {
      average(every, V)
      let changed = 0
      for (let s = 1; s < n; s++) {
        const { cost, next: d } = moves[s]; let best = V[s], b = -1
        for (let i = 0; i < d.length; i++) { const q = cost[i] + dots[d[i]]; if (q < best - least * Math.max(1, Math.abs(best))) { best = q; b = i } }
        if (b >= 0) { if (b !== pick[s] || sweep) { pick[s] = b; changed++ } if (sweep) V[s] = best }
      }
      return changed
    }
    // the old strategy where it still holds, elsewhere what looks best with the old costs; valid only if it always gets to the end
    const resume = (old: Solution) => {
      states.forEach((s, i) => { V[i] = old.cost[s] })
      average(every, V)
      const into: number[][] = states.map(() => []), who: number[][] = next.map(() => [])
      for (let s = 1; s < n; s++) {
        const { at, cost, next: d } = moves[s], kept = at.indexOf(old.pick[states[s]])
        let b = kept
        if (kept < 0) for (let i = 0, best = Infinity; i < d.length; i++) { const q = cost[i] + dots[d[i]]; if (q < best) { best = q; b = i } }
        pick[s] = b
        if (b >= 0) who[d[b]].push(s)
      }
      who.forEach((list, d) => { if (list.length) next[d].to.forEach((x, i) => { if (next[d].p[i] > 0) into[x].push(d) }) })
      const ends = new Uint8Array(n), done = new Uint8Array(next.length), queue = [0]
      ends[0] = 1
      for (let q = 0; q < queue.length; q++) for (const d of into[queue[q]]) if (!done[d]) { done[d] = 1; for (const s of who[d]) if (!ends[s]) { ends[s] = 1; queue.push(s) } }
      return queue.length === n
    }
    if (!from || !resume(from)) {
      V.fill(HOPELESS); V[0] = 0; pick.fill(-1)
      // a few rounds of plain value iteration find a strategy that works, then it is refined: roughly at first, exactly at the end
      for (let i = 0; i < 25; i++) if (!improve(true, 1e-7)) break
    }
    for (let round = 0, close = 1e-4; round < 80; round++) {
      let real = 0
      for (const v of V) if (v < HOPELESS / 100) real += v * v
      const b = new Float64Array(n), row = new Int32Array(n).fill(-1), used = new Set<number>()
      for (let s = 1; s < n; s++) if (pick[s] < 0) b[s] = HOPELESS; else { b[s] = moves[s].cost[pick[s]]; used.add(row[s] = moves[s].next[pick[s]]) }
      const list = [...used]
      gmres(n, (x, out) => { average(list, x); for (let s = 0; s < n; s++) out[s] = row[s] < 0 ? x[s] : x[s] - dots[row[s]] }, b, V, close * Math.sqrt(real / n) + 1e-9)
      if (start !== undefined && V[place[start]] < enough * (1 - 1e-3)) break
      if (improve(false, Math.max(1e-7, close))) continue
      if (close <= 1e-8) break
      close = 1e-8
    }
    const cost = new Float64Array(this.codes.length).fill(HOPELESS), chosen = new Int32Array(this.codes.length).fill(-1)
    states.forEach((s, i) => { cost[s] = V[i]; if (pick[i] >= 0) chosen[s] = moves[i].at[pick[i]] })
    return { cost, pick: chosen }
  }
  static possible = (cost: number) => cost < HOPELESS / 100

  action(sol: Solution, s: number) { return sol.pick[s] < 0 ? null : { rule: this.moves[s][sol.pick[s]], next: this.outcomes[this.moves[s][sol.pick[s] + 1]] } }

  /** How many times each state is met on average before the end. */
  visits(sol: Solution, start: number): Map<number, number> {
    const local = new Map<number, number>([[start, 0]]), states = [start]
    for (let i = 0; i < states.length; i++) { const a = states[i] ? this.action(sol, states[i]) : null; if (a) for (const t of a.next.to) if (t && !local.has(t)) { local.set(t, states.length); states.push(t) } }
    const n = states.length, b = new Float64Array(n), x = new Float64Array(n)
    b[0] = 1
    const next = states.map(s => (s ? this.action(sol, s)?.next : undefined)), shared = [...new Set(next)].filter(d => d !== undefined), flow = new Map<Outcomes, number>()
    gmres(n, (v, out) => {
      out.set(v); for (const d of shared) flow.set(d, 0)
      next.forEach((d, i) => { if (d) flow.set(d, flow.get(d)! + v[i]) })
      for (const d of shared) { const f = flow.get(d)!; if (f) for (let i = 0; i < d.to.length; i++) { const j = local.get(d.to[i]); if (j !== undefined) out[j] -= f * d.p[i] } }
    }, b, x)
    return new Map(states.map((s, i) => [s, x[i]]))
  }

  /** What it costs when luck is bad: nine crafts out of ten stay below. */
  unlucky(sol: Solution, start: number, steps: number, rnd = random(), budget = 1_500_000) {
    const mean = sol.cost[start]
    if (!start) return 0
    // a long road is a long series of independent attempts: its length has no memory
    if (steps * 300 > budget) return mean * Math.log(10)
    const runs = Math.min(4000, Math.floor(budget / Math.max(1, steps))), costs = new Float64Array(runs), sums = new Map<Outcomes, Float64Array>()
    for (let r = 0; r < runs; r++) {
      let s = start, cost = 0
      while (s) {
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
