import { family, isUnique, kindOf } from '../shared/slots.ts'
import type { BuildItem, BuildPath, BuildSummary, Follow, FollowGems, FollowSlot, FollowSource, FollowWorth, Game, LineGap, NodeResult, Versions, WornGem } from '../shared/types.ts'
import { answer } from './answers.ts'
import { type Row, asLoaded, buildSummary, checkXml, fromText, askLong, getBuild, groupFor, listBuilds, loaded, prefsOf, summaryOf } from './builds.ts'
import { db } from './db.ts'
import { askBuild, type Turn } from './engine.ts'
import { BadRequest } from './errors.ts'
import { refRows } from './refs.ts'
import { type Choice, KINDS, inOrder, stageFor, treeText, using, versionsOf, withOneTree, withTree } from './versions.ts'

// A build put beside another one, piece by piece: gear, gems and tree of somebody else, of a guide, or of another moment of the same guide.

interface Worn { slot: string; item: BuildItem; type: string; raw: string; other?: boolean; node?: number }

const stagesOf = (xml: string | null) => (xml ? versionsOf(xml).tree.length : 1)

/** Everything a build can be compared with. */
export function followSources(id: unknown): FollowSource[] {
  const row = getBuild(id), own = loaded(row).xml
  return [
    ...refRows(row.id).reverse().map((r): FollowSource => ({ key: `ref:${r.id}`, name: r.name, what: 'ref', stages: stagesOf(r.xml), ...(r.xml || r.link ? {} : { lost: true }) })),
    ...listBuilds(row.game).filter(b => b.id !== row.id).flatMap((b): FollowSource[] => {
      // a file of Path of Building may have been moved or deleted since
      try { return [{ key: `build:${b.id}`, name: b.name, what: 'build', stages: stagesOf(loaded(getBuild(b.id)).xml) }] } catch { return [] }
    }),
    ...(stagesOf(own) > 1 ? [{ key: `build:${row.id}`, name: row.name, what: 'self' as const, stages: stagesOf(own) }] : []),
  ]
}

async function codeOf(row: Row, key: string): Promise<{ source: FollowSource; xml: string }> {
  const source = followSources(row.id).find(s => s.key === key), n = Number(key.split(':')[1])
  if (!source) throw new BadRequest('Questa build non c\'è più: scegline un\'altra.')
  if (source.what !== 'ref') return { source, xml: loaded(getBuild(n)).xml }
  const r = refRows(row.id).find(x => x.id === n)!
  if (r.xml) return { source, xml: r.xml }
  // added before the whole code was kept
  if (!r.link) throw new BadRequest('Di questa build avevo tenuto solo il riassunto: incolla di nuovo il suo codice per il confronto completo.')
  const xml = checkXml(row.game, await fromText(r.link))
  db.prepare('UPDATE refs SET xml = ? WHERE id = ?').run(xml, n)
  return { source: { ...source, stages: stagesOf(xml) }, xml }
}

const numbers = (line: string) => (line.match(/\d+(?:\.\d+)?/g) ?? []).map(Number)
const size = (line: string) => { const n = numbers(line); return n.length ? n.reduce((a, b) => a + b, 0) / n.length : undefined }
/** What two pieces do not have in common, line by line whatever the roll: the biggest differences of the other one first. */
export function gapsOf(mine: BuildItem | undefined, theirs: BuildItem | undefined): LineGap[] {
  const plain = (i?: BuildItem) => {
    const out = new Map<string, { text: string; n?: number }>()
    for (const l of i?.lines ?? []) {
      const text = l.replace(/ \(Not supported in PoB yet\)$/, ''), k = family(text), old = out.get(k), n = size(text)
      if (old && old.n !== undefined && n !== undefined) old.n += n; else if (!old) out.set(k, { text, n })
    }
    return out
  }
  const a = plain(mine), b = plain(theirs), out: LineGap[] = []
  for (const [k, l] of b) {
    const has = a.get(k)
    if (!has) out.push({ text: l.text, theirs: l.n ?? 1 })
    else if (l.n !== undefined && has.n !== undefined && Math.abs(l.n - has.n) > .01) out.push({ text: l.text, mine: has.n, theirs: l.n })
  }
  for (const [k, l] of a) if (!b.has(k)) out.push({ text: l.text, mine: l.n ?? 1 })
  const rank = (g: LineGap) => (g.mine === undefined ? 0 : g.theirs === undefined ? 3 : g.theirs > g.mine ? 1 : 2)
  return out.sort((x, y) => rank(x) - rank(y))
}

