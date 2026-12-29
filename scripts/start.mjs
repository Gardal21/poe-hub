// What PoE Hub.exe and start.cmd run: gets the updates from GitHub, installs and builds only if something changed, then starts the hub.
// No step before the start may keep the hub from opening: without network it runs the version already here.
import { execFileSync, execSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

process.chdir(path.resolve(import.meta.dirname, '..'))
const url = `http://localhost:${process.env.PORT ?? 4790}`
const browse = () => { if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore' }) }

/** The language chosen in the hub, for the lines of this window. */
const english = await import('node:sqlite').then(({ DatabaseSync }) => {
  const db = new DatabaseSync(process.env.POE_HUB_DB ?? 'data/hub.db', { readOnly: true })
  try { return db.prepare("SELECT value FROM settings WHERE key = 'lang'").get()?.value === 'en' } finally { db.close() }
}).catch(() => false)
const say = (it, en) => (english ? en : it)
/** Started by PoE Hub.exe, which reads these lines. */
const launcher = !!process.env.HUB_LAUNCHER
if (launcher) console.log(english ? '[en]' : '[it]')
/** On Windows two programs reading from the same pipe stop each other: Git and npm get none. */
const input = launcher ? 'ignore' : 'inherit'

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: [input, 'pipe', 'pipe'], timeout: 120_000 }).trim()

function update() {
  if (!fs.existsSync('.git')) return console.log(say('Cartella non collegata a GitHub: niente aggiornamenti automatici.', 'Folder not linked to GitHub: no automatic updates.'))
  console.log(say('Cerco aggiornamenti...', 'Checking for updates...'))
  try {
    // fast-forward only: it never merges, and it stops rather than touch a file changed on this computer
    const before = git('rev-parse', 'HEAD')
    git('pull', '--ff-only', '--quiet')
    const n = Number(git('rev-list', '--count', `${before}..HEAD`))
    console.log(n ? say(`Scaricati ${n} aggiornamenti.`, `Downloaded ${n} updates.`) : say('Nessuna novità.', 'Nothing new.'))
  } catch (e) {
    const why = e.code === 'ENOENT' ? say('Git non è installato.', 'Git is not installed.') : e.stderr?.trim() || e.message
    // the page says it too: this window is easily missed
    process.env.HUB_UPDATE_FAILED = why.slice(0, 400)
    console.log(`${say('Aggiornamento non riuscito, avvio la versione che hai.', 'Update failed, starting the version you have.')}\n${why}\n`)
  }
}

const time = f => fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0
const newest = f => (fs.statSync(f).isDirectory() ? Math.max(...fs.readdirSync(f, { recursive: true }).map(x => time(path.join(f, x)))) : time(f))
/** Runs a command when what it makes is missing or older than what it is made from. */
function refresh(made, from, command) {
  if (time(made) >= Math.max(...from.map(newest))) return
  const had = fs.existsSync(made)
  try { execSync(command, { stdio: [input, 'inherit', 'inherit'] }) } catch {
    console.log(say(`"${command}" non riuscito.`, `"${command}" failed.`))
    if (!had || !fs.existsSync(made)) process.exit(1)
  }
}

// a second double click: the hub is in use, leave its files alone
if (await fetch(url, { signal: AbortSignal.timeout(2000) }).then(() => true, () => false)) {
  console.log(say(`L'hub è già in esecuzione su ${url}`, `The hub is already running at ${url}`))
  browse()
} else {
  update()
  refresh('node_modules/.package-lock.json', ['package-lock.json'], 'npm ci --no-fund --no-audit')
  await import('./exe.mjs')
  if (!launcher && fs.existsSync('PoE Hub.exe')) console.log(say('Senza questa finestra: apri «PoE Hub.exe», in questa cartella.', 'Without this window: open “PoE Hub.exe”, in this folder.'))
  // the pages in English are the last ones built
  refresh('dist/en/index.html', ['src', 'shared', 'lang', 'public', 'vendor', 'index.html', 'vite.config.ts', 'package-lock.json'], 'npm run build')
  // the pipe closes with PoE Hub.exe, even when it is stopped by force
  if (launcher) process.stdin.on('end', () => process.exit()).resume()
  await import('../server/main.ts')
  browse()
}
