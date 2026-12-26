import { brief, odds } from '../shared/affixes.ts'
import type { CraftItem, CraftMethod, CraftMethods, CraftReason, MethodStep } from '../shared/types.ts'
import { sideOf } from './craft.ts'
import { GOAL, LOST, Space, type Op, type Rule, type Side, type Solution, type State } from './craftmath.ts'
import type { Planner } from './craftplan.ts'
import { readItem } from './craftsim.ts'
import { FRESH, type Way } from './craftways.ts'

/**
 * Short ways to bring an item in hand to the modifiers one wants without losing the good ones it has.
 *
 * The cheapest strategy looks at the average cost and may throw the item away and start over a thousand times. Here an item
 * that loses a good modifier is lost, and what matters is the chance of finishing, what it costs to try and, above all, why
 * each step is there: which side is full, what an omen aims at, what can go wrong.
 */
const SIDES = ['prefissi', 'suffissi'], ONE = ['prefisso', 'suffisso']
/** Tools a method can be built around, each together with the plain orbs and their omens. */
const FAMILIES: Record<'poe1' | 'poe2', string[][]> = {
  poe1: [[], ['block'], ['lock', 'block'], ['harvest', 'lock'], ['eldritch'], ['block', 'eldritch'], ['beast'], ['veiled'], ['recomb'], ['bench', 'block'], ['fracture'], ['influence']],
  poe2: [[], ['chaos'], ['essence'], ['alloy'], ['emotion'], ['abyss'], ['catalyst'], ['homogen'], ['forge'], ['blood'], ['fracture'], ['chaos', 'essence', 'alloy', 'abyss', 'catalyst', 'homogen']],
}
const TOOLS = new Set(Object.values(FAMILIES).flat(2))
/** What an item that gets ruined costs to buy again, in divines; and the two ends: one that is worth almost nothing, one that must not be lost. */
const WORTH = 15, EDGES = [1, 2000]
const MOST = 6

interface Found { ways: Way[]; sol: Solution; chance: number; cost: number; first: Way; at: Map<number, number> }

