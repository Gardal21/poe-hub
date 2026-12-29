import { ref } from 'vue'
import type { Session } from '../shared/types.ts'

/** Requests somebody is looking at the screen for: the bar at the top of the page follows this. */
export const waiting = ref(0)
export interface ApiOptions { signal?: AbortSignal; /** asked ahead of need */ quiet?: boolean }
export async function api<T>(path: string, body?: unknown, o: ApiOptions = {}): Promise<T> {
  if (!o.quiet) waiting.value++
  try {
    const res = await fetch('/api' + path, { signal: o.signal, ...(body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })
      .catch(e => { throw o.signal?.aborted ? e : new Error('Il server dell\'hub non risponde. Chiudi l\'hub e riaprilo.') })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error)
    return data
  } finally { if (!o.quiet) waiting.value-- }
}

const nf = (min: number, max: number) => new Intl.NumberFormat('it-IT', { minimumFractionDigits: min, maximumFractionDigits: max, useGrouping: 'always' as never })
const whole = nf(0, 0), one = nf(1, 1), two = nf(2, 2), small = new Intl.NumberFormat('it-IT', { maximumSignificantDigits: 2 })
const compact = new Intl.NumberFormat('it-IT', { notation: 'compact', maximumFractionDigits: 1 })

export function num(n: number) {
  const a = Math.abs(n)
  if (Number.isInteger(n)) return whole.format(n)
  return a >= 100 ? whole.format(n) : a >= 10 ? one.format(n) : a >= 1 || a === 0 ? two.format(n) : small.format(n)
}
export const short = (n: number) => (n === 0 ? '0' : Math.abs(n) < 1000 ? num(n) : compact.format(n))
/** Mod rolls, as the game prints them. */
export const roll = (n: number) => nf(0, 2).format(n)
export function pct(n: number | null) {
  if (n === null) return '–'
  const r = Math.round(n * 100)
  // from next to nothing to something: the exact figure says nothing and does not fit
  if (r > 999) return '>999%'
  return `${r > 0 ? '+' : r < 0 ? '−' : ''}${whole.format(Math.abs(r))}%`
}
/** A change already in percent, with one decimal while it is small. */
export function change(n: number) {
  const a = Math.abs(n)
  if (a < 0.05) return '0%'
  return `${n > 0 ? '+' : '−'}${a < 10 ? one.format(a) : a < 10_000 ? whole.format(a) : compact.format(a)}%`
}
export const tone = (n: number | null) => (n === null || Math.abs(n) < 0.005 ? '' : n > 0 ? 'up' : 'down')
export const when = (t: number | string) => new Date(typeof t === 'number' ? t * 1000 : t).toLocaleString('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export interface FarmStats { sessions: number; hours: number; maps: number; profit: number; perHour: number; perMap: number | null; past: boolean }

/** Results in divines. Uses this league's sessions; older ones only when there is nothing newer. */
export function farmStats(all: Session[], league: string): FarmStats | null {
  const cur = all.filter(s => s.league === league), use = cur.length ? cur : all
  if (!use.length) return null
  const hours = use.reduce((t, s) => t + s.minutes, 0) / 60, maps = use.reduce((t, s) => t + s.maps, 0)
  const profit = use.reduce((t, s) => t + (s.loot - s.cost) / s.divPrice, 0)
  return { sessions: use.length, hours, maps, profit, perHour: profit / hours, perMap: maps ? profit / maps : null, past: !cur.length }
}

/** Round axis ticks covering [min, max]. */
export function ticks(min: number, max: number, count = 5) {
  // nothing moves: the line in the middle, not along the bottom of a scale up to twice as much
  if (max <= min) { const room = Math.abs(min) / 10; max = min + (room || 1); min -= room }
  const raw = (max - min) / count, mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw)!
  const out: number[] = []
  for (let v = Math.floor(min / step) * step; v < max + step * 0.999; v += step) out.push(Number(v.toPrecision(12)))
  return out
}
