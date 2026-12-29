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
  /** the saved atlas tree it is played with */
  atlas: number | null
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
  /** a later version of Path of Building than the one installed */
  engineNewer: string | null
}
/** The version of the hub itself; `failed`: why the last updates did not come. */
export interface HubVersion { date: string; id: string; failed?: string }
/** The language of the hub: pages, answers of the server, notes of the calculation engine. */
export type Lang = 'it' | 'en'
export interface AppState { lang: Lang; hub: HubVersion | null; policyCheckedOn: string; syncing: boolean; syncError: string | null; engineUpdate: EngineUpdate; games: Record<Game, GameState> }

/** Download of Path of Building: the games waiting for it, the first of which is under way, the MB arrived or whether it is copied from the one on this computer, what went wrong the last time. */
export interface EngineUpdate { queue: Game[]; mb: number; copying: boolean; errors: Partial<Record<Game, string>> }

/** Path of Building release the calculations run on. */
export interface EngineInfo { version: string; commit: string; date: string; /** the folder of the Path of Building it was copied from */ from?: string }

export interface PobFile { file: string; name: string; modified: string }
/** What the player says about how the build is played, where the hub has guessed wrong. The part belongs to a skill: with another one it says nothing. */
export interface PlanWish { part?: number; skill?: string; crit?: boolean; style?: 'still' | 'moving' | 'melee' }
export interface BuildPrefs { locks: Record<string, boolean>; skip: string[]; plan?: PlanWish }
/** How the build deals its damage, as the engine reads it: every suggestion is judged by this. */
export interface BuildPlan {
  skill: string
  /** the part of the skill that is measured, among those it has; `auto` when the hub has chosen it */
  part?: number; parts?: { name: string; dps: number }[]; auto?: boolean
  area: boolean; melee: boolean; projectile: boolean; spell: boolean; minion: boolean; dot?: boolean; thirsty?: boolean
  /** not there when there is too little to tell */
  crit?: boolean; critAuto?: boolean; critWhy?: { nodes: number; points: number; now: number; gem?: string }
  style: 'still' | 'moving' | 'melee' | 'minion'; styleAuto: string; /** the support that gives it away */ styleWhy?: string
  damage: { type: string; share: number }[]
  /** what has to happen for the damage to be there */
  needs: { what: 'detonator'; ok: boolean; by: { skill?: string; slot?: string; node?: string; idle?: boolean; /** gear that sets the ground on fire, thanks to a charm or by itself */ item?: string; charm?: string; text?: string }[] }[]
  /** unique items worn for the skill they give */
  pieces: { slot: string; item: string; skill: string; why: 'detonator' | 'ground' | 'copies' | 'skill'; /** worn in the weapon set the main skill does not use */ other?: boolean }[]
  /** what Path of Building counts and this build never gets: a line of an item, or a state of the enemy ticked in the configuration */
  ignored: { slot?: string; item?: string; line?: string; state?: string; asks: string }[]
}
/** What a gem does at its level. */
export interface GemText { parts: { name?: string; damage?: number; lines: string[] }[]; level?: number; cost?: string; reserves?: string; cooldown?: number; multiplier?: number }
export interface BuildEntry { id: number; name: string; fromPob: boolean; group: number | null; active: boolean; prefs: BuildPrefs }

/** One of the trees, sets of gear, of gems or of options a build carries. */
export interface Version { id: number; name: string; /** points spent on a tree, and the league it was made for */ nodes?: number; tree?: string; /** a set of gear or gems with nothing in it */ empty?: boolean }
export interface Versions { tree: Version[]; items: Version[]; gems: Version[]; options: Version[]; now: { tree: number; items: number; gems: number; options: number }; /** what is in use but is not the one made for this tree */ apart?: ('items' | 'gems' | 'options')[] }