const uniqueName = (i?: BuildItem) => (i && isUnique(i) ? i.name.replace(/^Foulborn /, '') : null)
const sameItem = (a?: BuildItem, b?: BuildItem) => !!a && !!b && (uniqueName(a) !== null ? uniqueName(a) === uniqueName(b) : a.name === b.name && a.base === b.base && a.lines.join('\n') === b.lines.join('\n'))

/** The same slot in both builds, whichever set of weapons (1 or 2) each one uses for its main skill; what comes in pairs is matched to what is already worn. */
export function pairSlots(mine: Worn[], theirs: Worn[], { empty = [], sets = [1, 1] }: { empty?: string[]; sets?: [number, number] } = {}): FollowSlot[] {
  const turned = (s: string) => (sets[0] !== sets[1] && /^Weapon \d( Swap)?$/.test(s) ? s.endsWith(' Swap') ? s.slice(0, -5) : `${s} Swap` : s)
  const spare = (s: string) => /Flask|Charm|Set 3$/.test(s) || s.startsWith('Weapon') && s.endsWith(' Swap') !== (sets[0] === 2)
  const left = [...mine], out: FollowSlot[] = []
  const place = (slot: string, t: Worn, m?: Worn, from?: string) => {
    if (m) left.splice(left.indexOf(m), 1)
    const other = spare(slot), same = sameItem(m?.item, t.item)
    out.push({ slot, mine: m?.item, theirs: t.item, raw: t.raw, type: t.type, same, ...(other ? { other } : {}), ...(from ? { from } : {}), gaps: same && uniqueName(t.item) === null ? [] : gapsOf(m?.item, t.item) })
  }
  const many = (s: string) => /^(Ring|Flask|Charm|Jewel)/.test(s), group = (s: string) => (s.startsWith('Flask') ? 'Flask' : s.startsWith('Charm') ? 'Charm' : kindOf(s))
  // one of each: weapons, armour, amulet, belt
  for (const t of theirs.filter(t => !many(t.slot))) {
    const slot = turned(t.slot), at = mine.find(m => m.slot === slot && !many(m.slot))
    // a weapon worn for the skill it gives, that they keep in the other set
    const from = slot.startsWith('Weapon') && uniqueName(t.item) && !sameItem(at?.item, t.item) ? mine.find(m => m.slot.startsWith('Weapon') && m.slot !== slot && sameItem(m.item, t.item)) : undefined
    place(slot, t, at, from?.slot)
  }
  for (const kind of new Set(theirs.filter(t => many(t.slot)).map(t => group(t.slot)))) {
    const wanted = theirs.filter(t => many(t.slot) && group(t.slot) === kind), free = empty.filter(s => group(s) === kind)
    const slots = left.filter(m => many(m.slot) && group(m.slot) === kind)
    const rest = wanted.filter(t => { const m = slots.find(m => left.includes(m) && sameItem(m.item, t.item)); if (m) place(m.slot, t, m); return !m })
    for (const t of rest) {
      const near = slots.filter(m => left.includes(m)), m = near.find(m => m.slot === t.slot) ?? (free.length ? undefined : near.find(m => m.item.base === t.item.base) ?? near[0])
      const slot = m?.slot ?? (free.includes(t.slot) ? t.slot : free[0]) ?? t.slot
      if (!m) free.splice(free.indexOf(slot), 1)
      place(slot, t, m)
    }
  }
  // what only this build wears
  for (const m of left.filter(m => !out.some(o => o.slot === m.slot))) out.push({ slot: m.slot, mine: m.item, same: false, ...(spare(m.slot) ? { other: true } : {}), gaps: [] })
  return out
}

const plain = (n: string) => n.replace(/^Vaal /, '').toLowerCase()
/** Their skills beside those of this build: a group is the same when its first active skill is. */
export function pairGems(mine: BuildSummary, theirs: BuildSummary): { gems: FollowGems[]; spare: string[] } {
  const active = (g: BuildSummary['groups'][number]) => g.gems.filter(x => !x.support && x.on)
  const usable = (s: BuildSummary) => s.groups.filter(g => g.on && active(g).length && !['Item', 'Tree', 'Default'].includes(g.source ?? ''))
  const left = usable(mine).sort((a, b) => Number(b.index === mine.mainGroup) - Number(a.index === mine.mainGroup))
  const gems = usable(theirs).sort((a, b) => Number(b.index === theirs.mainGroup) - Number(a.index === theirs.mainGroup)).map((g): FollowGems => {
    const names = active(g).map(x => plain(x.name)), at = left.findIndex(m => active(m).some(x => names.includes(plain(x.name)))), m = at < 0 ? undefined : left.splice(at, 1)[0]
    const on = g.gems.filter(x => x.on), own = (m?.gems ?? []).filter(x => x.on), has = (l: WornGem[], x: WornGem) => l.some(y => plain(y.name) === plain(x.name))
    return {
      skill: active(g).map(x => x.name).join(', '), role: active(g)[0].role, index: m?.index, main: g.index === theirs.mainGroup, theirs: on, missing: m ? on.filter(x => !has(own, x)) : [], extra: own.filter(x => !has(on, x)),
      levels: on.flatMap(x => { const o = own.find(y => plain(y.name) === plain(x.name)); return o && o.level !== x.level ? [{ name: x.name, mine: o.level, theirs: x.level }] : [] }),
    }
  })
  return { gems, spare: left.flatMap(g => active(g).map(x => x.name)) }
}

