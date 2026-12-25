import { execFileSync } from 'node:child_process'
import type { HubVersion } from '../shared/types.ts'
import { ROOT } from './config.ts'

/** Which version of the hub is running: the last commit of the folder, read once at the start. Null outside Git. */
export const hubVersion: HubVersion | null = (() => {
  try {
    const [date, id] = execFileSync('git', ['log', '-1', '--format=%cI %h'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim().split(' ')
    // written by scripts/start.mjs when it could not get the last updates
    return date && id ? { date, id, ...(process.env.HUB_UPDATE_FAILED ? { failed: process.env.HUB_UPDATE_FAILED } : {}) } : null
  } catch { return null }
})()