type Answer = Pick<CraftMethods, 'methods' | 'before' | 'none'>
export function craftMethods(p: Planner, whole: CraftItem, div: number | null): Answer {
  // in PoE 1 the bench takes back what it gave: a crafted modifier that is not wanted leaves its place free, and nothing is at stake
  const wanted = (m: CraftItem['mods'][number]) => p.shop.wants.some(w => { const s = p.shop.series(w); return m.key === s.key || (m.group === s.group && m.side === s.side) }), own = p.shop.t.g === 'poe1' ? whole.mods.filter(m => m.crafted && !wanted(m)) : []
  const item = own.length ? { ...whole, mods: whole.mods.filter(m => !own.includes(m)) } : whole, before = own.length ? { before: own.map(m => m.text.join(' / ')) } : {}
  const { shop } = p, code = readItem(shop, item), { model } = shop, none = (why: CraftMethods['none']): Answer => ({ methods: [], none: why, ...before })
  if (code < 0 || model.finish(code) < 0) return none(p.done(item) ? 'done' : 'stuck')
  const now = model.state(code), had = now.status.flatMap((x, i) => (x === 1 ? [i] : [])), unit = div ?? 200
  const names = shop.wants.map(w => brief(shop.series(w).tiers[0].text)), at = (i: number) => { const s = shop.series(shop.wants[i]); return item.mods.find(m => m.key === s.key || (m.group === s.group && m.side === s.side)) }
  // the good ones never change on the way: their level is known, and that is what an Omen of Whittling looks at
  const safe = model.guarded(had, i => (had.includes(i) ? at(i)?.level : undefined))
  // with one that is wanted the bench has no place for another
  const crafted = shop.t.g === 'poe1' && item.mods.some(m => m.crafted)
  const ways = p.ways.filter(w => !w.kinds.includes('corrupt') && !w.kinds.includes('awakener') && !w.kinds.includes('dominance') && !(w.reset && w.id !== FRESH) && !(crafted && w.kinds.some(k => ['bench', 'lock', 'block'].includes(k))))
  const rules = ways.map((w): Rule => ({ ops: w.ops, needs: w.needs, cost: Math.max(1e-4, shop.cost(w)!), last: w.last }))
  let space: Space, start: number
  try { space = new Space(safe, rules, ways.findIndex(w => w.id === FRESH), true, 60_000); start = space.reach(code) } catch { return none('long') }
  const wants = (w: Way, tools: string[]) => w.kinds.every(k => !TOOLS.has(k) || tools.includes(k))

  /** The first move on the item in hand: there the modifier with the lowest level is known, not guessed. */
  const exact = (w: Way): Map<number, number> | null => {
    if (!w.ops.some(o => o.do === 'remove' && o.lowest)) return safe.run(w.ops, code)
    const loose = item.mods.filter(m => !m.fractured), low = Math.min(...loose.map(m => m.level)), last = loose.filter(m => m.level === low)
    // the level of a modifier nobody recognises is not known
    if (item.mods.some(m => !m.tier)) return safe.run(w.ops, code)
    const out = new Map<number, number>()
    for (const m of last) {
      const less = readItem(shop, { ...item, mods: item.mods.filter(x => x !== m) }), r = safe.run(w.ops, less, 1)
      if (!r) return null
      for (const [c, q] of r) out.set(c, (out.get(c) ?? 0) + q / last.length)
    }
    return out
  }
  const firsts = new Map<Way, Map<number, number>>()
  for (const w of ways) if (w.id !== FRESH && safe.fits(w.needs, code)) { const r = exact(w); if (r && !(w.last && !r.has(GOAL))) firsts.set(w, r) }

  const solve = (set: Way[], loss: number, from?: Solution): Found | null => {
    const on = new Set(set), sol = space.careful(start, loss, r => on.has(ways[r]), from), value = (c: number) => (c === GOAL ? 0 : c === LOST ? loss : sol.cost[space.reach(c)])
    let first: Way | null = null, best = loss
    for (const w of set) {
      const r = firsts.get(w)
      if (!r) continue
      let q = Math.max(1e-4, shop.cost(w)!)
      for (const [c, x] of r) q += x * value(c)
      if (q < best - 1e-9) { best = q; first = w }
    }
    if (!first) return null
    let chance = 0
    for (const [c, x] of firsts.get(first)!) chance += c === GOAL ? x : c === LOST ? 0 : x * space.outcome(sol, space.reach(c)).done
    return { ways: set, sol, chance, cost: best - loss * (1 - chance), first, at: firsts.get(first)! }
  }
  /** What a way is made of, from the item in hand to the end. */
  const visits = (f: Found) => {
    const met = new Map<number, number>()
    for (const [c, x] of f.at) if (c >= 0) for (const [s, n] of space.outcome(f.sol, space.reach(c)).met) if (s > 1) met.set(s, (met.get(s) ?? 0) + n * x)
    return met
  }
  const used = (f: Found) => new Set([f.first, ...[...visits(f)].flatMap(([s]) => { const a = space.action(f.sol, s); return a ? [ways[a.rule]] : [] })])

  /** What one that ends well costs, when each one that does not has to be bought again. */
  const price = (f: Pick<Found, 'cost' | 'chance'>) => (f.cost + WORTH * unit * (1 - f.chance)) / f.chance
  const all: (Found & { score: number; uses: Set<Way> })[] = [], seen = new Set<string>()
  for (const tools of FAMILIES[shop.t.g]) {
    const set = ways.filter(w => w.id !== FRESH && wants(w, tools))
    if (tools.length && !set.some(w => w.kinds.some(k => tools.includes(k)))) continue
    const add = (loss: number) => {
      let f = solve(set, loss)
      if (!f || f.chance < 1e-4) return
      let uses = used(f)
      // whatever barely helps goes: fewer tools, fewer cases to remember
      const total = (x: Found) => x.cost + loss * (1 - x.chance), limit = total(f) + 0.04 * Math.max(f.cost, loss * Math.min(f.chance, 1 - f.chance))
      f = solve([...uses], loss, f.sol) ?? f
      for (const w of [...uses].sort((a, b) => shop.cost(b)! - shop.cost(a)!)) {
        if (uses.size < 2 || !uses.has(w)) continue
        const less = solve([...uses].filter(x => x !== w), loss)
        if (less && total(less) <= limit) { f = less; uses = used(less) }
      }
      const key = [...uses].map(w => w.id).sort().join()
      if (!seen.has(key)) { seen.add(key); all.push({ ...f, uses, score: price(f) }) }
    }
    // the best compromise is the one with the cheapest success: what a success is worth is found by trying
    let worth = WORTH * unit
    for (let i = 0; i < 6; i++) { const f = solve(set, worth); if (!f || f.chance < 1e-4) { worth *= 8; continue } const next = WORTH * unit + price(f); if (Math.abs(next - worth) < 0.02 * worth) break; worth = next }
    for (const loss of [worth, ...EDGES.map(x => x * unit)]) add(loss)
  }
  if (!all.length) return none('none')
  // one that another beats on both sides is not worth telling, unless it is built on something else
  const list = all.sort((a, b) => a.score - b.score).filter((x, i, l) => !l.some((y, j) => i !== j && y.chance >= x.chance * 0.995 && y.cost <= x.cost * 1.005 && [...y.uses].every(w => x.uses.has(w)) && (j < i || y.chance > x.chance || y.cost < x.cost)))
  const best = list[0], safest = [...list].sort((a, b) => b.chance - a.chance || a.cost - b.cost)[0], sure = safest.chance > best.chance * 1.1 ? safest : best, cheap = [...list].filter(x => x.chance >= best.chance / 10).sort((a, b) => a.cost - b.cost)[0]
  const kinds = (f: { uses: Set<Way> }) => [...f.uses].flatMap(w => w.kinds).filter(k => TOOLS.has(k)).sort().join(), shown = [best], told = new Set([kinds(best)])
  for (const x of [sure, cheap]) if (!shown.includes(x)) { shown.push(x); told.add(kinds(x)) }
  // one more tool has to be worth learning
  const same = (x: typeof best) => shown.some(y => [...y.uses].every(w => x.uses.has(w)) && x.chance < y.chance * 1.25)
  for (const x of list) if (shown.length < MOST && !told.has(kinds(x)) && x.chance > best.chance / 20 && !same(x)) { shown.push(x); told.add(kinds(x)) }
  return {
    ...before,
    methods: shown.sort((a, b) => Number(b === best) - Number(a === best) || b.chance - a.chance).map((f, i): CraftMethod => {
      const { steps, buy } = tell(f)
      return { id: `m${i}`, chance: f.chance, cost: f.cost, tags: [...(f === best ? ['best' as const] : []), ...(f === sure && list.length > 1 ? ['sure' as const] : []), ...(f === cheap && list.length > 1 ? ['cheap' as const] : [])], steps, buy }
    }),
  }

  /** The steps in the order they come, each with where it leads and why it is there. */
  function tell(f: Found): { steps: MethodStep[]; buy: CraftMethod['buy'] } {
    const met = visits(f), rows = new Map<Way, [number, number][]>()
    for (const [s, n] of met) { const a = space.action(f.sol, s); if (a) (rows.get(ways[a.rule]) ?? rows.set(ways[a.rule], []).get(ways[a.rule])!).push([s, n]) }
    const uses = (w: Way) => (rows.get(w)?.reduce((n, x) => n + x[1], 0) ?? 0) + (w === f.first ? 1 : 0), order: Way[] = [f.first]
    // next is the one most of the outcomes so far lead to
    const next = (w: Way) => { const out = new Map<Way, number>(), add = (c: Iterable<[number, number]>, n: number) => { for (const [s, x] of c) { const a = s > 1 ? space.action(f.sol, s) : null; if (a) out.set(ways[a.rule], (out.get(ways[a.rule]) ?? 0) + n * x) } }
      if (w === f.first) add([...f.at].filter(x => x[0] >= 0).map(([c, x]): [number, number] => [space.reach(c), x]), 1)
      for (const [s, n] of rows.get(w) ?? []) { const a = space.action(f.sol, s)!; add([...a.next.to].map((t, i): [number, number] => [t, a.next.p[i]]), n) }
      return out }
    while (order.length < rows.size + (rows.has(f.first) ? 0 : 1)) {
      const flow = new Map<Way, number>()
      for (const w of order) for (const [x, n] of next(w)) if (!order.includes(x)) flow.set(x, (flow.get(x) ?? 0) + n)
      const top = [...flow].sort((a, b) => b[1] - a[1])[0]
      if (!top) break
      order.push(top[0])
    }
    const steps = order.map((w, i): MethodStep => {
      const list = (rows.get(w) ?? []).sort((a, b) => b[1] - a[1]), here = i ? space.codes[list[0][0]] : code, raw = i ? model.steps(w.ops, here) ?? new Map<number, number>() : null
      const out = i ? safe.run(w.ops, here)! : f.at, s = model.state(here), lost = new Map<number, number>(), then = new Map<string, MethodStep['then'][number]>()
      const put = (kind: MethodStep['then'][number]['kind'], step: number, p: number) => { const key = `${kind}${step}`, x = then.get(key); if (x) x.chance += p; else then.set(key, { kind, step, chance: p }) }
      let hit = 0, gone = 0
      for (const [c, x] of out) {
        if (c === GOAL) { put('done', -1, x); hit += x; continue }
        if (c === LOST) { gone += x; continue }
        const a = space.action(f.sol, space.reach(c)), t = safe.state(c)
        if (t.status.some((y, j) => y === 1 && s.status[j] !== 1)) hit += x
        if (a) put('step', order.indexOf(ways[a.rule]), x); else put('stop', -1, x)
      }
      if (gone > 0) {
        // which one goes; what is left is a place taken for ever
        const real = raw ?? model.steps(w.ops, code) ?? new Map<number, number>()
        let named = 0
        for (const [c, x] of real) if (c >= 0) { const t = model.state(c); for (const j of had) if (t.status[j] !== 1) { lost.set(j, (lost.get(j) ?? 0) + x); named += x } }
        const scale = named > 0 && !i ? Math.min(1, gone / named) : 1
        if (named > 1e-9) then.set('lost', { kind: 'lost', step: -1, chance: Math.min(gone, named * scale), mods: [...lost].sort((a, b) => b[1] - a[1]).map(x => names[x[0]]) })
        if (gone - named * scale > 1e-6) then.set('stuck', { kind: 'stuck', step: -1, chance: gone - named * scale })
      }
      return { ...p.show(w), cost: shop.cost(w)!, uses: uses(w), state: p.state(here), hit, why: reasons(w, s, { item: i ? null : item, places: model.most, wants: shop.wants.map(x => sideOf(shop.series(x))) }), then: [...then.values()].sort((a, b) => b.chance - a.chance) }
    })
    const buy = new Map<string, number>()
    for (const w of order) for (const [n, q] of w.parts) buy.set(n, (buy.get(n) ?? 0) + q * uses(w))
    return { steps, buy: shop.parts([...buy].sort((a, b) => b[1] - a[1])) }
  }
}

