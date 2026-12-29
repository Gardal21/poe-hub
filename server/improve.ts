import { ONE, skeleton, wantsOf } from '../shared/affixes.ts'
import type { Change, Compared, CraftItem, CraftMod, CraftSeries, Gain, Game, Improve, ImproveStep, LineWorth, Tier, Want } from '../shared/types.ts'
import { answered, remember } from './answers.ts'
import { WEIGHT, getBuild, loaded, summaryOf } from './builds.ts'
import { benchOf, priceList, target } from './craft.ts'
import { benchCost } from './craftdata.ts'
import { priceTable, poolFor } from './craftjobs.ts'
import { checkItem } from './craftplan.ts'
import { CATALYSTS, CATALYST_USES } from './craftways.ts'
import { askBuild } from './engine.ts'
import { BadRequest } from './errors.ts'
import { market } from './market.ts'
import { TIERS, affordable, asTier, targetState } from './targets.ts'

/** What an item could be, as the engine takes it. */
export interface Version { lines?: string[]; /** where a range counts, from the lowest value to the highest */ share?: number; quality?: number; rolls?: number }
export type Judge = (list: Version[]) => Promise<(Gain | false)[]>

/** Points, close to a percent: less than this is no help, more than this is worth having. */
const NOTHING = .5, WORTH = 1, GOOD = 3
/** Ideas told for each side, and how many of them may be the same thing for another element. */
const IDEAS = 3, ALIKE = 2
const family = (text: string[]) => skeleton(text.join('/')).replace(/\b(fire|cold|lightning|chaos|physical|elemental|and|all)\b/g, '').replace(/s\b/g, '').replace(/\s+/g, ' ')
/** Worth proposing: it helps and breaks nothing. A resistance under its maximum is not made up for by damage. */
const fine = (d: Gain | false | undefined, least: number): d is Gain => !!d && d.score >= least && !(Array.isArray(d.problems) && d.problems.length)

/** Of these an item takes only one. Two desecrated ones come from Omen of Putrefaction alone, which corrupts the item: nothing to propose. */
const only = (source: string | undefined, special = false) => (special || source === 'veiled' || source === 'desecrated' ? 'special' : source && source in ONE ? source : undefined)
/** What the PoE 1 bench adds, the best of each kind. */
export interface BenchLine { side: 'Prefix' | 'Suffix'; group: string; text: string[]; cost: [string, number][] }

type Piece = { side: 'Prefix' | 'Suffix'; group: string; text: string[]; own?: number; series?: CraftSeries; tier?: number }
export interface Affixes { mods: LineWorth[]; free: [number, number]; steps: ImproveStep[] }

/** The same change seen from the other end: what a modifier gives is what is lost without it. */
const back = (text: string, d: Gain): LineWorth => { const turn = (x: number) => (x <= -100 ? 100 : (1 / (1 + x / 100) - 1) * 100); return { text, dps: turn(d.dps), ehp: turn(d.ehp), score: -d.score, needed: short(d).problems, diff: short(d).diff.length ? d.diff.map(({ k, a, b }) => ({ k, a: b, b: a })) : [] } }
const short = ({ dps, ehp, score, problems, diff }: Gain): Gain => ({ dps, ehp, score, problems: Array.isArray(problems) ? problems : [], diff: Array.isArray(diff) ? diff : [] })

/**
 * What to do with the modifiers of an item: every one that can come out is tried on the build in the empty places, in place of the
 * weakest one where a side is full, and in a better tier where it is there already. `tier` is the worst one to aim for.
 */
