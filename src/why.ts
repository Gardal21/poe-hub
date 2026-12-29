import type { Asks, BuildItem, BuildPath, BuildSummary, Change, Diff, LineValue, PathStep, Profile, Target } from '../shared/types.ts'
import { change, num, roll, short } from './lib.ts'

type Group = 'Danno' | 'Difesa' | 'Recupero' | 'Risorse' | 'Altro'
/** `w`: how much a full doubling matters to a player; `low`: less is better; `flat`: judged by points, not by share. */
interface Stat { t: string; g: Group; w: number; u?: '%' | ' m' | '×'; low?: true; flat?: number }
const hit = (t: string, w: number): Stat => ({ t: `Colpo ${t} più grande che reggi`, g: 'Difesa', w })
const res = (t: string): Stat => ({ t: `Resistenza ${t}`, g: 'Difesa', w: 3, u: '%', flat: 60 })
const spare = (t: string): Stat => ({ t: `Resistenza ${t} oltre il massimo`, g: 'Difesa', w: .15, u: '%', flat: 60 })
const avoid = (t: string): Stat => ({ t: `Probabilità di evitare ${t}`, g: 'Difesa', w: .4, u: '%', flat: 100 })
export const STATS: Record<string, Stat> = {
  DPS: { t: 'Danno totale', g: 'Danno', w: 5 }, TotalEHP: { t: 'Danno assorbibile (EHP)', g: 'Difesa', w: 5 },
  TotalDPS: { t: 'Danno dei colpi', g: 'Danno', w: 1.4 }, IgniteDPS: { t: 'Danno da ignite', g: 'Danno', w: 1.2 }, PoisonDPS: { t: 'Danno da veleno', g: 'Danno', w: 1.2 }, BleedDPS: { t: 'Danno da bleed', g: 'Danno', w: 1.2 }, TotalDot: { t: 'Danno nel tempo', g: 'Danno', w: 1.2 },
  Speed: { t: 'Usi al secondo', g: 'Danno', w: 2 }, CritChance: { t: 'Probabilità di critico', g: 'Danno', w: .8, u: '%' }, CritMultiplier: { t: 'Moltiplicatore critico', g: 'Danno', w: .8, u: '×' }, HitChance: { t: 'Precisione', g: 'Danno', w: 1.5, u: '%' },
  AreaOfEffectRadiusMetres: { t: 'Raggio dell\'area', g: 'Danno', w: 1.8, u: ' m' }, ProjectileCount: { t: 'Proiettili', g: 'Danno', w: 1.5 },
  ManaCost: { t: 'Costo in mana', g: 'Risorse', w: .5, low: true }, ManaPerSecondCost: { t: 'Mana speso al secondo', g: 'Risorse', w: .9, low: true }, LifePerSecondCost: { t: 'Vita spesa al secondo', g: 'Risorse', w: .9, low: true },
  PhysicalMaximumHitTaken: hit('fisico', 2.2), FireMaximumHitTaken: hit('di fuoco', 1.2), ColdMaximumHitTaken: hit('di freddo', 1.2), LightningMaximumHitTaken: hit('di fulmine', 1.2), ChaosMaximumHitTaken: hit('di caos', .8),
  Life: { t: 'Vita', g: 'Difesa', w: 2 }, EnergyShield: { t: 'Energy Shield', g: 'Difesa', w: 2 }, Ward: { t: 'Ward', g: 'Difesa', w: 1.5 }, Mana: { t: 'Mana', g: 'Risorse', w: .8 },
  Armour: { t: 'Armatura', g: 'Difesa', w: .5 }, Evasion: { t: 'Evasione', g: 'Difesa', w: .5 }, PhysicalDamageReduction: { t: 'Riduzione del danno fisico', g: 'Difesa', w: 1.5, u: '%', flat: 40 }, EvadeChance: { t: 'Colpi schivati', g: 'Difesa', w: 1.4, u: '%', flat: 60 }, DeflectChance: { t: 'Colpi deviati', g: 'Difesa', w: 1, u: '%', flat: 60 },
  EffectiveBlockChance: { t: 'Attacchi bloccati', g: 'Difesa', w: 1.4, u: '%', flat: 60 }, EffectiveSpellBlockChance: { t: 'Spell bloccate', g: 'Difesa', w: 1.4, u: '%', flat: 60 }, EffectiveSpellSuppressionChance: { t: 'Spell soppresse', g: 'Difesa', w: 1.4, u: '%', flat: 80 },
  FireResist: res('fuoco'), ColdResist: res('freddo'), LightningResist: res('fulmine'), ChaosResist: { ...res('caos'), w: 1.8 },
  FireResistOverCap: spare('fuoco'), ColdResistOverCap: spare('freddo'), LightningResistOverCap: spare('fulmine'), ChaosResistOverCap: spare('caos'),
  LifeRegenRecovery: { t: 'Vita rigenerata al secondo', g: 'Recupero', w: .5 }, EnergyShieldRegenRecovery: { t: 'ES rigenerato al secondo', g: 'Recupero', w: .5 }, ManaRegenRecovery: { t: 'Mana rigenerato al secondo', g: 'Recupero', w: .8 }, EnergyShieldRecharge: { t: 'Ricarica dell\'ES al secondo', g: 'Recupero', w: .9 },
  LifeLeechGainRate: { t: 'Vita da leech al secondo', g: 'Recupero', w: .8 }, ManaLeechGainRate: { t: 'Mana da leech al secondo', g: 'Recupero', w: .7 }, EnergyShieldLeechGainRate: { t: 'ES da leech al secondo', g: 'Recupero', w: .8 }, LifeFlaskRecovery: { t: 'Vita dalla flask', g: 'Recupero', w: .4 },
  Spirit: { t: 'Spirit', g: 'Risorse', w: 1.6 }, Str: { t: 'Forza', g: 'Altro', w: .12 }, Dex: { t: 'Destrezza', g: 'Altro', w: .12 }, Int: { t: 'Intelligenza', g: 'Altro', w: .12 },
  LackStr: { t: 'Forza che manca per equipaggiare', g: 'Risorse', w: 4, low: true }, LackDex: { t: 'Destrezza che manca per equipaggiare', g: 'Risorse', w: 4, low: true }, LackInt: { t: 'Intelligenza che manca per equipaggiare', g: 'Risorse', w: 4, low: true },
  LackMana: { t: 'Mana riservato di troppo', g: 'Risorse', w: 3, low: true },
  EffectiveMovementSpeedMod: { t: 'Velocità di movimento', g: 'Altro', w: 6, u: '×' }, StunThreshold: { t: 'Soglia di stun', g: 'Difesa', w: .4 }, AilmentThreshold: { t: 'Soglia degli ailment', g: 'Difesa', w: .3 },
  StunAvoidChance: avoid('lo stun'), FreezeAvoidChance: avoid('il freeze'), IgniteAvoidChance: avoid('l\'ignite'), ShockAvoidChance: avoid('lo shock'), BleedAvoidChance: avoid('il bleed'), PoisonAvoidChance: avoid('il veleno'),
  LootRarityMagicEnemies: { t: 'Rarità del loot', g: 'Altro', w: .8, u: '%', flat: 100 }, CharmLimit: { t: 'Charm utilizzabili', g: 'Altro', w: .6 }, ActiveMinionLimit: { t: 'Minion attivi', g: 'Danno', w: 1.5 },
  EnduranceChargesMax: { t: 'Endurance charge massime', g: 'Difesa', w: .8 }, FrenzyChargesMax: { t: 'Frenzy charge massime', g: 'Danno', w: .8 }, PowerChargesMax: { t: 'Power charge massime', g: 'Danno', w: .8 },
}

