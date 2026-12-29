/** What the page with the players of a build says, copied by hand from the browser: the uniques and how many wear them. */
export interface Shares { n: number | null; list: { name: string; share: number }[] }

const PERCENT = /^\(?([\d.,]+)\s*%\)?$/
const share = (s: string) => Number(s.replace(',', '.')) / 100
/** Whatever is on its own between tabs and line breaks. */
const pieces = (text: string) => text.split(/[\n\r\t]+/).map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean)
/** A name with its percentage on the same line, in either order. */
const both = (s: string) => {
  const a = s.match(/^(.*?[^\d\s.,(])\s*\(?([\d.,]+)\s*%\)?$/), b = s.match(/^\(?([\d.,]+)\s*%\)?\s*(\D.*)$/)
  return a ? { name: a[1].trim(), share: share(a[2]) } : b ? { name: b[2].trim(), share: share(b[1]) } : null
}

/** A page of figures, not a list of codes. */
export const isCrowd = (text: string) => (text.match(/\d\s*%/g)?.length ?? 0) >= 3 && /\s/.test(text.trim())
/** Everything in the text that could be the name of an item. */
export const names = (text: string) => [...new Set(pieces(text).flatMap(s => { const x = both(s); return x ? [x.name] : PERCENT.test(s) ? [] : [s] }))].filter(s => s.length < 60 && /[a-z]/i.test(s))

/**
 * How the page is laid out is not written anywhere, so the text decides: the percentage is next to the name, or on the line
 * before or after it, and it is on the same side for all of them.
 */
export function readCrowd(text: string, known: ReadonlySet<string>): Shares {
  const all = pieces(text), found = { same: new Map<string, number>(), after: new Map<string, number>(), before: new Map<string, number>() }
  const put = (m: Map<string, number>, name: string, s: number) => { if (s > 0 && s <= 1 && !m.has(name)) m.set(name, s) }
  // a bare count can stand between the two
  const near = (i: number, step: 1 | -1) => { for (let k = i + step; k !== i + 3 * step; k += step) { const m = all[k]?.match(PERCENT); if (m) return share(m[1]); if (!/^[\d.,()\s]+$/.test(all[k] ?? '')) return 0 } return 0 }
  all.forEach((s, i) => {
    const x = both(s)
    if (x && known.has(x.name)) return put(found.same, x.name, x.share)
    if (!known.has(s)) return
    put(found.after, s, near(i, 1))
    put(found.before, s, near(i, -1))
  })
  const best = new Map([...(found.before.size > found.after.size ? found.before : found.after), ...found.same])
  // the whole league can be counted on the same page: the filtered players are the fewer
  const counts = [...text.matchAll(/(\d[\d.,]*)\s*(?:characters?|builds?|results?|players?|personaggi|risultati|giocatori)\b/gi)].map(m => Number(m[1].replace(/[.,]/g, ''))).filter(n => n >= 5)
  return { n: counts.length ? Math.min(...counts) : null, list: [...best].map(([name, s]) => ({ name, share: s })).sort((a, b) => b.share - a.share) }
}
