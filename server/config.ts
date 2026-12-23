import fs from 'node:fs'
import path from 'node:path'
import type { Game, League, Registry } from '../shared/types.ts'

export const ROOT = path.resolve(import.meta.dirname, '..')
export const DATA = path.join(ROOT, 'data')
export const GAMES: Game[] = ['poe1', 'poe2']
export const DIVINE = 'Metadata/Items/Currency/CurrencyModValues'
export const HOUR = 3600
export const DAY = 86400
export const USER_AGENT = 'poe-hub-local/0.1 (personal, non-commercial)'

const file = path.join(ROOT, 'leagues.json')
export const registry: Registry = JSON.parse(fs.readFileSync(file, 'utf8'))
export const saveRegistry = () => fs.writeFileSync(file, JSON.stringify(registry, null, 2) + '\n')

export const startOf = (l: League) => Date.parse(l.start) / 1000
export const currentLeague = (g: Game) => registry[g].leagues.find(l => l.id === registry[g].current)!
/** League day, counting launch day as day 1. */
export const dayOf = (l: League, hour: number) => Math.floor((hour - startOf(l)) / DAY) + 1
