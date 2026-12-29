import { speaker } from '../lang/say.ts'
import en from '../lang/en.json' with { type: 'json' }
import { db } from './db.ts'
import { BadRequest } from './errors.ts'
import type { Lang } from '../shared/types.ts'

const english = speaker({ ...en.server, ...en.engine })
let now: Lang = (db.prepare('SELECT value FROM settings WHERE key = ?').get('lang') as { value: string } | undefined)?.value === 'en' ? 'en' : 'it'

export const lang = () => now
export function setLang(v: unknown) {
  if (v !== 'it' && v !== 'en') throw new BadRequest('lingua sconosciuta')
  now = v
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('lang', v)
  return { lang: now }
}
/** What leaves the server, in the language chosen. */
export const spoken = (body: unknown, own = false) => (now === 'en' ? english.all(body, own) : body)
export const say = (text: string) => (now === 'en' ? english.say(text) : text)
