import type { Entry, Game, Session, Strategy } from '../shared/types.ts'
import { currentLeague } from './config.ts'
import { db } from './db.ts'
import { BadRequest, asGame } from './errors.ts'

const text = (v: unknown, name: string, required = false) => {
  const s = typeof v === 'string' ? v.trim() : ''
  if (required && !s) throw new BadRequest(`${name}: campo obbligatorio`)
  return s
}
const num = (v: unknown, name: string, min = 0) => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min) throw new BadRequest(`${name}: numero non valido`)
  return v
}

export function totals(entries: Entry[]) {
  const sum = (k: Entry['kind']) => entries.filter(e => e.kind === k).reduce((t, e) => t + e.qty * e.unit, 0)
  return { cost: sum('cost'), loot: sum('loot') }
}

export function listStrategies(g: Game): Strategy[] {
  const sessions = db.prepare('SELECT x.* FROM sessions x JOIN strategies s ON s.id = x.strategy_id WHERE s.game = ? ORDER BY played_at DESC, x.id DESC').all(g) as Record<string, any>[]
  return (db.prepare('SELECT * FROM strategies WHERE game = ? ORDER BY id DESC').all(g) as Record<string, any>[]).map(s => ({
    id: s.id, name: s.name, notes: s.notes, link: s.link, checkedLeague: s.checked_league, archived: !!s.archived, atlas: s.atlas_id,
    sessions: sessions.filter(x => x.strategy_id === s.id).map((x): Session => {
      const entries: Entry[] = JSON.parse(x.entries)
      return { id: x.id, strategyId: s.id, league: x.league, playedAt: x.played_at, minutes: x.minutes, maps: x.maps, entries, divPrice: x.div_price, note: x.note, ...totals(entries) }
    }),
  }))
}

export function saveStrategy(b: any) {
  const name = text(b.name, 'Nome', true), notes = text(b.notes, 'Note'), link = text(b.link, 'Link')
  if (link && !/^https?:\/\//i.test(link)) throw new BadRequest('Link: deve iniziare con http:// o https://')
  const atlas = b.atlas == null ? null : num(b.atlas, 'Albero')
  const known = (g: Game) => { if (atlas !== null && !db.prepare('SELECT 1 FROM atlases WHERE id = ? AND game = ?').get(atlas, g)) throw new BadRequest('albero dell\'atlas non trovato') }
  if (b.id) {
    const cur = db.prepare('SELECT * FROM strategies WHERE id = ?').get(num(b.id, 'id')) as Record<string, any> | undefined
    if (!cur) throw new BadRequest('strategia non trovata')
    known(cur.game)
    const checked = b.confirm ? currentLeague(cur.game).id : cur.checked_league
    db.prepare('UPDATE strategies SET name = ?, notes = ?, link = ?, checked_league = ?, archived = ?, atlas_id = ? WHERE id = ?').run(name, notes, link, checked, b.archived ? 1 : 0, atlas, cur.id)
    return { id: cur.id }
  }
  const g = asGame(b.game)
  known(g)
  return { id: Number(db.prepare('INSERT INTO strategies (game, name, notes, link, checked_league, atlas_id) VALUES (?, ?, ?, ?, ?, ?)').run(g, name, notes, link, currentLeague(g).id, atlas).lastInsertRowid) }
}

/** Prices are frozen into the session, so old results do not move with the market. */
export function saveSession(b: any, divPrice: number | null) {
  const s = db.prepare('SELECT game FROM strategies WHERE id = ?').get(num(b.strategyId, 'Strategia')) as { game: Game } | undefined
  if (!s) throw new BadRequest('strategia non trovata')
  if (!divPrice) throw new BadRequest('prezzo del divine non ancora disponibile: attendi la prima sincronizzazione')
  if (!Array.isArray(b.entries)) throw new BadRequest('righe mancanti')
  const entries: Entry[] = b.entries.map((e: any) => ({
    kind: e.kind === 'cost' ? 'cost' : 'loot', item: typeof e.item === 'string' ? e.item : null,
    name: text(e.name, 'Item', true), qty: num(e.qty, 'Quantità'), unit: num(e.unit, 'Prezzo'),
  }))
  const r = db.prepare('INSERT INTO sessions (strategy_id, league, played_at, minutes, maps, entries, div_price, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    b.strategyId, currentLeague(s.game).id, new Date().toISOString(), num(b.minutes, 'Minuti', 0.1), Math.round(num(b.maps ?? 0, 'Mappe')), JSON.stringify(entries), divPrice, text(b.note, 'Nota'))
  return { id: Number(r.lastInsertRowid) }
}

export function remove(table: 'strategies' | 'sessions' | 'atlases', id: number) {
  db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(num(id, 'id'))
  return { ok: true }
}
