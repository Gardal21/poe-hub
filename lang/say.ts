import type { Dictionary } from './texts.ts'

/**
 * The English of what the server and the calculation engine write. They write in Italian only, and what they send is
 * translated on its way out: so what is saved (results, diary) has one language, and changing it takes no new calculation.
 * A text with something in it, "Livello {0}", is recognised around it; what is inside is translated in its turn.
 */
const plain = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** Written the Italian way: "12,5%", "1.234". */
const number = (s: string) => (/^[+-]?(\d{1,3}(\.\d{3})+|\d+)(,\d+)?%?$/.test(s) && /[.,]/.test(s) ? s.replace(/[.,]/g, c => (c === ',' ? '.' : ',')) : null)
const LISTS: [string, string][] = [[' + ', ' + '], [' / ', ' / '], ['; ', '; '], [', ', ', '], [': ', ': '], [' e ', ' and '], [' o ', ' or ']]
/** Texts of the game, and what people write themselves: a note of the diary has the same name as one of ours. */
const THEIRS = new Set(['raw', 'xml', 'code', 'link', 'file']), OWN = new Set([...THEIRS, 'note', 'notes', 'name'])

export function speaker(to: Dictionary) {
  const patterns = Object.entries(to).filter(([k]) => /\{\d+\}/.test(k)).map(([k, en]) => {
    const pieces = k.split(/\{\d+\}/), order = [...k.matchAll(/\{(\d+)\}/g)].map(m => Number(m[1]))
    return { find: new RegExp(`^${pieces.map(plain).join('([\\s\\S]*?)')}$`), order, en, key: pieces.toSorted((a, b) => b.length - a.length)[0], letters: k.replace(/\{\d+\}/g, '').length }
    // the most detailed first: "Livello {0} di {1}" before "Livello {0}"
  }).sort((a, b) => b.letters - a.letters)
  const some = new RegExp(patterns.map(p => plain(p.key)).join('|')), known = new Map<string, string>()
  /** `inside`: part of a longer text. There a single lowercase word is a word; alone, it is the name of something in the code. */
  const work = (s: string, inside: boolean): string => {
    if (Object.hasOwn(to, s) && (inside || /[ .]|^[^a-zà-ú]/.test(s))) return to[s]
    if (some.test(s)) for (const p of patterns) {
      const m = s.includes(p.key) ? s.match(p.find) : null
      if (m) return p.en.replace(/\{(\d+)\}/g, (_, n) => say(m[p.order.indexOf(Number(n)) + 1], true))
    }
    // our sentences one after the other: every piece has to be one of them
    if (!inside) {
      for (const by of [': ', '. ', ', ']) if (s.includes(by)) { const list = s.split(by), out = list.map(x => say(x, true)); if (out.every((x, i) => x !== list[i])) return out.join(by) }
      return s.includes(' e ') ? s.split(' e ').map(x => say(x, true)).join(' and ') : s
    }
    const n = number(s), counted = s.match(/^(\d+) (\D.*)$/)
    if (n !== null) return n
    if (counted) return `${counted[1]} ${say(counted[2], true)}`
    for (const [it, en] of LISTS) if (s.includes(it)) {
      const list = s.split(it), out = list.map(x => say(x, true))
      if (it !== en || out.some((x, i) => x !== list[i])) return out.join(en)
    }
    return s
  }
  function say(s: string, inside = false): string {
    const text = s.trim()
    if (!/\p{L}{2}/u.test(text) && !inside || text.length > 4000) return s
    const key = `${inside ? 1 : 0}${text}`
    let en = known.get(key)
    if (en === undefined) {
      if (known.size > 50_000) known.clear()
      known.set(key, en = work(text, inside))
    }
    return en === text ? s : s.replace(text, () => en)
  }
  /** Everything in an answer; `own`: it has texts written by the player, to be left as they are. */
  function all(v: unknown, own = false, field = ''): unknown {
    if (typeof v === 'string') return (own ? OWN : THEIRS).has(field) ? v : say(v)
    if (Array.isArray(v)) return v.map(x => all(x, own, field))
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, all(x, own, k)]))
    return v
  }
  return { say: (s: string) => say(s), all }
}
