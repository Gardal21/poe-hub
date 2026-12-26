import fs from 'node:fs'
import path from 'node:path'
import type { Game } from '../shared/types.ts'
import { DATA, GAMES, USER_AGENT } from './config.ts'

/** `art` is the path of the picture for each name shown in game. */
interface Slim { /** which way of reading the files it comes from */ made?: number; version: string; fetchedAt: string; items: Record<string, [name: string, cls: string]>; art?: Record<string, string> }

const file = (g: Game) => path.join(DATA, `${g}-items.json`)
const cache: Partial<Record<Game, Slim>> = {}
/** Grows when more is taken from the files: those read before are read again. */
const MADE = 2

export function gameData(g: Game): Slim | null {
  if (!cache[g] && fs.existsSync(file(g))) cache[g] = JSON.parse(fs.readFileSync(file(g), 'utf8'))
  return cache[g] ?? null
}

/** Downloads item names only when the published game version changed. */
export async function refreshGameData() {
  await Promise.all(GAMES.map(async g => {
    const base = `https://repoe-fork.github.io/${g === 'poe2' ? 'poe2/' : ''}`
    const get = async (f: string) => {
      const res = await fetch(base + f, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(60_000) })
      if (!res.ok) throw new Error(`${base}${f}: HTTP ${res.status}`)
      return res
    }
    const version = (await (await get('version.txt')).text()).trim()
    if (gameData(g)?.version === version && gameData(g)?.made === MADE) return
    const raw: Record<string, { name: string; item_class: string; visual_identity?: { dds_file?: string } }> = await (await get('base_items.min.json')).json()
    const art: Record<string, string> = {}
    const add = (name: string | undefined, file: string | undefined) => { if (name && /[^/]\.dds$/.test(file ?? '') && !art[name]) art[name] = file!.replace(/\.dds$/, '') }
    const uniques: Record<string, { name: string; is_alternate_art?: boolean; visual_identity?: { dds_file?: string } }> = await (await get('uniques.min.json')).json()
    for (const u of Object.values(uniques)) if (!u.is_alternate_art) add(u.name, u.visual_identity?.dds_file)
    if (g === 'poe2') {
      // in PoE 2 a gem shows the icon of its skill, not a stone
      const gems: Record<string, { base_item?: { display_name?: string }; icon_dds_file?: string }> = await (await get('skill_gems.min.json')).json()
      for (const s of Object.values(gems)) add(s.base_item?.display_name, s.icon_dds_file)
    }
    for (const i of Object.values(raw)) add(i.name, i.visual_identity?.dds_file)
    const items = Object.fromEntries(Object.entries(raw).map(([id, i]) => [id, [i.name, i.item_class] as [string, string]]))
    const next: Slim = { made: MADE, version, fetchedAt: new Date().toISOString(), items, art }
    fs.writeFileSync(file(g), JSON.stringify(next))
    cache[g] = next
  }))
}

const BY_NAME: [RegExp, string][] = [
  [/\bEssence\b/, 'Essenze'], [/\bScarab\b/, 'Scarab'], [/ Thread$/, 'Thread'], [/^(?!Sanguar).*\bOil$/, 'Oli'], [/Delirium Orb$/, 'Delirium'], [/\bCatalyst$/, 'Catalizzatori'],
  [/\bFossil$|\bResonator$/, 'Delve'], [/\bTattoo\b/, 'Tatuaggi'], [/\bOmen\b/, 'Presagi'], [/\bRune\b/, 'Rune'],
  [/^(?!Perfect ).+ Flux$/, 'Flux'], [/ Alloy$/, 'Alloy'], [/^(?:Raw Bloodstone|(?:Crimson|Sanguine|Sovereign) Iron|(?:Scarlet|Incurable|Undying) Hide|(?:Vermilion|Auric|Eternal) Gold|Sanguar (?:Oil|Resin|Thread)|Bloodvial of .+)$/, 'Forgemark'], [/\bLiquid (?!Verisium)\w+$/, 'Emozioni'],
  [/Splinter|Breachstone|Blessing/, 'Breach e schegge'], [/^Uncut /, 'Gemme grezze'], [/Soul Core/, 'Soul core'],
]
const BY_CLASS: Record<string, string> = {
  DivinationCard: 'Carte divinatorie', MapFragment: 'Frammenti', 'Support Skill Gem': 'Gemme di supporto', SoulCore: 'Rune e idoli',
  DelveStackableSocketableCurrency: 'Delve', VaultKey: 'Chiavi', PinnacleKeyStackable: 'Chiavi', Omen: 'Presagi',
}

export function describe(g: Game, id: string) {
  const [name, cls] = gameData(g)?.items[id] ?? []
  // items of past leagues can be gone from today's data: fall back to a readable id
  const label = name || id.split('/').pop()!.replace(/([a-z])([A-Z0-9])/g, '$1 $2')
  return { name: label, category: BY_NAME.find(([re]) => re.test(label))?.[1] ?? BY_CLASS[cls ?? ''] ?? 'Valuta' }
}
