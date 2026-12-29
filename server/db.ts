import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { DATA } from './config.ts'

export function openDb(file: string) {
  const db = new DatabaseSync(file)
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS series (id INTEGER PRIMARY KEY, game TEXT, league TEXT, item TEXT, UNIQUE (game, league, item));
    CREATE TABLE IF NOT EXISTS px (series INTEGER, hour INTEGER, qty REAL, val REAL, PRIMARY KEY (series, hour)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS hours (game TEXT, hour INTEGER, PRIMARY KEY (game, hour)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS unknown_leagues (game TEXT, id TEXT, markets INTEGER, first_seen INTEGER, PRIMARY KEY (game, id));
    CREATE TABLE IF NOT EXISTS strategies (
      id INTEGER PRIMARY KEY, game TEXT NOT NULL, name TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT '',
      checked_league TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY, strategy_id INTEGER NOT NULL REFERENCES strategies(id) ON DELETE CASCADE, league TEXT NOT NULL,
      played_at TEXT NOT NULL, minutes REAL NOT NULL, maps INTEGER NOT NULL DEFAULT 0, entries TEXT NOT NULL,
      div_price REAL NOT NULL, note TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS builds (
      id INTEGER PRIMARY KEY, game TEXT NOT NULL, name TEXT NOT NULL, file TEXT, xml TEXT, main_group INTEGER,
      weight REAL NOT NULL DEFAULT 0.5, active INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS upgrades (
      id INTEGER PRIMARY KEY, build_id INTEGER NOT NULL REFERENCES builds(id) ON DELETE CASCADE, slot TEXT NOT NULL,
      name TEXT NOT NULL, raw TEXT NOT NULL, price REAL);
    CREATE TABLE IF NOT EXISTS targets (
      build_id INTEGER NOT NULL REFERENCES builds(id) ON DELETE CASCADE, tier TEXT NOT NULL, made_at TEXT NOT NULL,
      core TEXT NOT NULL, result TEXT NOT NULL, PRIMARY KEY (build_id, tier));
    CREATE TABLE IF NOT EXISTS diary (
      id INTEGER PRIMARY KEY, build_id INTEGER NOT NULL REFERENCES builds(id) ON DELETE CASCADE, at TEXT NOT NULL, kind TEXT NOT NULL,
      title TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', state TEXT NOT NULL, changes TEXT NOT NULL, xml TEXT NOT NULL, key TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS refs (
      id INTEGER PRIMARY KEY, build_id INTEGER NOT NULL REFERENCES builds(id) ON DELETE CASCADE, name TEXT NOT NULL, link TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL, added_at TEXT NOT NULL, study TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS crowds (
      build_id INTEGER PRIMARY KEY REFERENCES builds(id) ON DELETE CASCADE, added_at TEXT NOT NULL, n INTEGER, uniques TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS atlases (
      id INTEGER PRIMARY KEY, game TEXT NOT NULL, name TEXT NOT NULL, league TEXT NOT NULL, taken TEXT NOT NULL, picks TEXT NOT NULL, changed_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS answers (key TEXT PRIMARY KEY, used INTEGER NOT NULL, value TEXT NOT NULL) WITHOUT ROWID;
  `)
  // added after the first version
  const has = (table: string, column: string) => (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some(c => c.name === column)
  if (!has('builds', 'prefs')) db.exec("ALTER TABLE builds ADD COLUMN prefs TEXT NOT NULL DEFAULT '{}'")
  // which tree, gear and gems to look at in a build that stays in a file of Path of Building
  if (!has('builds', 'versions')) db.exec('ALTER TABLE builds ADD COLUMN versions TEXT')
  // the whole build, to look at its other moments and put it beside the user's own
  if (!has('refs', 'xml')) db.exec('ALTER TABLE refs ADD COLUMN xml TEXT')
  if (!has('strategies', 'atlas_id')) db.exec('ALTER TABLE strategies ADD COLUMN atlas_id INTEGER REFERENCES atlases(id) ON DELETE SET NULL')
  return db
}

fs.mkdirSync(DATA, { recursive: true })
export const db = openDb(process.env.POE_HUB_DB ?? path.join(DATA, 'hub.db'))
