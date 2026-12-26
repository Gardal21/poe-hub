import fs from 'node:fs'
import path from 'node:path'
import { className } from '../shared/classes.ts'
import { family } from '../shared/slots.ts'
import type { FoundItem, Game } from '../shared/types.ts'
import { ROOT } from './config.ts'
import { BadRequest } from './errors.ts'
import { market } from './market.ts'
import { isMod } from './tradeids.ts'

// The trade site of PoE 2 has no button to copy an item. Whoever finds one there selects it with the mouse, or selects the
// whole page of results, and pastes it here: prices, sellers and buttons come along. Items are told by the names of their
// bases, modifiers by the site's own list of them; nothing here depends on how the page is laid out.

interface Base { type: string; implicit: string[] }
interface Names { bases: Map<string, Base>; /** the longest first */ inside: string[]; uniques: Set<string>; /** what runes give: the first number of each line */ runes: Map<string, number[]> }
const known = new Map<string, Names>()
const text = (file: string) => fs.readFileSync(file, 'utf8')
const lua = (dir: string): string[] => fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.lua')).map(f => text(path.join(dir, f)))
const first = (line: string) => Number(line.match(/\d+(?:\.\d+)?/)?.[0])
function names(g: Game): Names {
  const data = path.join(ROOT, 'engine', g, 'src', 'Data'), made = fs.statSync(path.join(data, 'Bases'), { throwIfNoEntry: false })?.mtimeMs, key = `${g} ${made}`
  if (!made) throw new BadRequest('Serve il motore di Path of Building: installalo dalla pagina Lega.')
  let n = known.get(key)
  if (!n) {
    n = { bases: new Map(), inside: [], uniques: new Set(), runes: new Map() }
    for (const [, id, body] of lua(path.join(data, 'Bases')).flatMap(f => [...f.matchAll(/itemBases\["([^"]+)"\] = \{\n([\s\S]*?)\n\}/g)])) {
      const name = (body.match(/^\tname = "([^"]+)"/m)?.[1] ?? id).replace(/ \(.+\)$/, ''), type = body.match(/^\ttype = "([^"]+)"/m)?.[1]
      if (!type || name === type) continue
      const implicit = (body.match(/^\timplicit = "((?:[^"\\]|\\.)*)"/m)?.[1] ?? '').split('\\n').filter(Boolean), twin = n.bases.get(name)
      // "Two-Stone Ring (Fire/Cold)" and its sisters are one name in game, with an implicit each
      if (twin) twin.implicit.push(...implicit)
      else n.bases.set(name, { type, implicit })
    }
    // one-word names are common words too: those have to stand alone
    n.inside = [...n.bases.keys()].filter(b => b.includes(' ')).sort((a, b) => b.length - a.length)
    for (const f of lua(path.join(data, 'Uniques'))) for (const [, name] of f.matchAll(/\[\[\r?\n(?:--[^\n]*\n)?([^\n]+)\n/g)) n.uniques.add(name.trim())
    const runes = path.join(data, 'ModRunes.lua')
    if (fs.existsSync(runes)) for (const [, l] of text(runes).matchAll(/^\t+"([^"]+)",/gm)) if (first(l)) n.runes.set(family(l), [...n.runes.get(family(l)) ?? [], first(l)])
    known.set(key, n)
  }
  return n
}

const KIND = / \((implicit|crafted|fractured|enchant|rune|desecrated|added rune)\)$/
const RANGE = String.raw`[[(]\s*[+-]?\d[^\])]*[\])]`
const TAIL = new RegExp(String.raw`(?:\s*(?:\b[PS]\d{1,2}|${RANGE}))+$`), LEAD = [1, 2].map(n => new RegExp(String.raw`^[PS]\d{${n}}\s*(?:${RANGE}\s*)?(?=\S)`))
/**
 * The line as it is, then without what the site can write around it: the tier, "P2" or "S1 [30-35]", and the range of a roll.
 * "S218% increased" is 18% of the second tier: the shorter tier comes first, unless the number would start with a zero.
 */
function wordings(line: string) {
  const rolled = line.replace(/(\d)\([+-]?[\d.]+(?:-[+-]?[\d.]+)?\)/g, '$1')
  return [...new Set([line, rolled, rolled.replace(TAIL, '')].flatMap(l => [l, ...LEAD.map(r => l.replace(r, ''))]))].filter(l => l && !/^0\d/.test(l))
}

const tidy = (s: string) => s.replace(/[\u200b\u00ad\ufeff]/g, '').replace(/[\u2212\u2010\u2011]/g, '-').replace(/(\d)\s*[\u2013\u2014]\s*(?=[+-]?\d)/g, '$1-').replace(/\s+/g, ' ').trim()
const FLAG = /^(?:Corrupted|Twice Corrupted|Mirrored|Sanctified|Split)$/
/** What an item says of itself besides its modifiers; the numbers are worked out again from base and modifiers. */
const PROPERTY = /^(?:Item Level|Requires?|Requirements|Level|Str|Dex|Int|Strength|Dexterity|Intelligence|Physical Damage|Elemental Damage|Fire Damage|Cold Damage|Lightning Damage|Chaos Damage|Critical (?:Hit|Strike) Chance|Attacks per Second|Weapon Range|Reload Time|Armour|Evasion(?: Rating)?|Energy Shield|Ward|Block(?: chance)?|Chance to Block|Spirit|Sockets?|Limited to|Radius|Total DPS|Physical DPS|Elemental DPS|DPS|pDPS|eDPS|Item Class|Rarity|Quality.*)\s*:/i

interface Head { at: number; name: string; base: string; one: boolean }
/** Where an item begins: the line with its base, alone or under the name. */
function headOf(n: Names, lines: string[], at: number, isLine: (l: string) => boolean): Head | null {
  const line = lines[at].replace(/^(?:Superior|Synthesised|Exceptional) /, '')
  if (n.bases.has(line)) {
    const above = lines[at - 1] ?? ''
    // a normal item has nothing above; what stands there belongs to something else
    const named = above.length > 2 && above.length < 60 && !/[:\d×]/.test(above) && !isLine(above) && !n.bases.has(above)
    return { at, name: named ? above : '', base: line, one: !named }
  }
  if (line.length > 90 || /[:\d]/.test(line) || isLine(line)) return null
  const base = n.inside.find(b => line.includes(b))
  if (!base) return null
  const from = line.indexOf(base), before = line.slice(0, from), after = line.slice(from + base.length)
  // name and base run together when the page keeps them on one line
  if (!after && before && !before.endsWith(' ')) return { at, name: before, base, one: false }
  if (!after && n.uniques.has(before.trim())) return { at, name: before.trim(), base, one: false }
  return (!before || before.endsWith(' ')) && (!after || / of /.test(after)) ? { at, name: line, base, one: true } : null
}

const rows = (g: Game) => { try { return market(g) } catch { return null } }
/** "5×Divine Orb", on one line or several. */
function priceIn(g: Game, lines: string[]): FoundItem['price'] {
  const m = rows(g), worth = new Map<string, number | null>([['Exalted Orb', null], ['Chaos Orb', null], ['Divine Orb', 1]])
  for (const r of m?.rows ?? []) worth.set(r.name, r.priceDiv)
  // the currency everything is counted in has no row of its own
  const unit = g === 'poe2' ? 'Exalted Orb' : 'Chaos Orb'
  if (m?.divPrice && !m.rows.some(r => r.name === unit)) worth.set(unit, 1 / m.divPrice)
  const all = lines.join(' '), list = [...worth.keys()].sort((a, b) => b.length - a.length).map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  const hit = all.match(new RegExp(String.raw`(\d[\d,]*(?:\.\d+)?)\s*[×xX]?\s*(${list})`))
  if (!hit) return undefined
  const qty = Number(hit[1].replaceAll(',', '')), each = worth.get(hit[2]) ?? null
  return { text: `${hit[1]} ${hit[2]}`, div: each === null ? null : Math.round(qty * each * 1000) / 1000 }
}

/** Written the way the game copies an item, each kind of modifier in its place. */
function write(i: { type: string; rarity: string; name: string; base: string; quality?: string; level?: string; /** those with a rune in: the page only draws them */ sockets: number; runes: string[]; implicits: string[]; mods: string[]; flags: string[] }) {
  const part = (l: string[]) => (l.length ? ['--------', ...l] : [])
  return [
    `Item Class: ${className(i.type)}`, `Rarity: ${i.rarity}`, ...(i.rarity === 'Magic' ? [i.name] : [i.name, i.base]),
    ...part(i.quality ? [i.quality] : []), ...part(i.sockets ? [`Sockets: ${'S '.repeat(i.sockets)}`] : []), ...part(i.level ? [`Item Level: ${i.level}`] : []), ...part(i.runes), ...part(i.implicits), ...part(i.mods), ...i.flags.flatMap(f => ['--------', f]), '',
  ].join('\n')
}

/** Text copied in the game, or by something that writes like it: every item is already whole. */
function copied(all: string): FoundItem[] {
  const lines = all.replaceAll('\r', '').split('\n'), starts = lines.flatMap((l, i) => (/^Item Class:/.test(l) || /^Rarity:/.test(l) && !/^Item Class:/.test(lines[i - 1] ?? '') ? [i] : []))
  return starts.map((from, k) => {
    const part = lines.slice(from, starts[k + 1]), at = part.findIndex(l => l.startsWith('Rarity:')), rarity = part[at]?.slice(7).trim() ?? ''
    const own = part.slice(at + 1, at + 3).map(l => l.trim()), two = !!own[1] && !/^-+$|:/.test(own[1])
    return { raw: part.join('\n').trim(), name: own[0] ?? '', base: two ? own[1] : own[0] ?? '', rarity: rarity.toUpperCase(), unknown: [] }
  }).filter(i => i.name)
}

const MOST = 60
export function readItems(b: { game: Game; text: string; base?: string }): { items: FoundItem[] } {
  if (!['poe1', 'poe2'].includes(b?.game) || typeof b.text !== 'string') throw new BadRequest('Testo non valido.')
  if (b.text.length > 600_000) throw new BadRequest('Il testo è troppo lungo: seleziona solo i risultati.')
  if (/^(?:Item Class|Rarity):/m.test(b.text)) return { items: copied(b.text).slice(0, MOST) }
  const g = b.game, n = names(g), lines = b.text.split(/[\r\n\t]+/).map(tidy).filter(Boolean)
  const seen = new Map<string, string | null>()
  /** The modifier written in a line, clean; null when there is none. */
  const modIn = (line: string): string | null => {
    let m = seen.get(line)
    if (m === undefined) seen.set(line, m = PROPERTY.test(line) || FLAG.test(line) ? null : wordings(line.replace(KIND, '')).find(l => isMod(g, l)) ?? null)
    return m
  }
  const heads = lines.flatMap((_, i) => headOf(n, lines, i, l => modIn(l) !== null) ?? [])
  // only the modifiers were selected: they go on the base being looked at
  if (!heads.length && b.base && lines.some(l => modIn(l))) heads.push({ at: -1, name: 'Trovato', base: b.base.replace(/ \(.+\)$/, ''), one: false })
  const items = heads.flatMap((h, k): FoundItem[] => {
    const base = n.bases.get(h.base)
    if (!base) return []
    const next = heads[k + 1], body = lines.slice(h.at + 1, next ? next.at - (next.one ? 0 : lines[next.at] === next.base ? 1 : 0) : undefined)
    const own = new Set(base.implicit.map(family)), found: { text: string[]; implicit: boolean; kind?: string }[] = [], odd: { at: number; line: string }[] = [], flags: string[] = []
    let quality: string | undefined, level: string | undefined, last = -1
    for (let i = 0; i < body.length; i++) {
      const line = body[i], q = line.match(/^Quality\s*(\([^)]+\))?\s*:\s*\+?(\d+)%/i)
      if (q) quality = `Quality${q[1] ? ` ${q[1]}` : ''}: +${q[2]}% (augmented)`
      else if (/^Item Level\s*:/i.test(line)) level = line.match(/\d+/)?.[0] ?? (/^\d+$/.test(body[i + 1] ?? '') ? body[++i] : undefined)
      else if (FLAG.test(line)) { if (!flags.includes(line)) flags.push(line) }
      else if (!PROPERTY.test(line)) {
        // some modifiers go on for more than a line
        let took = 0
        for (let m = Math.min(4, body.length - i); m > 1 && !took; m--) { const part = body.slice(i, i + m); if (!part.some(l => PROPERTY.test(l) || FLAG.test(l)) && isMod(g, part.join(' '))) { found.push({ text: part, implicit: false }); took = m } }
        const one = took ? null : modIn(line)
        if (one) { found.push({ text: [one], implicit: own.has(family(one)), kind: line.match(KIND)?.[1] }); took = 1 }
        if (took) { i += took - 1; last = i } else odd.push({ at: i, line })
      }
    }
    if (!found.length) return []
    // runes and enchantments come first, then what the base has, then the rest
    const at = found.findIndex(m => m.implicit), socketed = /Armour|Helmet|Gloves|Boots|Shield|Targe|Buckler|Focus|Bow|Staff|staff|Mace|Axe|Sword|Spear|Flail|Wand|Sceptre|Dagger|Claw|Talisman/.test(base.type)
    /** How many runes make a line, the fewest that can; 0 when none do. */
    const rune = (m: typeof found[number]) => (m.text.length > 1 ? 0 : [1, 2, 3, 4].find(times => (n.runes.get(family(m.text[0])) ?? []).some(v => Math.abs(first(m.text[0]) - v * times) < 1e-6)) ?? 0)
    const runes: string[] = [], implicits: string[] = [], mods: string[] = []
    let open = true, sockets = 0
    found.forEach((m, i) => {
      if (m.kind === 'rune' || m.kind === 'added rune' || !m.kind && open && socketed && (at < 0 || i < at) && rune(m)) { sockets += rune(m) || 1; return void runes.push(...m.text.map(l => `${l} (rune)`)) }
      if (m.kind === 'enchant' || !m.kind && /^Allocates /.test(m.text[0])) return void runes.push(...m.text.map(l => `${l} (enchant)`))
      open = false
      if (m.kind === 'implicit' || !m.kind && m.implicit && i === found.findIndex(x => x.implicit && family(x.text[0]) === family(m.text[0]))) return void implicits.push(...m.text.map(l => `${l} (implicit)`))
      mods.push(...m.text.map(l => (m.kind ? `${l} (${m.kind})` : l)))
    })
    const unique = n.uniques.has(h.name.replace(/^Foulborn /, '')), rarity = unique ? 'Unique' : !h.one ? 'Rare' : mods.length ? 'Magic' : 'Normal'
    if (rarity === 'Normal') return []
    const unknown = odd.filter(x => x.at < last && x.line.length > 6 && /\p{L}{3}/u.test(x.line)).map(x => x.line)
    const name = h.name || h.base
    return [{ raw: write({ type: base.type, rarity, name, base: h.base, quality, level, sockets, runes, implicits, mods, flags }), name, base: h.base, rarity: rarity.toUpperCase(), price: priceIn(g, body.slice(last + 1)), unknown }]
  })
  return { items: items.slice(0, MOST) }
}
