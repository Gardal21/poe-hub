export type Game = 'poe1' | 'poe2'

export interface League { id: string; name: string; patch: string | null; start: string }
export interface GameConfig {
  label: string
  current: string
  base: { id: string; label: string }
  refs: string[]
  leagues: League[]
}
export type Registry = { policyCheckedOn: string } & Record<Game, GameConfig>

/** Median move over the next 7 days, seen in past leagues at the same league day. */
export interface Outlook { leagues: number; base: number; div: number }

export interface MarketRow {
  id: string
  name: string
  category: string
  price: number
  priceDiv: number
  ch1: number | null
  ch7: number | null
  ch1Div: number | null
  ch7Div: number | null
  /** value traded per hour over the last day, in base currency */
  flow: number
  outlook: Outlook | null
}
export interface Market { league: League; day: number; divPrice: number | null; divCh1: number | null; updated: number | null; rows: MarketRow[] }

export interface HistoryPoint { day: number; base: number; div: number | null }
export interface HistorySeries { league: League; current: boolean; points: HistoryPoint[] }

export interface Named { id: string; name: string }
/** What the exchange trades now against the previous league. */
export interface LeagueDiff { previous: League | null; added: Named[]; gone: Named[] }

export interface Entry { kind: 'cost' | 'loot'; item: string | null; name: string; qty: number; unit: number }
export interface Session {
  id: number; strategyId: number; league: string; playedAt: string
  minutes: number; maps: number; entries: Entry[]; divPrice: number; note: string
  cost: number; loot: number
}
export interface Strategy {
  id: number; name: string; notes: string; link: string; checkedLeague: string; archived: boolean
  sessions: Session[]
}

export interface GameState {
  config: GameConfig
  day: number
  lastHour: number | null
  hoursStored: number
  hoursMissing: number
  gameData: { version: string; fetchedAt: string } | null
  /** public leagues present in the feed that leagues.json does not know yet */
  unknownLeagues: { id: string; markets: number; firstSeen: string }[]
  parser: { repo: string; commit: string; date: string } | null
  engine: EngineInfo | null
}
export interface AppState { policyCheckedOn: string; syncing: boolean; syncError: string | null; engineUpdate: { running: boolean; error: string | null }; games: Record<Game, GameState> }

/** Path of Building release the calculations run on. */
export interface EngineInfo { version: string; commit: string; date: string }

export interface PobFile { file: string; name: string; modified: string }
export interface BuildPrefs { locks: Record<string, boolean>; skip: string[] }
export interface BuildEntry { id: number; name: string; fromPob: boolean; weight: number; group: number | null; active: boolean; prefs: BuildPrefs }

export interface BuildItem { name: string; base: string; rarity: string; level: number; ilvl?: number; lines: string[]; runes?: string[] }
/** Path of Building's results by their own name: DPS, TotalEHP, Life, FireResist... */
export type Profile = Record<string, number>
export interface BuildSummary {
  class: string; ascendancy: string; level: number; skill?: string; mainGroup: number; fullDps: boolean
  tree: string; latestTree: string
  /** points spent on the tree, and those the character has at this level with every quest done */
  passives: number; points: number
  profile: Profile
  nodes: { id: number; name: string; kind: string; ascendancy?: boolean; lines?: string[] }[]
  stats: { label: string; value: number | 'inf'; percent: boolean }[]
  slots: { slot: string; label: string; item?: BuildItem }[]
  groups: { index: number; slot?: string; on: boolean; source?: string; gems: { name: string; level: number; quality: number; support: boolean; on: boolean; about?: string }[] }[]
}
export interface Diff { k: string; a: number; b: number }
/**
 * Effect of one change on the whole build: dps and ehp in percent, life and es as amounts, `diff` everything that moves.
 * `score` is the overall worth in points close to a percent: resistances, attributes, Spirit and speed count too.
 */
export interface Change { dps: number; ehp: number; life: number; es: number; problems: string[]; score: number; diff: Diff[] }
/** What one line of an item brings: the build with it against the same item without it. */
export interface LineValue { text: string; unknown?: boolean; dps?: number; ehp?: number; score?: number; diff?: Diff[]; needed?: string[] }
export interface SlotChange extends Change { slot: string; replaces?: string; gives?: LineValue[]; loses?: LineValue[] }
export interface UniqueResult extends Change { item: BuildItem; raw: string; owned: boolean; gives: LineValue[] }
export interface BaseChoice { name: string; type: string; subType?: string; level: number; score?: number }
/** A modifier or, when type is Rune, a rune. `key` is the one the crafting page uses. */
export interface RareMod { type: string; affix: string; lines: string[]; tier?: number; tiers?: number; level?: number; gain: number; key?: string }
/** A modifier worth having: `hash` is its number on the trade site and `roll` the middle value of the tier counted. */
export interface ModWorth { type: string; text: string; gain: number; tier: number; tiers: number; hash?: number; roll?: number }
export interface RareResult {
  base: string; ilvl: number; itemType: string; mods: RareMod[]
  /** what the modifiers do one by one; `chosen` is the sum for those picked */
  valuable: ModWorth[]; chosen: number
  result: Change; raw: string
}
/** `now`: the same change on the build as it is today, when the rest was measured with the target gear on */
export interface TwoWay extends Change { now?: Change | null }
export interface NodeResult extends TwoWay { id: number; path: number[]; name: string; kind: string; points: number; lines: string[]
  /** PoE 2: how many nodes on the way give an attribute of choice, and the one counted */
  choices?: number; attribute?: string }