/** A value as the player knows it: speed as a bonus, multipliers in percent. */
export function show(k: string, v: number) {
  const s = STATS[k]
  if (k === 'EffectiveMovementSpeedMod') return `${v >= 1 ? '+' : '−'}${Math.abs(Math.round((v - 1) * 100))}%`
  if (s?.u === '×') return `${num(Math.round(v * 100))}%`
  if (s?.u === '%') return `${roll(Math.round(v * 10) / 10)}%`
  return (Math.abs(v) >= 10_000 ? short(v) : num(Math.abs(v) >= 20 ? Math.round(v) : Math.round(v * 100) / 100)) + (s?.u ?? '')
}

export interface Effect { k: string; label: string; group: Group; a: string; b: string; good: boolean; delta: string; size: number }
const HEAD = new Set(['DPS', 'TotalEHP'])
/** Everything that moves, what matters most first. Damage and EHP have their own place and are left out unless asked for. */
export function effects(diff: Diff[], all = false): Effect[] {
  const has = new Set(diff.map(d => d.k))
  return diff.flatMap(({ k, a, b }) => {
    const s = STATS[k]
    if (!s || (!all && HEAD.has(k)) || (k === 'ManaCost' && has.has('ManaPerSecondCost'))) return []
    const d = b - a, rel = s.flat ? d / s.flat : k === 'EffectiveMovementSpeedMod' ? d : a === 0 ? Math.sign(d) : d / Math.abs(a)
    const from = show(k, a), to = show(k, b)
    if (from === to) return []
    const delta = s.u === '%' || k === 'EffectiveMovementSpeedMod' ? `${d > 0 ? '+' : '−'}${num(Math.abs(Math.round(d * (k === 'EffectiveMovementSpeedMod' ? 1000 : 10)) / 10))}${s.u === '%' ? ' punti' : '%'}` : a > 0 ? change((b / a - 1) * 100) : `${d > 0 ? '+' : '−'}${show(k, Math.abs(d))}`
    return [{ k, label: s.t, group: s.g, a: from, b: to, good: s.low ? d < 0 : d > 0, delta, size: Math.min(Math.abs(rel), 2) * s.w }]
  }).sort((x, y) => y.size - x.size)
}

