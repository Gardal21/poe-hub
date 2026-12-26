import { parentPort, workerData } from 'node:worker_threads'
import type { PriceTable } from './craft.ts'
import { Dropped, work } from './craftmath.ts'
import { craftPlan, craftPlay, methodsFor, type Known } from './craftplan.ts'
import { BadRequest } from './errors.ts'

export interface Job { id: number; kind: 'plan' | 'play' | 'methods'; b: unknown; table: PriceTable; known?: Known[] }
export type Done = { id: number; value: unknown; known?: Known } | { id: number; error: string; user: boolean }

/** The last job that nobody waits for any more, written by the other side while this one is busy. */
const dropped = new Int32Array(workerData as SharedArrayBuffer)
parentPort?.on('message', async ({ id, kind, b, table, known }: Job) => {
  let done: Done, found: Known | undefined
  work.dropped = () => Atomics.load(dropped, 0) === id
  try { done = { id, value: await (kind === 'plan' ? craftPlan(b, table, known, k => { found = k }) : kind === 'methods' ? methodsFor(b, table) : craftPlay(b, table, Math.random, known)), known: found } } catch (e) {
    const expected = e instanceof BadRequest || e instanceof Dropped
    if (!expected) console.error(e)
    done = { id, error: (e as Error).message, user: expected }
  }
  parentPort!.postMessage(done)
})
