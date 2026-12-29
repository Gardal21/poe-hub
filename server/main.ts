import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import type { AppState, Game, GameState } from '../shared/types.ts'
import { GAMES, HOUR, ROOT, currentLeague, dayOf, registry, saveRegistry, startOf } from './config.ts'
import { artFile } from './art.ts'
import { atlasChoice, atlasData, listAtlases, saveAtlas } from './atlas.ts'
import { addBuild, buildSummary, chooseVersion, convert, copyWith, deleteBuild, deleteUpgrade, editBuild, encode, listBuilds, listGear, listUpgrades, readGear, pobFiles, run, saveUpgrade, treeFrom } from './builds.ts'
import { craftBases } from './craft.ts'
import { methodsFor, planFor, playFor, poolFor } from './craftjobs.ts'
import { improve } from './improve.ts'
import { hubVersion } from './version.ts'
import { db } from './db.ts'
import { change, changedCode, diaryXml, editDiary, listDiary, restore } from './diary.ts'
import { checkEngine, engineInfo, newerEngine, update, updateEngine } from './engine.ts'
import { BadRequest, asGame } from './errors.ts'
import { forgetHoursSince, missing, runSync, sync } from './exchange.ts'
import { listStrategies, remove, saveSession, saveStrategy } from './farming.ts'
import { gameData, refreshGameData } from './gamedata.ts'
import { lang, say, setLang, spoken } from './lang.ts'
import { history, lastHour, leagueDiff, market } from './market.ts'
import { follow, followNodes, followPath, followSources, followWorth } from './follow.ts'
import { addRefs, deleteRef, refsState } from './refs.ts'
import { tradeFor } from './tradeids.ts'
import { readItems } from './readitem.ts'
import { findTarget, targetPath, targetState } from './targets.ts'
import { treeOf } from './tree.ts'

// uses the proxy named in the environment, if there is one: cloud sessions reach the network only through it
http.setGlobalProxyFromEnv?.()

const PORT = Number(process.env.PORT ?? 4790)
const DIST = path.join(ROOT, 'dist')

function state(): AppState {
  const versions = fs.existsSync(path.join(ROOT, 'vendor/versions.json')) ? JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor/versions.json'), 'utf8')) : {}
  const one = (g: Game): GameState => {
    const m = missing(g), d = gameData(g)
    return {
      config: registry[g], day: dayOf(currentLeague(g), Date.now() / 1000), lastHour: lastHour(g),
      hoursStored: (db.prepare('SELECT COUNT(*) AS n FROM hours WHERE game = ?').get(g) as { n: number }).n,
      hoursMissing: m.live.length + m.archive.length,
      gameData: d && { version: d.version, fetchedAt: d.fetchedAt },
      unknownLeagues: (db.prepare('SELECT * FROM unknown_leagues WHERE game = ? ORDER BY first_seen DESC').all(g) as { id: string; markets: number; first_seen: number }[])
        .map(u => ({ id: u.id, markets: u.markets, firstSeen: new Date(u.first_seen * 1000).toISOString() })),
      parser: versions[g === 'poe1' ? 'apt' : 'ee2'] ?? null,
      engine: engineInfo(g), engineNewer: newerEngine(g),
    }
  }
  return { lang: lang(), hub: hubVersion, policyCheckedOn: registry.policyCheckedOn, syncing: sync.running, syncError: sync.error, engineUpdate: update, games: { poe1: one('poe1'), poe2: one('poe2') } }
}

function addLeague(b: any) {
  const g = asGame(b.game), cfg = registry[g]
  const seen = state().games[g].unknownLeagues.find(u => u.id === b.id)
  if (!seen) throw new BadRequest('lega non trovata nei dati GGG')
  cfg.leagues.push({ id: seen.id, name: seen.id, patch: typeof b.patch === 'string' && b.patch.trim() ? b.patch.trim() : null, start: seen.firstSeen })
  cfg.leagues.sort((x, y) => startOf(x) - startOf(y))
  cfg.current = seen.id
  saveRegistry()
  forgetHoursSince(g, Date.parse(seen.firstSeen) / 1000)
  void runSync()
  return { ok: true }
}