export async function improveAffixes(item: CraftItem, list: CraftSeries[], most: number, tier: number, judge: Judge, bench: BenchLine[] = []): Promise<Affixes> {
  const { mods } = item, text = (ms: { text: string[] }[]) => ({ lines: ms.flatMap(m => m.text) }), SIDES = ['Prefix', 'Suffix'] as const
  const worth = (await judge(mods.map((_, i) => text(mods.filter((_, j) => j !== i))))).map((d, i): LineWorth => { const line = mods[i].text.join(' / '); return d ? back(line, d) : { text: line, dps: 0, ehp: 0, score: 0, diff: [], needed: [] } })
  const free = SIDES.map(s => Math.max(0, most - mods.filter(m => m.side === s).length)) as [number, number]
  const aim = (s: CraftSeries) => Math.min(tier, s.tiers.length), at = (s: CraftSeries) => s.tiers[aim(s) - 1].text, kind = (m: CraftMod) => only(m.tier ? list.find(s => s.key === m.key)?.source : undefined, m.special)
  /** What the strategy must keep: the useful ones; the others are free to go. */
  const goal = (kept: CraftMod[], more: Want[]) => {
    const { wants, lost } = wantsOf(kept.filter(m => worth[mods.indexOf(m)].score >= NOTHING), list)
    for (const w of more) wants.set(w.key, w.tier)
    return { wants: [...wants].map(([key, t]) => ({ key, tier: t })), ...(lost.length ? { risks: lost } : {}) }
  }
  const steps: ImproveStep[] = []

  // the same modifier, but better
  const low = mods.filter(m => m.tier > tier && !m.fractured && !m.crafted && list.some(s => s.key === m.key)), series = (m: CraftMod) => list.find(s => s.key === m.key)!
  const higher = await judge(low.map(m => text(mods.map(x => (x === m ? { text: at(series(m)) } : x)))))
  const raised = new Map<CraftMod, Gain>()
  low.forEach((m, i) => {
    const d = higher[i]
    if (!fine(d, WORTH)) return
    raised.set(m, d)
    steps.push({ id: `tier-${m.key}`, kind: 'tier', gain: short(d), gives: [{ side: m.side, text: at(series(m)), tier: aim(series(m)) }], takes: [m.text.join(' / ')], ...goal(mods.filter(x => x !== m), [{ key: m.key, tier: aim(series(m)) }]) })
  })

  // another one, where there is room or in place of the weakest
  const found: (Piece & { gain: number })[] = []
  for (const [n, side] of SIDES.entries()) {
    const weak = free[n] ? undefined : mods.filter(m => m.side === side && !m.fractured).sort((a, b) => worth[mods.indexOf(a)].score - worth[mods.indexOf(b)].score)[0]
    if (!free[n] && !weak) continue
    const rest = mods.filter(m => m !== weak), seen = new Map<string, CraftSeries>()
    for (const s of list) {
      if (s.side !== side || s.source === 'genesis' || rest.some(m => (m.side === side && m.group === s.group) || (only(s.source) && kind(m) === only(s.source))) || s.key === weak?.key) continue
      // the same line from an essence or a fossil: the ordinary modifier says it for all
      const line = skeleton(at(s).join('/')), twin = seen.get(line)
      if (!twin || (twin.source !== 'normal' && s.source === 'normal')) seen.set(line, s)
    }
    const all = [...seen.values()], tried = await judge(all.map(s => text([...rest, { text: at(s) }])))
    const good = all.flatMap((s, i) => { const d = tried[i]; return fine(d, WORTH) ? [{ s, d }] : [] }).sort((a, b) => b.d.score - a.d.score)
    found.push(...good.slice(0, 8).map(({ s, d }) => ({ side, group: s.group, text: at(s), series: s, tier: aim(s), gain: d.score })))
    const told = good.filter(({ s }, i) => good.slice(0, i).filter(x => family(at(x.s)) === family(at(s))).length < ALIKE).slice(0, IDEAS)
    for (const { s, d } of told) steps.push({
      id: `${weak ? 'swap' : 'add'}-${s.key}`, kind: weak ? 'swap' : 'add', gain: short(d), gives: [{ side, text: at(s), tier: aim(s) }], takes: weak ? [weak.text.join(' / ')] : [], ...goal(rest, [{ key: s.key, tier: aim(s) }]),
    })
  }

  // the bench of PoE 1 gives a modifier for a fixed price and touches nothing else; an item takes one, in place of the one it has
  const made = mods.find(m => m.crafted), rest = mods.filter(m => m !== made)
  const lines = item.rarity === 2 ? bench.filter(x => rest.filter(m => m.side === x.side).length < most && !rest.some(m => m.group === x.group)) : [], benched = await judge(lines.map(x => text([...rest, x])))
  lines.map((x, i) => ({ x, d: benched[i] })).filter((y): y is { x: BenchLine; d: Gain } => fine(y.d, WORTH)).sort((a, b) => b.d.score - a.d.score).slice(0, IDEAS).forEach(({ x, d }) => steps.push({
    id: `bench-${x.side}-${x.group}`, kind: 'bench', gain: short(d), gives: [{ side: x.side, text: x.text }], takes: made ? [made.text.join(' / ')] : [],
    parts: [...(made ? [['Orb of Scouring', 1] as [string, number]] : []), ...x.cost].map(([name, qty]) => ({ name, qty, price: null })),
  }))

  // everything together: the good ones stay, the rest goes to whoever helps most, one at a time
  const own = (m: CraftMod): Piece => (raised.has(m) ? { side: m.side, group: m.group, text: at(series(m)), series: series(m), tier: aim(series(m)), own: mods.indexOf(m) } : { side: m.side, group: m.group, text: m.text, own: mods.indexOf(m) })
  const kept = mods.filter(m => m.fractured || worth[mods.indexOf(m)].score >= GOOD || raised.has(m)).map(own)
  const pool = [...found, ...mods.filter(m => !kept.some(k => k.own === mods.indexOf(m)) && worth[mods.indexOf(m)].score >= NOTHING).map(m => ({ ...own(m), gain: worth[mods.indexOf(m)].score }))]
  const alone = (p: Piece) => (p.series ? only(p.series.source) : kind(mods[p.own!]))
  const fits = (p: Piece) => kept.filter(k => k.side === p.side).length < most && !kept.some(k => k.side === p.side && k.group === p.group) && !(alone(p) && kept.some(k => alone(k) === alone(p)))
  let [now] = await judge([text(kept)])
  while (now) {
    const next = pool.filter(p => !kept.includes(p) && fits(p)).sort((a, b) => b.gain - a.gain).slice(0, 5)
    const tried = await judge(next.map(p => text([...kept, p])))
    tried.forEach((d, i) => { next[i].gain = d ? d.score - (now as Gain).score : -1 })
    const best = next.map((p, i) => ({ p, d: tried[i] })).filter(x => x.d && x.p.gain >= NOTHING).sort((a, b) => b.p.gain - a.p.gain)[0]
    if (!best) break
    kept.push(best.p); now = best.d
  }
  const fresh = kept.filter(k => k.series)
  if (fine(now, WORTH) && fresh.length > 1 && now.score >= Math.max(WORTH, ...steps.map(s => s.gain.score))) steps.push({
    id: 'all', kind: 'all', gain: short(now), gives: fresh.map(k => ({ side: k.side, text: k.text, tier: k.tier })), takes: mods.filter((_, i) => !kept.some(k => k.own === i && !k.series)).map(m => m.text.join(' / ')),
    ...goal(kept.flatMap(k => (k.own !== undefined && !k.series ? [mods[k.own]] : [])), fresh.map(k => ({ key: k.series!.key, tier: k.tier! }))),
  })
  return { mods: worth, free, steps }
}