/** `price`: what a unique item asks for in exchange, that no figure shows. */
/** A line of an item for a trade search: `lo` and `hi` are the same line at its lowest and highest roll, `pick` one that not every copy of a unique has. */
export interface TradeLine { text: string; lo?: string; hi?: string; kind?: string; pick?: boolean }
/** The same line as the trade site knows it: more than one id when it could be any of them. `lo` and `hi`: worst and best value it can have. */
export interface TradeMod { ids: string[]; text: string; value?: number; lo?: number; hi?: number; pick?: boolean; /** implicit or enchant */ base?: boolean }
export interface BuildItem { name: string; /** the attributes it takes to wear it */ asks?: Asks; price?: string; base: string; rarity: string; level: number; ilvl?: number; lines: string[]; runes?: string[]; trade?: TradeLine[]; gear?: 'weapon' | 'armour' | 'other'; /** what a charm gives all the time, with the body armour worn */ always?: string[] }
export type Asks = { Str?: number; Dex?: number; Int?: number }
/** Path of Building's results by their own name: DPS, TotalEHP, Life, FireResist... */
export type Profile = Record<string, number>
export interface WornGem { name: string; level: number; quality: number; support: boolean; on: boolean; /** Spirit it reserves */ spirit?: number; about?: string; color?: number; text?: GemText
  /** what an active skill is there for */
  role?: 'main' | 'detonator' | 'curse' | 'move' | 'meta' | 'minion' | 'guard' | 'warcry' | 'buff' | 'other' }
export interface BuildSummary {
  class: string; ascendancy: string; level: number; skill?: string; mainGroup: number; fullDps: boolean
  tree: string; latestTree: string
  /** points spent on the tree, and those the character has at this level with every quest done */
  passives: number; points: number
  /** Path of Building works out the level from the points spent */
  autoLevel?: boolean
  profile: Profile
  /** changes with the build */
  key: string
  /** only when there is something to choose from */
  versions?: Versions
  /** the tree is written with a gap: `nodes` are out of reach, and the node `by` would bring back so many of them */
  cut?: { nodes: number; by: string; back: number }
  nodes: { id: number; name: string; kind: string; ascendancy?: boolean; lines?: string[] }[]
  stats: { label: string; value: number | 'inf'; percent: boolean }[]
  slots: { slot: string; label: string; item?: BuildItem; /** PoE 2: in the weapon set the main skill does not use, which the figures leave out */ other?: boolean }[]
  groups: { index: number; slot?: string; on: boolean; source?: string; gems: WornGem[]; /** PoE 2: the weapon set it is kept to */ set?: number }[]
  /** PoE 2: the weapon set the main skill is used with */
  mainSet?: number
  plan?: BuildPlan
}
export interface Diff { k: string; a: number; b: number }
/**
 * Effect of one change on the whole build: dps and ehp in percent, life and es as amounts, `diff` everything that moves.
 * `score` is the overall worth in points close to a percent: resistances, attributes, Spirit and speed count too.
 */
export interface Change { dps: number; ehp: number; life: number; es: number; problems: string[]; score: number; diff: Diff[] }
/** What one line of an item brings: the build with it against the same item without it. */
export interface LineValue { text: string; unknown?: boolean; dps?: number; ehp?: number; score?: number; diff?: Diff[]; needed?: string[]; /** the build has no use for it: the damage it asks for, or "crit" */ asks?: string }
/** Something the build still lacks with an item on: `n` is how much. */
export interface Gap { k: string; n: number; text: string }
export interface SlotChange extends Change { slot: string; replaces?: string; /** taken from what is worn, to judge it as it will be worn */ kept?: string[]
  /** like the score, without counting what is missing: that is in `gaps` */
  strength: number; gaps?: Gap[]; gives?: LineValue[]; loses?: LineValue[] }
export interface UniqueResult extends Change { item: BuildItem; raw: string; owned: boolean; /** made for another kind of build */ others?: boolean; gives: LineValue[]; /** what it makes worse than an empty slot */ takes?: Diff[] }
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
  choices?: number; attribute?: string
  /** what is taken on the way, in order; and the lines that the figures leave out */
  steps?: { id: number; name: string; lines?: string[] }[]; unknown?: string[]; /** what the figures take for granted */ cost?: string }