type Handler = (q: URLSearchParams, body: any, signal: AbortSignal) => unknown
const routes: Record<string, Handler> = {
  'GET /api/state': state,
  'POST /api/lang': (_, b) => setLang(b?.lang),
  'GET /api/market': q => market(asGame(q.get('game'))),
  'GET /api/history': q => history(asGame(q.get('game')), q.get('item') ?? ''),
  'GET /api/diff': q => leagueDiff(asGame(q.get('game'))),
  'GET /api/strategies': q => listStrategies(asGame(q.get('game'))),
  'POST /api/strategies': (_, b) => saveStrategy(b),
  'POST /api/strategies/delete': (_, b) => remove('strategies', b.id),
  'POST /api/sessions': (_, b) => saveSession(b, market(asGame(b.game)).divPrice),
  'POST /api/sessions/delete': (_, b) => remove('sessions', b.id),
  'GET /api/atlas': q => atlasData(asGame(q.get('game'))),
  'GET /api/atlas/choice': q => atlasChoice(asGame(q.get('game')), Number(q.get('node'))),
  'GET /api/atlas/saved': q => listAtlases(asGame(q.get('game'))),
  'POST /api/atlas/saved': (_, b) => saveAtlas(b),
  'POST /api/atlas/delete': (_, b) => remove('atlases', b.id),
  'POST /api/leagues': (_, b) => addLeague(b),
  'GET /api/pob-files': q => pobFiles(asGame(q.get('game'))),
  'GET /api/builds': q => listBuilds(asGame(q.get('game'))),
  'POST /api/builds': (_, b) => addBuild(b),
  'POST /api/builds/edit': (_, b) => editBuild(b),
  'POST /api/builds/delete': (_, b) => deleteBuild(b.id),
  'POST /api/builds/convert': (_, b) => convert(b.id),
  'POST /api/builds/version': (_, b) => chooseVersion(b),
  'POST /api/build/tree-from': (_, b) => treeFrom(b),
  'GET /api/build': q => buildSummary(q.get('id')),
  'POST /api/build/run': (_, b, signal) => run(b, signal),
  'POST /api/build/code': (_, b) => changedCode(b),
  'POST /api/build/copy': (_, b) => copyWith(b),
  'GET /api/refs': q => refsState(q.get('id')),
  'POST /api/refs': (_, b) => addRefs(b),
  'POST /api/refs/delete': (_, b) => deleteRef(b),
  'GET /api/follow/sources': q => followSources(q.get('id')),
  'POST /api/follow': (_, b) => follow(b),
  'POST /api/follow/worth': (_, b, signal) => followWorth(b, signal),
  'POST /api/follow/path': (_, b, signal) => followPath(b, signal),
  'POST /api/follow/nodes': (_, b, signal) => followNodes(b, signal),
  'GET /api/build/tree': q => treeOf(q.get('id')),
  'POST /api/build/change': (_, b) => change(b),
  'GET /api/target': q => targetState(q.get('id')),
  'POST /api/target': (_, b) => findTarget(b),
  'GET /api/target/path': (q, _, signal) => targetPath(q.get('id'), q.get('tier'), signal),
  'GET /api/diary': q => listDiary(q.get('id')),
  'GET /api/diary/code': q => ({ code: encode(diaryXml(q.get('id'))) }),
  'POST /api/diary': (_, b) => editDiary(b),
  'POST /api/diary/restore': (_, b) => restore(b),
  'GET /api/upgrades': q => listUpgrades(q.get('build')),
  'POST /api/upgrades': (_, b) => saveUpgrade(b),
  'POST /api/upgrades/delete': (_, b) => deleteUpgrade(b.id),
  'GET /api/craft/gear': q => listGear(q.get('build')),
  'POST /api/craft/gear': (_, b) => readGear(b),
  'GET /api/craft/bases': q => craftBases(asGame(q.get('game'))),
  'POST /api/craft/pool': (_, b) => poolFor(b),
  'POST /api/craft/plan': (_, b, signal) => planFor(b, signal),
  'POST /api/craft/methods': (_, b, signal) => methodsFor(b, signal),
  'POST /api/craft/improve': (_, b, signal) => improve(b, signal),
  'POST /api/craft/play': (_, b) => playFor(b),
  'POST /api/trade/mods': (_, b) => tradeFor(b),
  'POST /api/item/read': (_, b) => readItems(b),
  'POST /api/engine/update': (_, b) => { updateEngine(asGame(b?.game), typeof b.folder === 'string' && b.folder.trim() ? b.folder : undefined); return { ok: true } },
  'POST /api/refresh': async () => { await Promise.all([refreshGameData(), checkEngine(true)]); void runSync(); return { ok: true } },
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.ndjson': 'text/plain; charset=utf-8', '.bin': 'application/octet-stream', '.svg': 'image/svg+xml', '.webp': 'image/webp',
}