// ---------------------------------------------------------------- what is not a modifier

/** PoE 1 catalysts by what they help; those by side or by damage type of attacks and spells are told apart by the tags of the game. */
const CATALYSTS_1: [string, string[]][] = [
  ['Abrasive Catalyst', ['attack']], ['Accelerating Catalyst', ['speed']], ['Fertile Catalyst', ['life', 'mana', 'resource']], ['Imbued Catalyst', ['caster']], ['Intrinsic Catalyst', ['attribute']], ['Noxious Catalyst', ['physical_damage', 'chaos_damage']],
  ['Prismatic Catalyst', ['resistance']], ['Tempering Catalyst', ['defences']], ['Turbulent Catalyst', ['elemental_damage']], ['Unstable Catalyst', ['critical']],
]
const WEAPON = /^(Bow|Crossbow|Claw|Dagger|Wand|Sceptre|Staff|Quarterstaff|Spear|Flail|Talisman|Trap|(One|Two) Handed .+)$/
/** What brings an item to 20% of quality. */
export const polish = (g: Game, type: string) => (!WEAPON.test(type) ? "Armourer's Scrap" : g === 'poe2' && /^(Wand|Sceptre|Staff)$/.test(type) ? "Arcanist's Etcher" : "Blacksmith's Whetstone")
/** The values of a line, 20% higher; the game keeps the whole part. */
export const catalysed = (text: string) => text.replace(/\d+(?:\.\d+)?/g, n => (n.includes('.') ? String(Math.floor(Number(n) * 12 + 1e-6) / 10) : String(Math.floor(Number(n) * 1.2 + 1e-6))))

/** Changes with the reasoning above: answers worked out before are of no use any more. */
const VERSION = 3

interface Extras {
  quality: number; catalyst: number; type: string; bare?: boolean; sockets?: number; most?: number
  fill?: { picks: { rune: string; text: string[] }[]; change: Change }; swap?: { picks: { rune: string; text: string[]; replaces: string }[]; change: Change }
  implicits: { type: 'Exarch' | 'Eater'; text: string[]; change: Change }[]
}
const list = <T,>(x: T[] | Record<string, never> | undefined): T[] => (Array.isArray(x) ? x : [])

/**
 * Everything that can make an item better for a build, with what each thing gives. `item` holds its modifiers, when it is one that can be
 * crafted; what they would cost is for the strategy to say, one at a time.
 */
