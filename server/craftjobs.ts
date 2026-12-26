import os from 'node:os'
import { Worker } from 'node:worker_threads'
import type { CraftMethods, CraftPlan, CraftPlay, CraftPool, Game } from '../shared/types.ts'
import { pricesByName } from './builds.ts'
import { craftPool, target, type PriceTable } from './craft.ts'
import type { Known } from './craftplan.ts'
import type { Done, Job } from './craftworker.ts'
import { BadRequest, asGame } from './errors.ts'

/** Strategies take seconds of pure arithmetic: they are worked out on other cores, several at a time, and the hub stays free. */
const IDLE = 10 * 60_000
type Task = Omit<Job, 'id'> & { resolve: (x: any) => void; reject: (e: Error) => void; signal?: AbortSignal }

/** The maps of the last goals, in memory that every worker reads: the other strategies start from them, and the bench tells one action from another. */
class Shelf {
  known: Known[] = []
  private forget?: NodeJS.Timeout
  put(k: Known) {
    this.known = [k, ...this.known.filter(x => x.key !== k.key)].slice(0, 2)
    clearTimeout(this.forget); this.forget = setTimeout(() => { this.known = [] }, IDLE).unref()
  }
}
interface Hand { worker: Worker; dropped: Int32Array; timer?: NodeJS.Timeout }
export class Crew {
  private free: Hand[] = []
  private queue: Task[] = []
  private busy = 0
  private last = 0
  private size: number
  private atlas: Shelf
  constructor(size: number, atlas = new Shelf()) { this.size = size; this.atlas = atlas }
  do<T>(job: Omit<Job, 'id'>, signal?: AbortSignal) {
    return new Promise<T>((resolve, reject) => { this.queue.push({ ...job, resolve, reject, signal }); this.next() })
  }
  private next() {
    this.queue = this.queue.filter(t => { if (t.signal?.aborted) t.reject(new BadRequest('Richiesta annullata.')); return !t.signal?.aborted })
    if (!this.queue.length || (this.busy >= this.size)) return
    const { resolve, reject, signal, ...job } = this.queue.shift()!, id = ++this.last, w = this.free.pop() ?? this.start()
    clearTimeout(w.timer)
    this.busy++
    const drop = () => Atomics.store(w.dropped, 0, id)
    const end = (again: boolean) => {
      // one by one: a worker keeps listeners of its own
      w.worker.off('message', answer); w.worker.off('error', broken); signal?.removeEventListener('abort', drop)
      this.busy--
      if (again) {
        // one that waits must not keep the hub open, nor its memory taken for ever
        w.worker.unref()
        w.timer = setTimeout(() => { this.free = this.free.filter(x => x !== w); void w.worker.terminate() }, IDLE).unref()
        this.free.push(w)
      }
      this.next()
    }
    signal?.addEventListener('abort', drop)
    w.worker.ref()
    const answer = (d: Done) => {
      if ('value' in d && d.known) this.atlas.put(d.known)
      end(true); if ('value' in d) resolve(d.value); else reject(d.user ? new BadRequest(d.error) : new Error(d.error))
    }
    const broken = (e: unknown) => { end(false); reject(e as Error) }
    w.worker.on('message', answer); w.worker.on('error', broken)
    w.worker.postMessage({ ...job, id, known: this.atlas.known } satisfies Job)
    this.next()
  }
  private start(): Hand {
    const shared = new SharedArrayBuffer(4)
    return { worker: new Worker(new URL('./craftworker.ts', import.meta.url), { workerData: shared }), dropped: new Int32Array(shared) }
  }
}
const atlas = new Shelf(), planners = new Crew(Math.max(1, Math.min(4, os.availableParallelism() - 1)), atlas), bench = new Crew(1, atlas)

export const priceTable = (g: Game): PriceTable => Object.fromEntries([...pricesByName(g)].flatMap(([name, r]) => (r.price === null ? [] : [[name, r.price]])))
export const poolFor = (b: any): Promise<CraftPool> => craftPool(b, priceTable(asGame(b.game)))
async function hand<T>(crew: Crew, kind: Job['kind'], b: any, signal?: AbortSignal) {
  // what has to be downloaded or read from the engine gets here first, once for all
  const t = await target(b)
  return crew.do<T>({ kind, b, table: priceTable(t.g) }, signal)
}
export const planFor = (b: any, signal?: AbortSignal) => hand<CraftPlan>(planners, 'plan', b, signal)
export const methodsFor = (b: any, signal?: AbortSignal) => hand<CraftMethods>(planners, 'methods', b, signal)
export const playFor = (b: any) => hand<CraftPlay>(bench, 'play', b)
