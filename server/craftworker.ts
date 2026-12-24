import { parentPort, workerData } from 'node:worker_threads'
import type { PriceTable } from './craft.ts'
import { craftPlan, craftPlay, type Known } from './craftplan.ts'
import { BadRequest } from './errors.ts'

export interface Job { id: number; kind: 'plan' | 'play'; b: unknown; table: PriceTable; known?: Known[] }
export type Done = { id: number; value: unknown; known?: Known } | { id: number; error: string; user: boolean }

/** The last job that nobody waits for any more, written by the other side while this one is busy. */
const dropped = new Int32Array(workerData as SharedArrayBuffer)
parentPort?.on('message', async ({ id, kind, b, table, known }: Job) => {
  let done: Done, found: Known | undefined
  try { done = { id, value: await (kind === 'plan' ? craftPlan(b, table, () => Atomics.load(dropped, 0) === id, known, k => { found = k }) : craftPlay(b, table)), known: found } } catch (e) {
    if (!(e instanceof BadRequest)) console.error(e)
    done = { id, error: (e as Error).message, user: e instanceof BadRequest }
  }
  parentPort!.postMessage(done)
})