export interface AnointResult extends TwoWay { id: number; name: string; lines: string[]; recipe: string[]; costDiv?: number | null }
export interface SupportResult extends TwoWay { name: string; replaces?: string; about?: string; color?: number; text?: GemText
  /** one of a kind, found or bought */
  lineage?: boolean
  /** what it costs to use it, and what it gives beyond the figures */
  cost?: string; good?: string
  /** how much of its bonus is left the way the build is played (0-1), and what Path of Building would say */
  share?: number; paper?: number
  /** measured from far away; or worth so much against an enemy on low life */
  far?: boolean; last?: number }
/** Good on paper and of no use to this build. */
export interface SkippedSupport { name: string; color?: number; dps: number; cost: string; about?: string; text?: GemText }

export type Tier = 'economico' | 'buono' | 'massimo'
/** The gear the build wants for a slot; `mine` and `empty` say how many points the worn item and an empty slot are behind it. */
export interface TargetItem {
  slot: string; item: BuildItem; raw: string; mods: RareMod[]; itemType: string; subType?: string; own?: boolean; runes?: boolean
  /** PoE 2: a piece already worn that goes to the other weapon set, what leaves that set for it, and the skills that asked for that */
  moved?: { from: string; reason?: string; out?: string[]; lost?: { skill: string; asks: string[] }[] }
  /** what to look for in a rare for this slot */
  valuable?: { type: string; chosen: number; mods: ModWorth[] }
  /** what it makes worse than an empty slot */
  takes?: Diff[]
  mine?: number; empty?: number; others: { item: BuildItem; raw: string; behind: number }[]
}
export interface Target { items: TargetItem[]; kept: { slot: string; reason: string; item?: BuildItem }[]; profile: Profile; diff: Diff[]; score: number
  /** attributes some piece or gem asks for: those the character has with nothing on but what stays, those it needs anyway for its gems and kind of weapon, those asked and those in all */
  attributes?: Partial<Record<keyof Asks, { own: number; needed: number; asked: number; total: number }>> }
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
  /** what was worn here and goes to the other weapon set instead of being taken off */
  moves?: { slot: string; item: BuildItem; raw: string }
}
export interface BuildPath { steps: PathStep[]; has: string[]; rest: string[]; start: Profile; finish: Profile; diff: Diff[] }

/** Something to be compared with: a build pasted by the user, another one kept in the hub, or the other moments of the same one. */
export interface FollowSource { key: string; name: string; what: 'ref' | 'build' | 'self'; stages: number; /** only its summary was kept: the code has to be pasted again */ lost?: boolean }
/** One line of two pieces that differ: `mine` or `theirs` is missing where the line is not there. */
export interface LineGap { text: string; mine?: number; theirs?: number }
export interface FollowSlot {
  slot: string; mine?: BuildItem; theirs?: BuildItem; raw?: string; /** the kind of item theirs is */ type?: string
  /** the same unique, or the very same item */
  same: boolean
  /** in the weapon set the main skill does not use, or something the figures say nothing about */
  other?: boolean
  /** what the other build has more of, and what this one has that would be given up */
  gaps: LineGap[]
  /** their piece on this build, everything else as it is today */
  change?: Change | null
  /** a piece already worn, that the other build has in another slot */
  from?: string
  /** what the piece worn here does for the build, that would be lost with it; and what theirs does for the other one */
  holds?: BuildPlan['pieces'][number]; brings?: BuildPlan['pieces'][number]
}
export interface FollowGems { skill: string; role?: WornGem['role']; /** the group of this build with the same skill */ index?: number; main: boolean; theirs: WornGem[]; missing: WornGem[]; extra: WornGem[]; /** the same gem with another level */ levels: { name: string; mine: number; theirs: number }[] }
export interface Follow {
  source: FollowSource; versions?: Versions; /** nodes this build has taken, counted as those of the stages are */ nodes: number; /** how the moment was chosen, when it was not by the user */ by: 'level' | 'points' | 'next' | null
  /** the moment after this one, for who has reached it */
  later?: { tree: number; name: string }
  them: Pick<BuildSummary, 'class' | 'ascendancy' | 'level' | 'skill' | 'passives' | 'points' | 'profile' | 'tree'>
  /** the same skill and the same ascendancy: without them the comparison says less */
  sameSkill: boolean; sameClass: boolean; sameTree: boolean
  /** their tree was made for another league, and is seen on the new one: how many points were lost on the way */
  moved?: { from: string; lost: number }
  slots: FollowSlot[]; gems: FollowGems[]; /** skills of this build that the other one does not use */ spare: string[]
  tree: { value: string; take: BuildSummary['nodes']; leave: BuildSummary['nodes'] }
}
/** What each part of the other build would do here, and what all of them would. */
export interface FollowWorth {
  gear?: Change; gems?: Change; tree?: Change; all?: Change
  swaps: (Change & { name: string; replaces?: string })[]
  /** each piece of gear by itself */
  slots: Record<string, Change>
}