/** The moment of a guide that comes after another one. */
const following = (v: Versions, tree: number) => { const l = inOrder(v.tree), at = l.findIndex(t => t.id === tree); return at < 0 ? undefined : l[at + 1] as Versions['tree'][number] | undefined }

const cleaned = (b: any): Partial<Choice> => Object.fromEntries(KINDS.filter(k => Number.isInteger(b?.[k])).map(k => [k, b[k]]))

/** Both builds as the engine sees them, at the moment of the guide asked for or at the one that suits the character. */
async function sides(b: any) {
  const row = getBuild(b.id), mine = await buildSummary(row.id), l = loaded(row), { source, xml } = await codeOf(row, String(b.from ?? ''))
  const asked = cleaned(b.stage), mineXml = versionsOf(l.xml)
  const nodes = mineXml.tree.find(t => t.id === mineXml.now.tree)?.nodes ?? mine.passives, auto = stageFor(xml, { level: mine.level, points: nodes })
  // another moment of the same build: the one after today's
  const v = versionsOf(xml), ahead = source.what === 'self' && auto.stage.tree === v.now.tree ? following(v, v.now.tree) : undefined
  if (ahead) auto.stage = withTree(xml, ahead.id)
  const stage: Choice = Object.keys(asked).length ? { ...(asked.tree ? withTree(xml, asked.tree) : v.now), ...asked } : source.what === 'build' && source.stages < 2 ? v.now : auto.stage
  const chosen = withOneTree(using(xml, stage)), plan = prefsOf(row).plan
  // the same skill where there is one; the one that hits hardest when the gems are not those the code was saved with
  const other = source.what === 'ref' ? null : getBuild(Number(source.key.split(':')[1])).main_group, first = asLoaded(chosen, stage.gems === v.now.gems ? other : null, plan)
  // reading another build takes seconds: not in the engine that holds this one
  const aside: Turn = { long: true }
  let theirs = await summaryOf(row.game, first, aside), at = first
  if (theirs.skill !== mine.skill && (stage.gems !== v.now.gems || theirs.groups.some(g => g.on && g.gems.some(x => !x.support && x.on && x.name === mine.skill)))) {
    at = asLoaded(chosen, await groupFor(row.game, chosen, mine.skill, aside), plan)
    theirs = await summaryOf(row.game, at, aside)
  }
  // made for another league: Path of Building moves it to the tree of this one, so that the two can be told apart node by node
  let moved: Follow['moved'], text = chosen
  if (theirs.tree !== mine.tree && mine.tree === mine.latestTree) {
    const from = at, r = await answer<{ xml: string; lost: number }>(row.game, [at.key, 'convert'], undefined, () => askBuild(row.game, from, { cmd: 'convert' }, aside))
    moved = { from: theirs.tree, lost: Math.max(0, r.lost) }
    text = r.xml
    at = asLoaded(text, at.group, plan)
    theirs = await summaryOf(row.game, at, aside)
  }
  return { row, l, mine, nodes, source, moved, xml: text, versions: { ...v, now: stage }, by: Object.keys(asked).length || v.tree.length < 2 ? null : ahead ? 'next' as const : auto.by, theirs, at }
}

async function wornBy(g: Game, l: ReturnType<typeof loaded>, turn?: Turn): Promise<Worn[]> {
  return (await answer<{ items: Worn[] }>(g, [l.key, 'worn'], undefined, () => askBuild(g, l, { cmd: 'worn' }, turn))).items
}