function serveFile(url: string, res: http.ServerResponse) {
  // the pages in English are built apart, each language with its own files: the rest is the same for both
  const name = url === '/' ? 'index.html' : decodeURIComponent(url)
  const file = [path.join(DIST, 'en', name), path.join(DIST, name)].slice(url === '/' && lang() === 'it' ? 1 : 0).find(f => f.startsWith(DIST + path.sep) && fs.existsSync(f) && fs.statSync(f).isFile())
  if (!file) return res.writeHead(404).end('Non trovato')
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': url.startsWith('/assets/') ? 'max-age=31536000, immutable' : 'no-cache' })
  fs.createReadStream(file).pipe(res)
}

const server = http.createServer(async (req, res) => {
  const json = (status: number, body: unknown, own = false) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(spoken(body, own)))
  try {
    // Only this computer: rejects other sites resolving their own name to 127.0.0.1
    if (!['localhost', '127.0.0.1'].includes((req.headers.host ?? '').split(':')[0])) return json(403, { error: 'host non consentito' })
    const url = new URL(req.url!, 'http://localhost')
    if (req.method === 'GET' && url.pathname === '/art') {
      const file = await artFile(asGame(url.searchParams.get('game')), url.searchParams.get('name') ?? '')
      if (!file) return res.writeHead(404, { 'cache-control': 'max-age=3600' }).end()
      res.writeHead(200, { 'content-type': 'image/webp', 'cache-control': 'max-age=2592000' })
      return void fs.createReadStream(file).pipe(res)
    }
    const route = routes[`${req.method} ${url.pathname}`]
    if (!route) return req.method === 'GET' && !url.pathname.startsWith('/api/') ? serveFile(url.pathname, res) : json(404, { error: 'non trovato' })
    let body: unknown
    if (req.method === 'POST') {
      // A JSON content type cannot be sent cross-site without a preflight, which this server never grants
      if (!req.headers['content-type']?.startsWith('application/json')) return json(415, { error: 'atteso JSON' })
      const chunks: Buffer[] = []
      for await (const c of req) chunks.push(c)
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw new BadRequest('JSON non valido') }
    }
    // a page that has moved on closes its request: work not yet started is dropped
    const gone = new AbortController()
    res.on('close', () => { if (!res.writableFinished) gone.abort() })
    json(200, await route(url.searchParams, body, gone.signal), /^\/api\/(builds|diary|strategies|sessions|atlas\/saved)$/.test(url.pathname))
  } catch (e) {
    if (!(e instanceof BadRequest)) console.error(e)
    json(e instanceof BadRequest ? 400 : 500, { error: (e as Error).message })
  }
})

server.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? say(`L'hub è già in esecuzione su http://localhost:${PORT}`) : e)
  process.exit(1)
})
server.listen(PORT, '127.0.0.1', () => {
  console.log(`PoE Hub: http://localhost:${PORT}`)
  const tick = () => { refreshGameData().catch(e => console.error(say('dati di gioco:'), e.message)); checkEngine().catch(e => console.error(say('versione di Path of Building:'), e.message)); void runSync() }
  tick()
  setInterval(tick, HOUR * 1000 / 4)
})