export interface TreeData {
  version: string
  nodes: TreeNode[]
  links: [number, number][]
}
export interface TreeNode {
  id: number; x: number; y: number; type: string; name: string; lines?: string[]; ascendancy?: string
  /** what the node asks to choose: the effect of a mastery, the attribute of a travel node, the variant of an ascendancy node */
  options?: { value: number | string; name: string; lines: string[] }[]
  /** PoE 2: can only be taken for a weapon set */
  weaponSet?: boolean
  /** atlas: what the nodes around are about */
  topic?: string
  /** atlas: taken without spending a point */
  free?: boolean
  /** atlas of PoE 2: asks for a choice that the data does not list, to be looked up when needed */
  asks?: boolean
}
/** One of the trees of the atlas: PoE 2 has one for the atlas and one for each league. */
export interface AtlasTree {
  id: string; name: string; start: number; points: number
  nodes: TreeNode[]; links: [number, number][]
  /** gateways: far apart, yet one leads to the other */
  jumps: [number, number][]
  regions: { x: number; y: number; name: string }[]
}
export interface AtlasData { trees: AtlasTree[]; source: string; readAt: string }
/** What a node of PoE 2 lets one choose, and what it asks for. */
export interface AtlasChoice { needs: string[]; options: NonNullable<TreeNode['options']>; source: string }
/** A tree kept by the user: the nodes in the order they were taken, and the choices made. */
export interface SavedAtlas { id: number; name: string; league: string; taken: number[]; picks: Record<string, number | string>; changedAt: string }

/** One change of the passive tree, as a click would do it. `attribute` is for the travel nodes on the way, `set` a weapon set. */
export interface TreeEdit { act: 'take' | 'drop' | 'choose' | 'ascend' | 'second' | 'clear' | 'import'; id?: number; value?: number | string; set?: number; attribute?: string }
/** The tree of a build after some changes that have not been saved. */
export interface TreeDraft {
  nodes: number[]
  /** the weapon set of the nodes taken for one */
  sets?: Record<string, number>
  /** nodes that are not what the tree says: a choice made, a tattoo, a timeless jewel */
  own?: Record<string, { name: string; lines: string[]; pick?: number | string }>
  /** nodes grown by cluster jewels */
  grown?: { nodes: TreeNode[]; links: [number, number][] }
  /** every point spent, ascendancy and both weapon sets included */
  spent: number; used: number; points: number; ascendancyUsed: number; ascendancyPoints: number; secondUsed?: number; setUsed?: number[]; setPoints?: number
  class: string; /** the node the class starts from */ start?: number; ascendancy: number; ascendancies: { id: number; name: string }[]; second: number; seconds: { id: number; name: string }[]
  /** what all the changes do together, and what the last one adds */
  total?: TwoWay; step?: TwoWay
  /** nodes of a tree just imported that this one does not have, and how many of them are on cluster jewels */
  lost?: number; lostGrown?: number
  /** nodes added to close the gaps of a tree just imported, with how many each one brought back */
  joined?: { name: string; nodes: number }[]
  /** changes that could not be done, by their place in the list */
  skipped?: number[]
}

