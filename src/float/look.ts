import { ref, shallowRef, watch, type Ref } from 'vue'
import type { Game, Market, MarketRow } from '../../shared/types.ts'
import type { BuildStore } from '../build/store.ts'
import { NOTHING, readItems, weigh, type Ranked } from '../found.ts'
import { api } from '../lib.ts'

/** An item just seen: what it does for the build, or what it is worth when it is traded by the piece. */
export type Seen = Ranked & { row?: MarketRow }
const KEEP = 8
/** What the exchange trades is known by name: the name is the line under the rarity. */
export const rowOf = (text: string, m: Market | null) => { const name = /^Rarity: .+\r?\n(.+)/m.exec(text)?.[1].trim(); return name ? m?.rows.find(r => r.name === name) : undefined }

/** The items copied in the game or on the trade site, the last one first; a whole page of the trade site comes in order, from the best. */
export function createLook(game: Game, b: BuildStore, market: Ref<Market | null>, ready: () => Promise<unknown>) {
  const list = shallowRef<Seen[]>([]), at = ref(0), many = ref(0), busy = ref(false), error = ref('')
  let turn = 0, last = ''
  const measure = async (items: Seen[]): Promise<Seen[]> => {
    const id = b.entry.value?.id, rows = new Map(items.map(i => [i.raw, i.row]))
    if (!id || !b.state().engine) return items
    return (await weigh(params => api('/build/run', { id, cmd: 'compare', params }), items, b.goal.value)).map(x => ({ ...x, row: rows.get(x.raw) }))
  }
  /** `again`: asked on purpose, even for what is already here */
  async function take(text: string, again = false) {
    if (!text.trim() || (!again && text === last)) return
    last = text
    const mine = ++turn
    busy.value = true; error.value = ''
    try {
      await ready()
      const row = rowOf(text, market.value), found = await readItems(game, text).catch(e => { if (row) return []; throw e })
      if (mine !== turn) return
      if (!found.length && !row) throw new Error(NOTHING)
      const blank = { reach: null, lacks: [] }
      // something traded by the piece is not worn: its price is all there is to say
      const seen = row && !found.some(f => /^(MAGIC|RARE|UNIQUE)$/i.test(f.rarity)) ? [{ ...blank, raw: text, name: row.name, base: '', rarity: 'NORMAL', unknown: [], row }] : await measure(found.map(f => ({ ...f, ...blank, row })))
      if (mine !== turn) return
      list.value = seen.length > 1 ? seen.slice(0, KEEP) : [seen[0], ...(many.value ? [] : list.value.filter(x => x.raw !== seen[0].raw))].slice(0, KEEP)
      many.value = seen.length > 1 ? seen.length : 0; at.value = 0
    } catch (e) { if (mine === turn) error.value = (e as Error).message } finally { if (mine === turn) busy.value = false }
  }
  // the build has changed: what was said of these items is old
  watch(b.revision, async (now, was) => {
    if (!list.value.length || !was || now === was) return
    const mine = ++turn, fresh = await measure(list.value).catch(() => null)
    if (fresh && mine === turn) list.value = many.value ? fresh : list.value.map(o => fresh.find(f => f.raw === o.raw) ?? o)
  })
  const clear = () => { list.value = []; many.value = 0; at.value = 0; error.value = '' }
  return { list, at, many, busy, error, take, clear }
}
export type Look = ReturnType<typeof createLook>