const RES: Record<string, string> = { FireResist: 'fuoco', ColdResist: 'freddo', LightningResist: 'fulmine' }
const LACK: Record<string, string> = { LackStr: 'Forza', LackDex: 'Destrezza', LackInt: 'Intelligenza' }
const join = (l: string[]) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`)

/** What the build was short of and this change brings: resistances up to 75%, attributes to equip everything. */
export function brings(l: Diff[]): string {
  const up = l.filter(d => RES[d.k] && d.a < 75 && d.b > d.a), caps = up.filter(d => d.b >= 75), near = up.filter(d => d.b < 75), given = l.filter(d => LACK[d.k] && d.b < d.a)
  return [
    caps.length && `Porta al massimo la resistenza ${join(caps.map(d => RES[d.k]))}.`,
    near.length && `Alza la resistenza ${join(near.map(d => `${RES[d.k]} (${Math.round(d.a)}% → ${Math.round(d.b)}%)`))}.`,
    given.length && `Dà quello che manca per equipaggiare tutto: ${join(given.map(d => `${Math.ceil(d.a - d.b)} ${LACK[d.k]}`))}.`,
  ].filter(Boolean).join(' ')
}
/** One sentence: what this change is for and what it costs. */
export function verdict(c: Pick<Change, 'dps' | 'ehp' | 'diff' | 'problems'>): string {
  const up = c.dps > 1.5, tough = c.ehp > 1.5, weak = c.dps < -1.5, frail = c.ehp < -1.5
  const rest = effects(c.diff).filter(e => e.size > .12), good = rest.filter(e => e.good), bad = rest.filter(e => !e.good)
  const first = up && tough ? 'Più danno e più resistenza insieme.'
    : up && frail ? `Più danno, ma diventi più fragile (${change(c.ehp)}).`
      : weak && tough ? `Reggi di più, in cambio di danno (${change(c.dps)}).`
        : up ? 'È un aumento di danno: la sopravvivenza resta quasi uguale.'
          : tough ? 'È un aumento di sopravvivenza: il danno resta quasi uguale.'
            : weak && frail ? 'Perdi sia danno sia sopravvivenza.'
              : weak ? `Costa danno (${change(c.dps)}).` : frail ? `Ti rende più fragile (${change(c.ehp)}).`
                : good.length ? 'Danno e sopravvivenza cambiano poco: conta per il resto.' : 'Cambia poco.'
  const more: string[] = []
  const given = brings(c.diff), taken = c.diff.filter(d => LACK[d.k] && d.b > d.a)
  if (given) more.push(given)
  if (taken.length) more.push(`Dopo mancano ${join(taken.map(d => `${Math.ceil(d.b)} ${LACK[d.k]}`))} per equipaggiare tutto.`)
  const extra = good.filter(e => !RES[e.k] && !LACK[e.k] && !e.k.endsWith('OverCap') && !/MaximumHitTaken|DPS$/.test(e.k)).slice(0, 2)
  if (extra.length) more.push(`Migliora anche ${join(extra.map(e => `${lower(e.label)} (${e.a} → ${e.b})`))}.`)
  const cost = bad.filter(e => !LACK[e.k] && !e.k.endsWith('OverCap') && !/DPS$|MaximumHitTaken/.test(e.k)).slice(0, 2)
  if (cost.length) more.push(`Ci rimetti ${join(cost.map(e => `${lower(e.label)} (${e.a} → ${e.b})`))}.`)
  return [first, ...more].join(' ')
}

/** Why a single line is on the item. */
export function lineReason(l: LineValue): { text: string; tone: '' | 'up' | 'down' | 'need' | 'unknown' } {
  if (l.unknown) return { text: 'Path of Building non la calcola: valutala tu', tone: 'unknown' }
  if (l.asks === 'NotHit') return { text: 'vale solo se non ti hanno colpito da poco: non la conto', tone: 'unknown' }
  if (l.asks === 'Charm') return { text: 'vale solo nei pochi secondi in cui un charm è attivo: non la conto', tone: 'unknown' }
  const none = l.asks && l.asks !== 'crit' ? `la tua build non fa danno da ${{ Cold: 'freddo', Fire: 'fuoco', Lightning: 'fulmine', Chaos: 'caos', Physical: 'fisico' }[l.asks]}: non le serve` : l.asks && !l.dps ? 'la tua build non punta ai critici: quasi niente' : ''
  if (none) return { text: none, tone: 'unknown' }
  if (l.needed?.length) return { text: `serve: senza, ${join(l.needed)}`, tone: 'need' }
  const parts = [Math.abs(l.dps ?? 0) >= .3 && `${change(l.dps!)} danno`, Math.abs(l.ehp ?? 0) >= .3 && `${change(l.ehp!)} sopravvivenza`].filter(Boolean) as string[]
  if (parts.length < 2) for (const e of effects(l.diff ?? []).filter(e => e.size > .08 && !/DPS$|MaximumHitTaken|EHP/.test(e.k)).slice(0, 2 - parts.length)) parts.push(`${lower(e.label)} ${e.delta}`)
  if (!parts.length) return { text: 'nessun effetto calcolabile', tone: '' }
  return { text: parts.join(', '), tone: (l.score ?? 0) >= 0 ? 'up' : 'down' }
}

const SLOT: Record<string, string> = { 'Weapon 1': 'Arma', 'Weapon 2': 'Seconda mano', Helmet: 'Elmo', 'Body Armour': 'Armatura', Gloves: 'Guanti', Boots: 'Stivali', Amulet: 'Amuleto', 'Ring 1': 'Anello 1', 'Ring 2': 'Anello 2', 'Ring 3': 'Anello 3', Belt: 'Cintura' }
export function slotName(s: string, item?: { base: string } | null): string {
  const set = / Swap$/.test(s) ? ' (set II)' : /Set 3$/.test(s) ? ' (set III)' : '', slot = set ? s.replace(/ (Swap|Set 3)$/, '') : s
  if (slot === 'Weapon 2' && item && /Quiver/.test(item.base)) return `Faretra${set}`
  return (SLOT[slot] ?? (slot.startsWith('Jewel') ? 'Gioiello' : slot)) + set
}
/** The same in the middle of a sentence. */
/** Inside a sentence; ES stays ES. */
export const lower = (s: string) => s.replace(/\p{L}+/gu, w => (/^\p{Lu}{2,}$/u.test(w) ? w : w.toLowerCase()))
export const slotInText = (s: string, item?: { base: string } | null) => { const n = slotName(s, item); return n[0].toLowerCase() + n.slice(1) }
/** PoE 2: the name the game gives to a weapon set. */
export const setName = (n?: number) => ['', 'I', 'II', 'III'][n ?? 1]
/** Which of two items to keep; `c` is the build with the first in place of the second. */
export function winner(c: Pick<Change, 'dps' | 'ehp' | 'score'>, a: string, b: string): string {
  if (a === b) { a = 'il primo'; b = 'il secondo' }
  if (Math.abs(c.score) < .5) return 'Per questa build si equivalgono: prendi quello che costa meno.'
  const best = c.score > 0 ? a : b, even = c.dps * c.ehp < 0 && Math.min(Math.abs(c.dps), Math.abs(c.ehp)) > 1.5
  return `Per questa build è meglio ${best}${even ? ', ma è uno scambio tra danno e sopravvivenza: dipende da cosa ti serve' : ''}.`
}
/** What an item was judged with, though it comes without: "l'anoint e le rune". */
export const keptText = (kept?: string[]) => (Array.isArray(kept) && kept.length ? `Conto anche ${join(kept.map(k => (k === 'rune' ? 'le rune' : /^i/.test(k) ? `gli ${k}` : `l'${k}`)))} che hai ora: sul nuovo item vanno rimessi.` : '')
/** Rare targets have no name of their own. */
export const itemName = (i: { name: string; base: string }) => (i.name === 'BiS' || i.name === 'Obiettivo' ? i.base : i.name)
export const isGoal = (i: { name: string; rarity: string }) => i.rarity === 'RARE' && (i.name === 'BiS' || i.name === 'Obiettivo')

const WORD: [RegExp, RegExp][] = [[/fuoco/, /Fire Res|all Elemental Res/i], [/freddo/, /Cold Res|all Elemental Res/i], [/fulmine/, /Lightning Res|all Elemental Res/i], [/Str/, /Strength|all Attributes/i], [/Dex/, /Dexterity|all Attributes/i], [/Int/, /Intelligence|all Attributes/i], [/Spirit/, /Spirit/i]]
/** What to do after a step: how to mend what it breaks, otherwise the step that follows. */
export function afterStep(p: BuildPath, i: number): string {
  const s = p.steps[i], next = p.steps[i + 1]
  const fix = s.problems.flatMap(text => {
    const re = WORD.find(([w]) => w.test(text))?.[1]
    const by = re && p.steps.slice(i + 1).find(x => x.item.lines.some(l => re.test(l)))
    return by ? [`${text}: lo rimettono a posto ${slotInText(by.slot, by.item)} (passo ${p.steps.indexOf(by) + 1})`] : [`${text}: ti serve da un altro pezzo, prima di metterlo`]
  })
  if (s.together && next && s.together === next.slot) return `Da solo non conviene: ${s.onlyRunes ? 'fallo' : 'compralo'} insieme al passo ${i + 2} (${slotInText(next.slot, next.item)}).${fix.length ? ` Nel frattempo ${fix.join('; ')}.` : ''}`
  if (fix.length) return `Attenzione a ${fix.join('; ')}.`
  return next ? `Poi passa a ${slotInText(next.slot, next.item)}: ${itemName(next.item)}.` : 'È l\'ultimo pezzo: da qui in poi conviene un livello di spesa più alto, oppure albero e gemme.'
}
/** The same for a change seen on its own, looking for the missing stat in the target gear. */
export function mend(problems: string[], target: Target | null | undefined, slot: string): string {
  if (!problems.length) return ''
  return problems.map(text => {
    const re = WORD.find(([w]) => w.test(text))?.[1]
    const by = re && target ? target.items.filter(i => i.slot !== slot && !i.own && i.item.lines.some(l => re.test(l))).slice(0, 2) : []
    return `${text}${by.length ? `: nel BiS arriva da ${join(by.map(i => slotInText(i.slot, i.item)))}` : ': da recuperare con un altro pezzo'}`
  }).join('; ')
}

const ASKS: Record<keyof Asks, [string, string]> = { Str: ['Forza', 'Str'], Dex: ['Destrezza', 'Dex'], Int: ['Intelligenza', 'Int'] }
const asked = (a: Asks | undefined) => (Object.entries(a ?? {}) as [keyof Asks, number][])
/** "67 Str, 67 Dex", like the game writes it. */
export const requires = (i: BuildItem) => [i.level > 1 && `livello ${i.level}`, ...asked(i.asks).map(([k, n]) => `${n} ${ASKS[k][1]}`)].filter(Boolean).join(', ')
/** Where the attributes an item asks for come from, once the target is on. */
export function wearing(i: BuildItem, target: Target | null | undefined, slot: string): string {
  return asked(i.asks).map(([k, n]) => {
    const have = target?.attributes?.[k]
    if (!have) return ''
    const [name, word] = ASKS[k]
    if (have.own >= n) return `Chiede ${n} ${name}: ne hai ${Math.floor(have.own)} anche senza equipaggiamento.`
    const re = WORD.find(([w]) => w.test(word))![1], by = target!.items.filter(x => x.slot !== slot && x.item.lines.some(l => re.test(l)))
    return `Chiede ${n} ${name}: senza equipaggiamento ne hai ${Math.floor(have.own)}, il resto arriva da ${by.length ? join(by.map(x => slotInText(x.slot, x.item))) : 'altri pezzi'}.`
  }).filter(Boolean).join(' ')
}
/** What a piece makes worse than leaving the slot empty: "vita (1.338 → 1.083) e energy shield (…)". */
export const drawbacks = (l: Diff[] | undefined, figures = true) => join(effects(l ?? [], true).filter(e => !e.good).slice(0, 4).map(e => lower(e.label) + (figures ? ` (${e.a} → ${e.b})` : '')))
/** The attributes still missing to wear something, among what it leaves short. */
export const unwearable = (problems: string[]) => problems.filter(p => /\b(Str|Dex|Int)\b/.test(p)).join(', ')

/** How much of a target piece's job the worn item already does, 0 to 1. */
export const progress = (i: Target['items'][number]) => (i.own ? 1 : i.mine === undefined || !i.empty ? null : Math.min(1, Math.max(0, 1 - i.mine / i.empty)))

const spirit = (groups: BuildSummary['groups']) => {
  const list = groups.flatMap(g => (g.on ? g.gems.filter(x => x.on && x.spirit) : [])).sort((a, b) => b.spirit! - a.spirit!)
  return list.length ? `: ${join(list.map(x => `${x.name} ${Math.round(x.spirit!)}`))}` : ''
}
export interface Weak { /** the same trouble, whatever the figures */ id: string; level: 'down' | 'warn' | 'muted'; title: string; text: string }
/** What becomes of a weak point with another set of gear on. */
export function weakThen(w: Weak, then: Weak[], what: string): { text: string; good: boolean } {
  const same = then.find(x => x.id === w.id)
  if (!same) return { text: `${what[0].toUpperCase()}${what.slice(1)} lo risolve.`, good: true }
  return { text: same.title === w.title ? `Resta anche con ${what}.` : `Con ${what}: ${same.title.replace(/^(?!Spirit)./, x => x.toLowerCase())}.`, good: false }
}
/** Where the build is thin, worst first. Rules of thumb, not Path of Building's opinion. */
export function weaknesses(p: Profile, groups: BuildSummary['groups'] = []): Weak[] {
  const out: Weak[] = []
  for (const [k, n] of Object.entries(RES)) if (p[k] < 75) out.push({ id: k, level: 'down', title: `Resistenza ${n} a ${p[k]}%`, text: `Mancano ${75 - p[k]} punti al 75%: è la prima cosa da sistemare.` })
  for (const [k, n] of [['LackStr', 'Forza'], ['LackDex', 'Destrezza'], ['LackInt', 'Intelligenza']]) if (p[k] > 0) out.push({ id: k, level: 'down', title: `Mancano ${Math.ceil(p[k])} ${n}`, text: 'Qualche pezzo o gemma non si può usare.' })
  const elem = Math.min(p.FireMaximumHitTaken, p.ColdMaximumHitTaken, p.LightningMaximumHitTaken)
  if (p.PhysicalMaximumHitTaken < elem * .5) out.push({ id: 'phys', level: 'warn', title: `Un colpo fisico da ${short(p.PhysicalMaximumHitTaken)} ti uccide`, text: `Contro gli elementi reggi ${short(elem)}. Aiutano più vita o ES, armatura, o danno fisico preso come altro elemento.` })
  if (!p.immune && p.ChaosResist < 30) out.push({ id: 'chaos', level: p.ChaosResist < 0 ? 'down' : 'warn', title: `Resistenza caos a ${p.ChaosResist}%`, text: `Il colpo di caos più grande che reggi è ${short(p.ChaosMaximumHitTaken)}. È la resistenza che si recupera più in fretta.` })
  const net = p.ManaPerSecondCost - p.ManaRegenRecovery - p.ManaLeechGainRate
  if (p.ManaPerSecondCost > 0 && net > 0) out.push({ id: 'mana', level: p.Mana / net < 6 ? 'warn' : 'muted', title: `Il mana dura ${num(Math.round(p.Mana / net))} secondi di attacchi`, text: `Spendi ${show('ManaCost', p.ManaPerSecondCost)} al secondo e ne recuperi ${show('ManaCost', p.ManaRegenRecovery + p.ManaLeechGainRate)}, flask esclusa.${p.Mana / net < 6 ? ' Aiutano rigenerazione e mana massimo su anelli, amuleto e cintura, o un support che costi meno.' : ''}` })
  const paid = p.LifePerSecondCost - p.LifeRegenRecovery - p.LifeLeechGainRate
  if (p.LifePerSecondCost > 0 && paid > 0) out.push({ id: 'paid', level: p.Life / paid < 10 ? 'warn' : 'muted', title: `Attaccando finisci la vita in ${num(Math.round(p.Life / paid))} secondi`, text: `Le abilità ti costano ${show('ManaCost', p.LifePerSecondCost)} vita al secondo e ne recuperi ${show('ManaCost', p.LifeRegenRecovery + p.LifeLeechGainRate)}, flask esclusa.` })
  if (p.EffectiveMovementSpeedMod < 1.2) out.push({ id: 'speed', level: 'warn', title: `Velocità di movimento ${show('EffectiveMovementSpeedMod', p.EffectiveMovementSpeedMod)}`, text: 'In mappa vale quanto una difesa: gli stivali arrivano a +30–35%.' })
  if (p.LackSpirit > 0) out.push({ id: 'spirit', level: 'muted', title: `Spirit: ${Math.round(p.LackSpirit)} oltre il disponibile`, text: `Path of Building conta accese tutte le abilità che riservano Spirit${spirit(groups)}. Quelle che in gioco tieni spente, spegnile anche qui dalla pagina Gemme: il danno e le difese saranno quelli veri.` })
  return out
}
export type { PathStep }
