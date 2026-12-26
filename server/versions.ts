import type { Version, Versions } from '../shared/types.ts'
import { BadRequest } from './errors.ts'

// A build of Path of Building can hold several trees, sets of gear, of gems and of options, one for each moment of the character:
// attributes in its text say which are in use. Choosing others changes those attributes and nothing else.
const PARTS = {
  tree: { list: 'Tree', using: 'activeSpec', one: 'Spec', holds: null }, items: { list: 'Items', using: 'activeItemSet', one: 'ItemSet', holds: /<Slot\s[^>]*itemId="[1-9]/ },
  gems: { list: 'Skills', using: 'activeSkillSet', one: 'SkillSet', holds: /<Gem\s/ }, options: { list: 'Config', using: 'activeConfigSet', one: 'ConfigSet', holds: null },
} as const
export type Part = keyof typeof PARTS
export const KINDS = Object.keys(PARTS) as Part[]
export type Choice = Record<Part, number>

const tags = (xml: string, name: string): RegExpExecArray[] => [...xml.matchAll(new RegExp(`<${name}((?:\\s+[\\w:-]+="[^"]*")*)\\s*/?>`, 'g'))]
const attr = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1]
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'' }
/** Titles may have colours, and between braces the marks that tie a tree to its gear and gems. */
const text = (s = '') => s.replace(/&(\w+);/g, (all, n) => ENTITIES[n] ?? all).replace(/\^x[\da-f]{6}|\^\d/gi, '').trim()
const plain = (title: string) => title.replace(/\{[\w,]+\}/g, '').trim()

/** From the opening tag to the closing one. */
const whole = (xml: string, t: RegExpExecArray, name: string) => xml.slice(t.index, t[0].endsWith('/>') ? t.index + t[0].length : xml.indexOf(`</${name}>`, t.index) + name.length + 3)
function read(xml: string, part: Part) {
  const p = PARTS[part], top = tags(xml, p.list)[0]?.[1] ?? ''
  const list = tags(xml, p.one).map((m, i) => ({ id: part === 'tree' ? i + 1 : Number(attr(m[1], 'id') ?? i + 1), title: text(attr(m[1], 'title')), tag: m[1], empty: !!p.holds && !p.holds.test(whole(xml, m, p.one)) }))
  const using = Number(attr(top, p.using) ?? 1)
  return { list, now: list.some(x => x.id === using) ? using : list[0]?.id ?? 1 }
}

export function versionsOf(xml: string): Versions {
  const named = (part: Part): Version[] => read(xml, part).list.map((x, i) => ({
    id: x.id, name: plain(x.title) || `Senza nome ${i + 1}`,
    ...(part === 'tree' ? { nodes: pointsOf(x.tag), tree: attr(x.tag, 'treeVersion')?.replace(/_[a-z].*$/, '').replace('_', '.') } : {}), ...(x.empty ? { empty: true } : {}),
  }))
  const now = Object.fromEntries(KINDS.map(k => [k, read(xml, k).now])) as Choice, own = goesWith(xml, now.tree)
  const apart = (['items', 'gems', 'options'] as const).filter(k => own[k] !== undefined && own[k] !== now[k])
  return { tree: named('tree'), items: named('items'), gems: named('gems'), options: named('options'), now, ...(apart.length ? { apart } : {}) }
}
/** Points spent, ascendancy included: the list also has the nodes where class and ascendancies start. */
function pointsOf(tag: string) {
  const all = attr(tag, 'nodes')?.match(/\d+/g)?.length ?? 0
  return Math.max(0, all - 1 - ['ascendClassId', 'secondaryAscendClassId'].filter(k => Number(attr(tag, k) ?? 0) > 0).length)
}

/** What goes with a tree: the sets with its name, or with one of its marks. A part with nothing of the kind stays as it is, and so it
    does when the set is still empty: guides have some, only named. */