export interface AnointResult extends TwoWay { id: number; name: string; lines: string[]; recipe: string[]; costDiv?: number | null }
export interface SupportResult extends TwoWay { name: string; replaces?: string; about?: string }

export type Tier = 'economico' | 'buono' | 'massimo'
/** The gear the build wants for a slot; `mine` and `empty` say how many points the worn item and an empty slot are behind it. */
export interface TargetItem {
  slot: string; item: BuildItem; raw: string; mods: RareMod[]; itemType: string; subType?: string; own?: boolean; runes?: boolean
  /** what to look for in a rare for this slot */
  valuable?: { type: string; chosen: number; mods: ModWorth[] }
  mine?: number; empty?: number; others: { item: BuildItem; raw: string; behind: number }[]
}
export interface Target { items: TargetItem[]; kept: { slot: string; reason: string; item?: BuildItem }[]; profile: Profile; diff: Diff[]; score: number }
export interface TargetState {
  tiers: Partial<Record<Tier, Target & { madeAt: string; stale: boolean }>>
  /** uniques that usually cost a fortune */
  chase: string[]
  job: { progress: number; text: string; error: string | null; running: boolean } | null
}
/** `together` names another slot when the two changes only pay off as a pair. */
export interface PathStep extends Change {
  together?: string
  slot: string; item: BuildItem; raw: string; old?: BuildItem; onlyRunes: boolean
  gives: LineValue[]; loses?: LineValue[]; after: Profile
}
export interface BuildPath { steps: PathStep[]; has: string[]; rest: string[]; start: Profile; finish: Profile; diff: Diff[] }

export interface TreeData {
  version: string
  nodes: { id: number; x: number; y: number; type: string; name: string; lines?: string[]; ascendancy?: string }[]
  links: [number, number][]
}

export interface BuildState {
  level: number; skill?: string; tree: string; passives: number; profile: Profile
  items: Record<string, BuildItem>; gems: { name: string; level: number; quality: number }[][]; nodes: Record<string, string>; big?: string[]
}
export interface DiaryChange { kind: 'item' | 'gemme' | 'albero' | 'livello' | 'abilità'; slot?: string; from?: string; to?: string; rarity?: string; base?: string; lost?: string[]; got?: string[]; /** the notables among the nodes taken */ main?: string[] }
export interface DiaryEntry { id: number; at: string; kind: 'inizio' | 'modifica' | 'item' | 'gemme' | 'albero' | 'ripristino'; title: string; note: string; changes: DiaryChange[]; profile: Profile; level: number }
/** Somebody else's build, kept to learn what it wears. */
export interface RefItem { slot: string; item: BuildItem; raw: string }
export interface RefBuild {
  id: number; name: string; link: string; source: string; addedAt: string
  /** plays the same skill: only these count */
  alike: boolean
  ascendancy: string; level: number; skill?: string; dps: number; ehp: number; items: RefItem[]; gems: { name: string; support?: boolean; main?: boolean }[]
}
/** How often things are worn in a slot; `n` counts builds, `rare` is the share of rares. */
export interface SlotHabits {
  rare: number; uniques: { name: string; n: number; raw?: string; item?: BuildItem }[]; mods: { name: string; n: number }[]; types: { name: string; n: number }[]
}
export interface RefsState { refs: RefBuild[]; n: number; slots: Record<string, SlotHabits> }

/** Gems of a group as the user wants to try them. */
export interface GemPick { name: string; level: number; quality: number; on: boolean }
export interface TrialPart extends Change { slot?: string; group?: number; item?: BuildItem }
export interface TrialResult { total: Change; before: Profile; after: Profile; parts: TrialPart[] }
export interface GemInfo { name: string; support: boolean; color?: number; about?: string; level: number; tags?: string }

export interface Compared { error?: string; item?: BuildItem; slots?: SlotChange[] }
export interface Upgrade { id: number; slot: string; name: string; raw: string; price: number | null; item?: BuildItem; change: SlotChange | null }

export interface CraftBase { name: string; type: string; subType?: string; level: number; implicit: string[]; quality: boolean }
export interface CraftSeries {
  key: string; side: 'Prefix' | 'Suffix'; group: string
  /** share of all prefixes (or suffixes) that are of this kind */
  share: number
  tiers: { level: number; affix: string; text: string[] }[]
  bench: string | null
}
/** A wanted modifier: any tier from 1 to `tier`. */
export interface Want { key: string; tier: number }
export interface CraftMethod {
  name: string; detail: string; chance: number; tries: number
  /** attempts that are enough nine times out of ten */
  unlucky: number
  each: number | null; cost: number | null
  parts: { name: string; qty: number; price: number | null }[]
}
export interface OrbOdds { name: string; chance: number; each: number | null; perHit: number | null; sure: boolean; note: string }
export interface CraftPlan { methods: CraftMethod[]; orbs: OrbOdds[]; divPrice: number | null }