export interface BuildState {
  level: number; skill?: string; tree: string; passives: number; profile: Profile
  items: Record<string, BuildItem>; gems: { name: string; level: number; quality: number }[][]; nodes: Record<string, string>; big?: string[]
}
export interface DiaryChange { kind: 'item' | 'gemme' | 'albero' | 'livello' | 'abilità'; slot?: string; from?: string; to?: string; rarity?: string; base?: string; lost?: string[]; got?: string[]; /** the notables among the nodes taken */ main?: string[] }
export interface DiaryEntry { id: number; at: string; kind: 'inizio' | 'modifica' | 'item' | 'gemme' | 'albero' | 'versione' | 'ripristino'; title: string; note: string; changes: DiaryChange[]; profile: Profile; level: number }
/** Somebody else's build, kept to learn what it wears. */
export interface RefItem { slot: string; item: BuildItem; raw: string }
export interface RefBuild {
  id: number; name: string; link: string; source: string; addedAt: string
  /** plays the same skill: only these count */
  alike: boolean
  ascendancy: string; level: number; skill?: string; dps: number; ehp: number; items: RefItem[]; gems: { name: string; support?: boolean; main?: boolean }[]
}
/** What a page of poe.ninja says about everybody who plays the build. `n` is null when the page does not tell how many they are. */
export interface Crowd { n: number | null; addedAt: string; uniques: number }
/** How often things are worn in a slot; `n` counts builds, `rare` is the share of rares. Uniques count the crowd as well, the rest only the codes. */
export interface SlotHabits {
  rare: number; uniques: { name: string; n: number; raw?: string; item?: BuildItem }[]; mods: { name: string; n: number }[]; types: { name: string; n: number }[]
}
/** `codes`: builds known piece by piece. `n`: those plus the crowd. */
export interface RefsState { refs: RefBuild[]; n: number; codes: number; crowd: Crowd | null; slots: Record<string, SlotHabits> }

/** Gems of a group as the user wants to try them. */
export interface GemPick { name: string; level: number; quality: number; on: boolean }
export interface TrialPart extends Change { slot?: string; group?: number; item?: BuildItem }
export interface TrialResult { total: Change; before: Profile; after: Profile; parts: TrialPart[] }
export interface GemInfo { name: string; support: boolean; color?: number; about?: string; level: number; tags?: string }

/**
 * An item read from a text copied anywhere, written again the way the game does. `price` is what the seller asks, in divine
 * orbs when the market knows the currency; `unknown` are the lines nobody could make sense of.
 */
export interface FoundItem { raw: string; name: string; base: string; rarity: string; price?: { text: string; div: number | null }; unknown: string[] }
export interface Compared { error?: string; item?: BuildItem; slots?: SlotChange[] }
export interface Upgrade { id: number; slot: string; name: string; raw: string; price: number | null; item?: BuildItem; change: SlotChange | null }

