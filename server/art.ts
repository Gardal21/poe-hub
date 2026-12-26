import fs from 'node:fs'
import path from 'node:path'
import type { Game } from '../shared/types.ts'
import { DATA, USER_AGENT } from './config.ts'
import { gameData } from './gamedata.ts'

const DIR = path.join(DATA, 'art')
const missing = new Map<string, number>()
const busy = new Map<string, Promise<string | null>>()

/**
 * Picture of an item or gem, by the name shown in game. The art belongs to Grinding Gear Games: it is fetched once
 * from RePoE, kept on this computer and used only here.
 */
export async function artFile(g: Game, name: string): Promise<string | null> {
  const art = gameData(g)?.art?.[name], own = await stored(g, art)
  // some new supports have no picture there yet: the plain stone of a support tells more than nothing
  return own ?? (g === 'poe2' && /Support\//.test(art ?? '') ? stored(g, BLANK) : null)
}
const BLANK = 'Art/2DArt/SkillIcons/Support/4k/BlankWhiteSupport'
async function stored(g: Game, art?: string): Promise<string | null> {
  if (!art || !/^[\w /'&.,-]+$/.test(art) || art.includes('..')) return null
  const file = path.join(DIR, g, `${art}.webp`)
  if (!file.startsWith(DIR + path.sep)) return null
  if (fs.existsSync(file)) return file
  if ((missing.get(file) ?? 0) > Date.now()) return null
  if (!busy.has(file)) busy.set(file, fetchArt(g, art, file).finally(() => busy.delete(file)))
  return busy.get(file)!
}

async function fetchArt(g: Game, art: string, file: string) {
  try {
    const res = await fetch(`https://repoe-fork.github.io/${g === 'poe2' ? 'poe2/' : ''}${art.split('/').map(encodeURIComponent).join('/')}.webp`, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(15_000) })
    if (!res.ok || !res.headers.get('content-type')?.startsWith('image/')) throw new Error(String(res.status))
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()))
    return file
  } catch {
    missing.set(file, Date.now() + 6 * 3600_000) // do not ask again for a while
    return null
  }
}