export async function improve(b: any, signal?: AbortSignal): Promise<Improve> {
  const row = getBuild(b.id), l = loaded(row), tier: Tier = asTier(b.tier ?? 'buono'), raw = String(b.raw ?? '')
  if (!raw.trim()) throw new BadRequest('Scegli o incolla un item.')
  const t = b.item ? await target({ ...b, game: row.game }) : null, item = t ? checkItem(t, b.item) : null
  // the lines as they are on this item, not as the tier has them
  if (item) item.mods.forEach((m, i) => { const mine = b.item.mods[i]?.text; if (Array.isArray(mine) && mine.length) m.text = mine.slice(0, 4).map(String) })
  const goals = targetState(row.id).tiers[tier], price = priceList(row.game, priceTable(row.game), b.prices), divPrice = market(row.game).divPrice ?? null
  const key = [l.key, `improve-${VERSION}`, JSON.stringify([WEIGHT, tier, raw, b.slot, b.base, b.ilvl, b.influences, item, goals?.madeAt])]
  const told = (i: Improve): Improve => ({ ...i, divPrice, steps: i.steps.map(s => (s.parts ? { ...s, parts: s.parts.map(p => ({ ...p, price: price(p.name) })) } : s)) })
  const known = answered(row.game, key) as Improve | null
  if (known) return told(known)

  const ask = (q: object) => askBuild(row.game, l, { weight: WEIGHT, ...q } as unknown as { cmd: string }, { signal })
  const [first] = (await ask({ cmd: 'compare', items: [{ raw, slot: b.slot || undefined }] })).list as Compared[]
  if (first.error) throw new BadRequest(`${first.error}.`)
  const places = list(first.slots), slot = places[0]?.slot
  const nothing: Improve = { slot: slot ?? '', slots: places.map(s => s.slot).sort(), mods: [], free: [0, 0], steps: [], goal: null, divPrice, now: { dps: places[0]?.dps ?? 0, ehp: places[0]?.ehp ?? 0, score: places[0]?.score ?? 0 } }
  if (!slot) return nothing
  // of the set of weapons the main skill does not use: the figures say nothing about it
  if ((await summaryOf(row.game, l)).slots.find(s => s.slot === slot)?.other) return { ...nothing, idle: true }

  const lines = item?.mods.flatMap(m => m.text), base = lines && { lines }
  const judge: Judge = async versions => {
    const out: (Gain | false)[] = [], EACH = 10
    // a few at a time: whoever asks something quick meanwhile gets a turn in between
    for (let i = 0; i < versions.length; i += EACH) out.push(...(await ask({ cmd: 'variants', slot, raw, base: versions[i].lines ? base : undefined, list: versions.slice(i, i + EACH) })).list)
    return out
  }
  const rows = market(row.game).rows, extras = await ask({ cmd: 'extras', slot, raw, tier: TIERS[tier].tier, runes: affordable(rows, tier) }) as Extras
  const frozen = /^(Corrupted|Mirrored)$/m.test(raw), steps: ImproveStep[] = [], cost = (parts: [string, number][]) => parts.map(([name, qty]) => ({ name, qty, price: null }))
  const plus = (s: Omit<ImproveStep, 'gain' | 'takes'> & { takes?: string[] }, d: Gain | false | undefined, least = NOTHING) => { if (fine(d, least)) steps.push({ takes: [], ...s, gain: short(d) }) }

  // ---- what costs little and spoils nothing
  if (!frozen && extras.quality < 20 && (WEAPON.test(extras.type) || /^(Body Armour|Helmet|Gloves|Boots|Focus|Buckler|Targe|.*Shield)$/.test(extras.type)))
    plus({ id: 'quality', kind: 'quality', gives: [{ text: ['Qualità 20%'] }], takes: extras.quality ? [`Qualità ${extras.quality}%`] : [], parts: cost([[polish(row.game, extras.type), 20 - extras.quality]]) }, (await judge([{ quality: 20 }]))[0], .2)
  if (extras.fill) {
    const { picks, change } = extras.fill, more = (extras.most ?? 0) - (extras.sockets ?? 0), names = Map.groupBy(picks, p => p.rune)
    plus({ id: 'runes', kind: 'runes', gives: picks.map(p => ({ text: [`${p.rune}: ${p.text.join(' / ')}`] })), parts: cost([...(more > 0 ? [["Artificer's Orb", more] as [string, number]] : []), ...[...names].map(([n, x]): [string, number] => [n, x.length])]) }, change, .2)
  }
  if (extras.swap) plus({ id: 'runes-swap', kind: 'runes', gives: extras.swap.picks.map(p => ({ text: [`${p.rune}: ${p.text.join(' / ')}`] })), takes: extras.swap.picks.map(p => p.replaces), parts: cost([...Map.groupBy(extras.swap.picks, p => p.rune)].map(([n, x]) => [n, x.length])) }, extras.swap.change, WORTH)
  for (const i of list(extras.implicits)) plus({ id: i.type, kind: 'eldritch', gives: [{ text: i.text }], parts: [] }, i.change, WORTH)
  if (extras.bare) steps.push({ id: 'anoint', kind: 'anoint', gives: [], takes: [], gain: { dps: 0, ehp: 0, score: 0, problems: [], diff: [] } })

  // ---- the values of the modifiers it has
  const pool = item && !frozen ? (await poolFor({ ...b, game: row.game })) : null, seriesOf = (m: CraftMod) => pool?.list.find(s => s.key === m.key)
  if (!frozen && !extras.catalyst) {
    const at = (m: CraftMod) => { const s = m.tier && !m.fractured && !m.crafted ? seriesOf(m) : undefined, text = s?.tiers[m.tier - 1].text; return text && skeleton(text.join('/')) === skeleton(m.text.join('/')) ? text : m.text }
    const again = item ? item.mods.flatMap(at) : null, moves = !again || again.some((x, i) => x !== lines![i])
    if (moves && (item || /^Rarity: (Unique|Relic)$/im.test(raw))) {
      const [middle, top] = await judge(again ? [{ lines: again, share: .5 }, { lines: again, share: 1 }] : [{ rolls: .5 }, { rolls: 1 }])
      if (middle && top) plus({ id: 'reroll', kind: 'reroll', gives: [], best: short(top), parts: cost([['Divine Orb', 1]]) }, middle, WORTH)
    }
    if (item && pool && /^(Ring|Amulet|Belt|Jewel)$/.test(extras.type) && !(row.game === 'poe2' ? extras.type === 'Belt' : extras.type === 'Jewel')) {
      const kinds: [string, string[]][] = row.game === 'poe2' ? CATALYSTS.map(([, tags, name]) => [extras.type === 'Jewel' ? `Refined ${name}` : name, tags]) : CATALYSTS_1
      const helped = kinds.map(([name, tags]) => ({ name, on: item.mods.filter(m => seriesOf(m)?.tags.some(x => tags.includes(x))) })).filter(k => k.on.length)
      const tried = await judge(helped.map(k => ({ lines: item.mods.flatMap(m => (k.on.includes(m) ? m.text.map(catalysed) : m.text)) })))
      const best = helped.map((k, i) => ({ ...k, d: tried[i] })).filter(k => k.d).sort((a, c) => (c.d as Gain).score - (a.d as Gain).score)[0]
      if (best) plus({ id: 'catalyst', kind: 'catalyst', gives: best.on.map(m => ({ text: m.text.map(catalysed) })), takes: best.on.map(m => m.text.join(' / ')), parts: cost([[best.name, CATALYST_USES]]) }, best.d, WORTH)
    }
  }

  // ---- the modifiers themselves
  // the last of each kind is the best one
  const bench = t && row.game === 'poe1' ? [...Map.groupBy(benchOf(t), m => `${m.type}|${m.group}`).values()].flatMap((of): BenchLine[] => { const m = of.at(-1)!, cost = benchCost(t.costs, m, t.base.type); return cost ? [{ side: m.type as BenchLine['side'], group: m.group, text: m.text, cost }] : [] }) : []
  const affixes = item && pool ? await improveAffixes(item, pool.list, pool.most, TIERS[tier].tier, judge, bench) : null
  if (affixes) steps.push(...affixes.steps)

  // ---- how far it is from what the build wants here
  const wish = goals?.items.find(i => i.slot === slot && !i.own && !i.moved)
  let goal: Improve['goal'] = null
  if (wish) {
    const [there, here] = ((await ask({ cmd: 'compare', items: [{ raw: wish.raw, slot }, { raw, slot }] })).list as Compared[]).map(x => list(x.slots)[0])
    const ratio = (a: number, c: number) => ((1 + a / 100) / Math.max(1 + c / 100, .01) - 1) * 100
    if (there && here && there.score - here.score > WORTH) goal = { name: wish.item.rarity === 'RARE' ? wish.item.base : wish.item.name, gain: { dps: ratio(there.dps, here.dps), ehp: ratio(there.ehp, here.ehp), score: there.score - here.score, problems: [], diff: [] } }
  }
  return told(remember(row.game, key, { ...nothing, slot, mods: affixes?.mods ?? [], free: affixes?.free ?? [0, 0], steps, goal }))
}