export interface CraftBase { name: string; type: string; subType?: string; level: number; implicit: string[]; quality: boolean }
export interface CraftPart { name: string; qty: number; price: number | null }
/** `guess`: nobody publishes a weight, the typical one of the page stands in. */
export interface CraftTier { level: number; affix: string; text: string[]; weight: number; guess?: boolean }
export interface CraftSeries {
  key: string; side: 'Prefix' | 'Suffix'; group: string; tags: string[]
  /** where it comes from; all but the last can be asked for */
  source: 'normal' | 'essence' | 'fossil' | 'veiled' | 'elevated' | 'alloy' | 'emotion' | 'desecrated' | 'bloodforged' | 'genesis'
  /** what gives it: the names of the essences, fossils or alloys, or the lord of the Abyss */
  by?: string[]
  /** best first; `above` are the ones that need a higher item level */
  tiers: CraftTier[]; above: CraftTier[]
  bench: { text: string; cost: CraftPart[] | null } | null
}
export interface CraftPool {
  list: CraftSeries[]
  bench: { side: 'Prefix' | 'Suffix'; text: string; cost: CraftPart[] | null }[]
  essences: { name: string; side: 'Prefix' | 'Suffix'; text: string; price: number | null }[]
  /** game: real weights; estimate: from `url`; equal: nothing known, every tier counts the same (`url` has no estimates yet). `tuned`: the patch whose changes were added to the estimates */
  weights: { kind: 'game' | 'estimate' | 'equal'; url?: string; tuned?: string }
  /** prefixes and suffixes of a rare */
  most: number
}
/** A wanted modifier: any tier from 1 to `tier`. */
export interface Want { key: string; tier: number }
/** `tier` counts from 1, 0 when it is not one of the base (crafted, or pasted and unknown). */
export interface CraftMod { key: string; side: 'Prefix' | 'Suffix'; group: string; tier: number; level: number; affix: string; text: string[]; fractured?: boolean; crafted?: boolean; /** unveiled in PoE 1, desecrated in PoE 2: an item has one at most */ special?: boolean }
export interface CraftItem { rarity: 0 | 1 | 2; mods: CraftMod[]; /** an influence was added to a base that had none */ influenced?: boolean; corrupted?: boolean }

/** An item one already has, to start a craft from. `kept`: put aside to be judged, not worn. `raw`: as Path of Building writes it. */
export interface GearItem { slot: string; kept?: boolean; item: BuildItem; raw: string; corrupted?: boolean; mirrored?: boolean; unique?: boolean; influences: string[]; mods: { text: string; side?: 'Prefix' | 'Suffix'; fractured?: boolean; crafted?: boolean; desecrated?: boolean }[] }

/** What a change to one item does to the build. `fixes`: what is wrong today and would no longer be. */
export type Gain = Pick<Change, 'dps' | 'ehp' | 'score' | 'problems' | 'diff'>
export interface ImproveStep {
  id: string
  /** the first four change the modifiers, and what they cost is up to the strategy: `add` in an empty place, `swap` for a weak one, `tier` the same one but better, `all` everything together */
  kind: 'add' | 'swap' | 'tier' | 'all' | 'quality' | 'catalyst' | 'runes' | 'reroll' | 'eldritch' | 'anoint' | 'bench'
  gain: Gain
  gives: { side?: 'Prefix' | 'Suffix'; text: string[]; tier?: number }[]
  /** what goes away, by its place among the modifiers of the item, or by name */
  takes: string[]
  /** for the strategy: what the item must have in the end */
  wants?: Want[]
  /** useful modifiers the strategy does not know how to make again: it may lose them */
  risks?: string[]
  parts?: CraftPart[]
  /** with the best values that can come out */
  best?: Gain
}
export type LineWorth = LineValue & { dps: number; ehp: number; score: number; diff: Diff[] }
/** What can be done to an item to make it better for a build. */
export interface Improve {
  slot: string; slots: string[]
  /** worn in the set of weapons the main skill does not use */
  idle?: boolean
  /** the item as it is now, against what is worn there today */
  now: { dps: number; ehp: number; score: number }
  /** what each modifier is worth to the build, in the order of the item */
  mods: LineWorth[]
  /** empty places: prefixes and suffixes */
  free: [number, number]
  steps: ImproveStep[]
  /** the piece of the target set, when it is better than this one as it is now */
  goal: { name: string; gain: Gain } | null
  divPrice: number | null
}