async function compared(b: any) {
  const s = await sides(b), g = s.row.game
  const [theirs, mine] = await Promise.all([wornBy(g, s.at, { long: true }), wornBy(g, s.l)])
  const slots = pairSlots(mine, theirs, { empty: s.mine.slots.filter(x => !x.item).map(x => x.slot), sets: [s.mine.mainSet ?? 1, s.theirs.mainSet ?? 1] })
  // a piece worn for what it sets off cannot simply be swapped: no figure would tell
  for (const x of slots) {
    const of = (b: BuildSummary, i?: BuildItem) => (i ? b.plan?.pieces.find(p => p.item === i.name) : undefined), holds = of(s.mine, x.mine), brings = of(s.theirs, x.theirs)
    if (holds && !x.same) x.holds = holds
    if (brings && !x.same) x.brings = brings
  }
  return { ...s, slots, ...pairGems(s.mine, s.theirs), tree: treeText(s.xml).value }
}

/** The two builds side by side: nothing is measured yet, only seen. */
export async function follow(b: any): Promise<Follow> {
  const { mine, nodes, theirs, source, moved, versions, by, slots, gems, spare, tree } = await compared(b)
  const has = new Set(mine.nodes.map(n => n.id)), wants = new Set(theirs.nodes.map(n => n.id)), after = following(versions, versions.now.tree)
  const { class: _, ascendancy, level, skill, passives, points, profile } = theirs
  return {
    source, nodes, by, ...(moved ? { moved } : {}), ...(KINDS.some(k => versions[k].length > 1) ? { versions } : {}), ...(after ? { later: { tree: after.id, name: after.name } } : {}),
    them: { class: theirs.class, ascendancy, level, skill, passives, points, profile, tree: theirs.tree },
    sameSkill: skill === mine.skill, sameClass: theirs.class === mine.class && ascendancy === mine.ascendancy, sameTree: theirs.tree === mine.tree,
    slots, gems, spare, tree: { value: tree, take: theirs.nodes.filter(n => !has.has(n.id)), leave: mine.nodes.filter(n => !wants.has(n.id)) },
  }
}

const list = <T,>(x: T[]) => (Array.isArray(x) ? x : [])
/** Their pieces that differ, for the slots the figures are about. */
const piecesOf = (slots: FollowSlot[]) => slots.filter(s => s.raw && !s.same && !/Flask|Charm/.test(s.slot))
interface Asked { signal?: AbortSignal; quiet?: boolean }
const asked = <T,>(row: Row, l: ReturnType<typeof loaded>, q: { cmd: string }, o: Asked) => answer<T>(row.game, [l.key, 'follow', JSON.stringify(q)], o.signal, signal => {
  const turn: Turn = { signal, long: true, quiet: o.quiet }
  return q.cmd === 'nodes' ? askLong(row, l, q, turn) : askBuild(row.game, l, q, turn)
})

/** What following it would do: each part by itself, and all of it. */
export async function followWorth(b: any, signal?: AbortSignal): Promise<FollowWorth> {
  const { row, l, mine, theirs, slots, gems, tree } = await compared(b), main = gems.find(x => x.main && x.index === mine.mainGroup)
  const v = await asked<FollowWorth>(row, l, { cmd: 'versus', weight: row.weight, items: piecesOf(slots).map(s => ({ slot: s.slot, raw: s.raw })),
    gems: main?.theirs.map(x => ({ name: x.name, level: x.level, quality: x.quality, on: true })), tree: theirs.tree === mine.tree ? tree : undefined } as { cmd: string }, { signal, quiet: !!b.quiet })
  return { ...v, swaps: list(v.swaps), slots: Array.isArray(v.slots) ? {} : v.slots }
}

/** Their pieces in the order that pays off first. Those that would take away what sets off the damage are left out: they come with a warning instead. */
export async function followPath(b: any, signal?: AbortSignal): Promise<BuildPath> {
  const { row, l, slots } = await compared(b), items = piecesOf(slots).filter(s => !s.holds || s.holds.why === 'copies').map(s => ({ slot: s.slot, raw: s.raw, moved: s.from }))
  const p = await asked<BuildPath>(row, l, { cmd: 'path', weight: row.weight, items } as { cmd: string }, { signal, quiet: !!b.quiet })
  return { ...p, steps: list(p.steps), has: list(p.has), rest: list(p.rest) }
}

/** The notables that one of the two builds lacks, by what they do on this one. */
export async function followNodes(b: any, signal?: AbortSignal) {
  const { take, leave } = (await follow(b)).tree, row = getBuild(b.id), l = loaded(row)
  const only = [...take, ...leave].filter(n => /Notable|Keystone/.test(n.kind)).map(n => n.id)
  if (!only.length) return { add: [], drop: [] }
  const r = await asked<{ add: NodeResult[]; drop: NodeResult[] }>(row, l, { cmd: 'nodes', weight: row.weight, distance: 99, only } as { cmd: string }, { signal, quiet: !!b.quiet })
  return { add: list(r.add), drop: list(r.drop) }
}