const aimed = (w: Way, side: Side) => w.parts.map(x => x[0]).find(n => /^Omen of (Sinistral|Dextral) /.test(n)) ?? (w.kinds.includes('eldritch') ? (side ? 'Lesser Eldritch Ichor' : 'Lesser Eldritch Ember') : undefined)
/** Why an action does what it does on an item like this: what is full, what is protected, what is at stake. */
export function reasons(w: Way, s: State, o: { /** the item in hand, when the levels of its modifiers are known */ item?: CraftItem | null; places: number; wants: Side[] }): CraftReason[] {
  const out: CraftReason[] = [], say = (kind: CraftReason['kind'], text: string) => { if (!out.some(x => x.text === text)) out.push({ kind, text }) }
  if (w.kinds.includes('block')) { const side = (w.ops[0] as Extract<Op, { do: 'add' }>).side!; say('block', `Il mod craftato occupa l'ultimo posto tra i ${SIDES[1 - side]}: l'Exalted Orb può dare solo un ${ONE[side]}.`) }
  if (w.kinds.includes('lock')) { const keep = Number(w.id.split('-')[1]); say('block', `Finché c'è il blocco, i ${SIDES[keep]} non si toccano: tutto quello che succede riguarda solo i ${SIDES[1 - keep]}.`) }
  const count: [number, number] = [...s.count], full = (side: Side) => count[side] >= o.places, cap = s.rarity === 2 ? o.places : s.rarity
  const missing = ([0, 1] as const).filter(side => o.wants.some((x, i) => x === side && s.status[i] !== 1))
  for (const op of w.ops) {
    if (op.do === 'remove') {
      if (op.marked) { say('aim', `Omen of Light: va via solo il mod dissacrato, gli altri non rischiano niente.`); if (s.mark) count[s.mark > s.status.length ? (s.mark - s.status.length - 1) as Side : o.wants[s.mark - 1]]--; continue }
      if (op.full && (op.side === undefined ? count[0] + count[1] < 2 * o.places : !full(op.side))) { say('sure', op.side === undefined ? 'C\'è un posto libero, quindi non toglie niente.' : `C'è un posto libero tra i ${SIDES[op.side]}, quindi non toglie niente.`); continue }
      const forced = op.room !== undefined && full(op.room) ? op.room : undefined, side = op.side ?? forced
      const loose = ([0, 1] as const).map(x => (side !== undefined && side !== x ? 0 : s.junk[x] - s.held[x] + s.status.filter((v, i) => v === 2 && !s.locked[i] && o.wants[i] === x).length)), good = s.status.flatMap((v, i) => (v === 1 && !s.locked[i] && (side === undefined || side === o.wants[i]) ? [i] : [])), n = loose[0] + loose[1] + good.length
      if (op.side !== undefined && !w.kinds.includes('lock')) { const by = aimed(w, op.side); say('aim', `${by ? `${by}: toglie` : 'Toglie'} solo un ${ONE[op.side]}. I ${SIDES[1 - op.side]} non rischiano niente.`) }
      else if (forced !== undefined && op.side === undefined) say('block', `I ${SIDES[forced]} sono pieni e il mod nuovo va lì, quindi il gioco toglie per forza un ${ONE[forced]}.`)
      if (op.lowest) {
        const known = o.item && o.item.mods.every(m => m.tier) ? o.item.mods.filter(m => !m.fractured) : null, low = known && Math.min(...known.map(m => m.level)), last = known?.filter(m => m.level === low)
        say('aim', last?.length === 1 ? `Omen of Whittling: toglie il mod con il livello più basso. Sul tuo item è «${last[0].text.join(' / ')}» (livello ${low}), quindi va via proprio quello.` : 'Omen of Whittling: toglie il mod con il livello più basso. Con un orb Greater o Perfect i mod nuovi sono di livello alto: controlla sull\'item (Alt) che il più basso sia quello da togliere.')
      } else if (!good.length) say('sure', side === undefined ? 'Non c\'è ancora niente da perdere.' : `Tra i ${SIDES[side]} non c'è niente da tenere: non rischi nulla.`)
      else if (loose[0] + loose[1]) say('risk', `A caso tra ${n} ${side === undefined ? 'mod' : SIDES[side]}: ${odds((loose[0] + loose[1]) / (n + (op.blank ?? 0)))} che vada via quello da togliere${op.blank ? `, ${odds(op.blank / (n + op.blank))} che tocchi al blocco` : ''}.`)
      // where the hole is now, when it can only be there
      if (side !== undefined) count[side]--; else if (!s.count[0] || !s.count[1]) count[s.count[0] ? 0 : 1]--
      else if (op.lowest && o.item) { const known = o.item.mods.filter(m => !m.fractured), last = known.filter(m => m.level === Math.min(...known.map(x => x.level))); if (last.length === 1) count[sideOf(last[0])]-- }
      else if (w.ops.some(x => x.do === 'add' || x.do === 'reveal')) {
        if (full(0) && full(1)) say('block', 'L\'item è pieno: il mod nuovo prende il posto di quello tolto, dallo stesso lato.'); else say('risk', 'Ci sono anche posti liberi: il mod nuovo può finire lì, e non dove hai tolto.')
        return out
      }
    } else if (op.do === 'add' || op.do === 'reveal') {
      const what = 'il mod nuovo', open = ([0, 1] as const).filter(x => count[x] < cap), to = op.side ?? (open.length === 1 ? open[0] : undefined)
      if (w.kinds.includes('block')) { if (to !== undefined) count[to]++; continue }
      if (op.side !== undefined) { if (open.includes((1 - op.side) as Side)) { const by = aimed(w, op.side); say('aim', `${by ?? 'Così'}: ${what} esce per forza tra i ${SIDES[op.side]}, anche se c'è posto tra i ${SIDES[1 - op.side]}.`) } else say('block', `I ${SIDES[1 - op.side]} sono pieni: ${what} può essere solo un ${ONE[op.side]}.`) }
      else if (to !== undefined) say('block', `I ${SIDES[1 - to]} sono pieni (${count[1 - to]} su ${cap}): ${what} può essere solo un ${ONE[to]}, senza bisogno di omen.`)
      else if (open.length === 2 && missing.length === 1) say('risk', `C'è posto da entrambi i lati: ${what} può finire anche tra i ${SIDES[1 - missing[0]]}. Non è sprecato: riempie quel lato, e i colpi dopo sono più mirati.`)
      if (to !== undefined && missing.length && !missing.includes(to)) { say('order', `Serve a riempire i ${SIDES[to]}: quando sono pieni, i mod dopo vanno per forza tra i ${SIDES[1 - to]}.`) }
      if (to !== undefined) count[to]++
    } else if (op.do === 'give' || op.do === 'either') {
      const all = op.do === 'give' ? [op] : op.of
      if (all.length === 1 || all.some(g => g.want >= 0 && g.good)) say('sure', all.length === 1 ? 'Il mod che arriva è sempre lo stesso: qui il caso non c\'entra.' : 'Arriva uno dei due mod dell\'essenza, a caso tra quelli che hanno posto.')
      if (op.do === 'give') count[op.side]++
    } else if (op.do === 'reforge') {
      say('aim', 'Scegli tu cosa segnare: gli altri mod non rischiano niente.')
      say('risk', 'Quello che esce resta fratturato per sempre: se non è quello giusto, quel posto è perso.')
    } else if (op.do === 'merge') say('risk', 'Unisce i due item e tiene solo una parte dei mod, a caso.')
    else if (op.do === 'fracture') {
      const n = s.count[0] + s.count[1] - (s.mark ? 1 : 0), good = s.status.filter((v, i) => v === 1 && s.mark !== i + 1).length
      say('risk', `Blocca per sempre un mod a caso: ${odds(good / n)} che sia uno da tenere, e da lì nessun orb lo toglie più.`)
    } else if (op.do === 'clear' && op.keep === undefined && s.fractured) say('sure', 'I mod fratturati restano, il resto si rifà.')
  }
  return out
}