/** An item as the strategy sees it: `good` and `bad` are indexes of the wanted modifiers. */
export interface CraftState { rarity: 0 | 1 | 2; good: number[]; bad: number[]; prefixes: number; suffixes: number; fractured: (number | 'prefix' | 'suffix')[]; special: number | 'prefix' | 'suffix' | null; influenced: boolean; end?: 'done' | 'lost' }
export interface CraftStep {
  id: string; name: string; note?: string; parts: CraftPart[]; cost: number; uses: number
  /** why it is there, in the most common case */
  why?: CraftReason[]
  /** off the main road: only when something went wrong */
  repair: boolean
  /** items to make apart for each use */
  prepare?: { name: string; cost: number; ways: { name: string; uses: number }[] }[]
  /** chance to get closer to the goal, in the most common case */
  chance: number
  when: { state: CraftState; share: number }[]; others: number
  /** what comes out in the most common case, by the step it leads to; -1 is the finished item. `similar`: `state` is only the likeliest of several */
  then: { step: number; chance: number; state: CraftState; similar: boolean }[]
}
/** `safe`: chance of getting there without ever losing one of the good modifiers the item in hand has already */
export interface CraftRoute { id: string; name: string; safe?: number; cost: number; unlucky: number; actions: number; steps: CraftStep[]; buy: CraftPart[] }
/** `more`: the other strategies, to be asked for one by one. `manual`: what the exchange does not trade, with the price typed by the user. */
export interface CraftPlan { routes: CraftRoute[]; more: { id: string; name: string }[]; divPrice: number | null; manual: { name: string; price: number | null }[]; done: boolean }
/** Why a step is there. `block`: a full or locked side sends the new modifier to the other; `aim`: an omen or something like it; `order`: it prepares the next one; `risk`: left to chance; `sure`: nothing at stake */
export interface CraftReason { kind: 'block' | 'aim' | 'order' | 'risk' | 'sure'; text: string }
export interface MethodStep extends CraftWay {
  cost: number; uses: number
  /** the item in the most common case, the one in hand for the first step */
  state: CraftState
  /** chance that one of the missing modifiers comes out */
  hit: number
  why: CraftReason[]
  /** `lost`: a good modifier goes, one of `mods`; `stuck`: its place is taken for ever; `stop`: from there it is not worth going on */
  then: { kind: 'done' | 'step' | 'lost' | 'stuck' | 'stop'; step: number; chance: number; mods?: string[] }[]
}
/** A short way to change the item in hand. `chance`: of finishing with every good modifier still there; `cost`: what is spent on average, however it ends. */
export interface CraftMethod { id: string; chance: number; cost: number; tags: ('best' | 'sure' | 'cheap')[]; steps: MethodStep[]; buy: CraftPart[] }
/** `none`: why there is nothing to tell */
export interface CraftMethods { methods: CraftMethod[]; /** crafted modifiers to take off at the bench first */ before?: string[]; none?: 'done' | 'stuck' | 'long' | 'none'; divPrice: number | null; manual: CraftPlan['manual'] }
export interface CraftWay {
  id: string; family: string; label: string; parts: CraftPart[]; note?: string; /** what the items made apart cost on average */ apart?: number
  /** on the bench: why the item as it is now does not take it */
  off?: string
  /** chance of one more of the wanted modifiers, and of losing one that is already there */
  gain?: number; lose?: number
  /** what it costs on average to get to the end starting with this, then always choosing well; missing while the strategy is not known */
  total?: number
  /** its place among the actions possible now, from the most convenient: 1, 2, 3… Only with a goal */
  place?: number
}
export interface CraftAdvice { way: CraftWay; chance: number; left: number }
export interface CraftPlay {
  item: CraftItem; ways: CraftWay[]; advice: CraftAdvice | null; done: boolean
  /** what each action did, newest last */
  log: { name: string; added: string[]; removed: string[]; /** the options of each reveal */ offered?: string[][] }[]
  spent: CraftPart[]; used: number
}