export function goesWith(xml: string, tree: number): Partial<Choice> {
  const title = read(xml, 'tree').list.find(x => x.id === tree)?.title
  if (!title) return {}
  const marks = (t: string) => t.match(/\{([\w,]+)\}/)?.[1].split(',') ?? []
  const out: Partial<Choice> = {}
  for (const part of ['items', 'gems', 'options'] as const) {
    const { list: all } = read(xml, part), list = all.filter(x => !x.empty), mine = marks(title)
    const same = list.find(x => marks(x.title).some(m => mine.includes(m))) ?? list.find(x => plain(x.title) && plain(x.title).toLowerCase() === plain(title).toLowerCase())
    if (same && all.length > 1) out[part] = same.id
  }
  return out
}

/** The levels a name is about: "Lv 30-50", "Level 65+", "1 - 28". Acts, maps and tiers are other numbers. */
export function levelsIn(name: string): [number, number] | null {
  const word = '\\b(?:lv|lvl|levels?|liv|livell[oi])\\b\\.?\\s*'
  const range = name.match(new RegExp(`${word}(\\d{1,3})\\s*(?:-|–|to|a|→)\\s*(\\d{1,3})`, 'i')) ?? (/\b(?:acts?|att[oi]|maps?|mapp[ae]|tiers?|t\d)/i.test(name) ? null : name.match(/(?:^|[^\d.])(\d{1,2})\s*[-–]\s*(\d{2,3})(?![\d.])/))
  if (range && Number(range[1]) < Number(range[2]) && Number(range[2]) <= 100) return [Number(range[1]), Number(range[2])]
  const one = name.match(new RegExp(`${word}(\\d{1,3})\\s*(\\+)?`, 'i')) ?? name.match(/\b(\d{1,3})\s*(\+)/)
  return one && Number(one[1]) <= 100 ? [one[2] ? Number(one[1]) : 1, one[2] ? 100 : Number(one[1])] : null
}
/** The first of the moments in order that is not behind the character already; the last when all of them are. */
function next<T>(list: T[], upTo: (x: T) => number, here: number): T | undefined {
  const sorted = [...list].sort((a, b) => upTo(a) - upTo(b))
  return sorted.find(x => upTo(x) >= here) ?? sorted.at(-1)
}
/**
 * The trees of a guide from the first to the last: as the author listed them when nearly each one grows on the one before, by size
 * otherwise. A last tree can take fewer points than the one it comes after, with jewels in their place.
 */
export function inOrder(trees: Version[]): Version[] {
  const known = trees.filter(t => t.nodes), grows = known.filter((t, i) => i && t.nodes! >= known[i - 1].nodes!).length
  return known.length > 2 && grows >= (known.length - 1) * .75 ? known : [...known].sort((a, b) => a.nodes! - b.nodes!)
}
/** Among names that say the level they are for: that of this level. None when fewer than two of them do. */
function atLevel(list: Version[], level: number): Version | undefined {
  const known = list.flatMap(v => { const l = levelsIn(v.name); return l && !v.empty ? [{ v, l }] : [] })
  return known.length < 2 ? undefined : next(known, x => x.l[1], level)?.v
}
/** The moment of a guide that suits a character: its tree by level or by points, with the gear and gems that go with it. `by` says how it was found. */
export function stageFor(xml: string, me: { level: number; points: number }): { stage: Choice; by: 'level' | 'points' | null } {
  const { now, apart: _, ...v } = versionsOf(xml), many = v.tree.length > 1
  const named = many ? atLevel(v.tree, me.level) : undefined, tree = named ?? (many ? inOrder(v.tree).find(t => t.nodes! >= me.points) ?? inOrder(v.tree).at(-1) : undefined)
  return { stage: withTree(xml, tree?.id ?? now.tree, me.level), by: named ? 'level' : tree ? 'points' : null }
}
/** The sets a guide means for one of its trees: those tied to it, those for this level, those in the same place of an equally long list. */
export function withTree(xml: string, tree: number, level?: number): Choice {
  const { now, apart: _, ...v } = versionsOf(xml), own = goesWith(xml, tree), at = v.tree.findIndex(t => t.id === tree)
  const chosen = v.tree[at], upTo = (chosen && levelsIn(chosen.name)?.[1]) ?? level
  // none of its own: that of the first moment after this one that has it, or of the last before; what the code was saved with may be far ahead
  const near = (part: 'items' | 'gems' | 'options') => [...v.tree.slice(at + 1), ...v.tree.slice(0, Math.max(at, 0)).reverse()].map(t => goesWith(xml, t.id)[part]).find(x => x !== undefined)
  const pick = (part: 'items' | 'gems' | 'options') => own[part] ?? (upTo === undefined ? undefined : atLevel(v[part], upTo)?.id) ?? (v[part].length > 1 && v[part].length === v.tree.length && !v[part][at]?.empty ? v[part][at]?.id : undefined) ?? (part === 'options' ? undefined : near(part)) ?? now[part]
  return { tree, items: pick('items'), gems: pick('gems'), options: pick('options') }
}

