// What start.cmd runs: gets the updates from GitHub, installs and builds only if something changed, then starts the hub.
// No step before the start may keep the hub from opening: without network it runs the version already here.
import { execFileSync, execSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

process.chdir(path.resolve(import.meta.dirname, '..'))
const url = `http://localhost:${process.env.PORT ?? 4790}`
const browse = () => { if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore' }) }

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['inherit', 'pipe', 'pipe'], timeout: 120_000 }).trim()

function update() {
  if (!fs.existsSync('.git')) return console.log('Cartella non collegata a GitHub: niente aggiornamenti automatici.')
  console.log('Cerco aggiornamenti...')
  try {
    // fast-forward only: it never merges, and it stops rather than touch a file changed on this computer
    const before = git('rev-parse', 'HEAD')
    git('pull', '--ff-only', '--quiet')
    const n = Number(git('rev-list', '--count', `${before}..HEAD`))
    console.log(n ? `Scaricati ${n} aggiornamenti.` : 'Nessuna novità.')
  } catch (e) {
    const why = e.code === 'ENOENT' ? 'Git non è installato.' : e.stderr?.trim() || e.message
    // the page says it too: this window is easily missed
    process.env.HUB_UPDATE_FAILED = why.slice(0, 400)
    console.log(`Aggiornamento non riuscito, avvio la versione che hai.\n${why}\n`)
  }
}

const time = f => fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0
const newest = f => (fs.statSync(f).isDirectory() ? Math.max(...fs.readdirSync(f, { recursive: true }).map(x => time(path.join(f, x)))) : time(f))
/** Runs a command when what it makes is missing or older than what it is made from. */
function refresh(made, from, command) {
  if (time(made) >= Math.max(...from.map(newest))) return
  const had = fs.existsSync(made)
  try { execSync(command, { stdio: 'inherit' }) } catch {
    console.log(`"${command}" non riuscito.`)
    if (!had || !fs.existsSync(made)) process.exit(1)
  }
}

// a second double click: the hub is in use, leave its files alone
if (await fetch(url, { signal: AbortSignal.timeout(2000) }).then(() => true, () => false)) {
  console.log(`L'hub è già in esecuzione su ${url}`)
  browse()
} else {
  update()
  refresh('node_modules/.package-lock.json', ['package-lock.json'], 'npm ci --no-fund --no-audit')
  refresh('dist/index.html', ['src', 'shared', 'public', 'vendor', 'index.html', 'vite.config.ts', 'package-lock.json'], 'npm run build')
  await import('../server/main.ts')
  browse()
}