function set(xml: string, tag: string, name: string, value: number) {
  const t = tags(xml, tag)[0]
  if (!t) return xml
  const now = attr(t[1], name) === undefined ? t[0].replace(`<${tag}`, `<${tag} ${name}="${value}"`) : t[0].replace(new RegExp(`(\\s${name}=")[^"]*"`), `$1${value}"`)
  return xml.slice(0, t.index) + now + xml.slice(t.index + t[0].length)
}
export function using(xml: string, choice: Partial<Choice>) {
  for (const part of KINDS) {
    const id = choice[part]
    if (id === undefined || id === read(xml, part).now) continue
    if (!read(xml, part).list.some(x => x.id === id)) throw new BadRequest('Questa versione non è più nella build.')
    xml = set(xml, PARTS[part].list, PARTS[part].using, id)
  }
  return xml
}
export const withGroup = (xml: string, group: number) => set(xml, 'Build', 'mainSocketGroup', group)

// A build that lives in a file of Path of Building is never written: what was chosen is kept apart, by number and by name,
// because in the file things can change place.
type Kept = Partial<Record<Part, { id: number; title: string }>>
export function keep(file: string, choice: Choice): Kept | null {
  const other = KINDS.filter(k => read(file, k).now !== choice[k])
  return other.length ? Object.fromEntries(other.map(k => [k, { id: choice[k], title: read(file, k).list.find(x => x.id === choice[k])!.title }])) : null
}
export function withKept(file: string, kept: Kept) {
  const choice: Partial<Choice> = {}
  for (const k of KINDS) {
    const want = kept[k], { list } = read(file, k)
    const found = want && (list.find(x => x.id === want.id && x.title === want.title) ?? (want.title ? list.find(x => x.title === want.title) : undefined))
    if (found) choice[k] = found.id
  }
  return using(file, choice)
}

/** The tree in use, as Path of Building writes it, to be taken into another build. */
export function treeText(xml: string) {
  const { list, now } = read(xml, 'tree'), t = tags(xml, 'Spec')[now - 1]
  if (!t) throw new BadRequest('In questo codice non c\'è un albero.')
  return { value: whole(xml, t, 'Spec'), name: plain(list[now - 1].title), of: list.length }
}

/** The build with only the tree in use: a guide with a dozen of them takes seconds to read, and one is all that is looked at. */
export function withOneTree(xml: string) {
  const { now } = read(xml, 'tree'), all = tags(xml, 'Spec')
  for (let i = all.length - 1; i >= 0; i--) if (i !== now - 1) xml = xml.slice(0, all[i].index) + xml.slice(all[i].index + whole(xml, all[i], 'Spec').length)
  return all.length > 1 ? set(xml, 'Tree', 'activeSpec', 1) : xml
}

/** After a change Path of Building writes the other trees too, without the nodes it could not reach: they go back as they were. */
export function withOthers(before: string, after: string) {
  const old = tags(before, 'Spec'), fresh = tags(after, 'Spec'), { now } = read(after, 'tree')
  if (old.length !== fresh.length) return after
  for (let i = fresh.length - 1; i >= 0; i--) {
    if (i === now - 1) continue
    const text = whole(after, fresh[i], 'Spec')
    after = after.slice(0, fresh[i].index) + whole(before, old[i], 'Spec') + after.slice(fresh[i].index + text.length)
  }
  return after
}
