'use strict'

const path = require('node:path')
const fs = require('node:fs')
const Database = require('better-sqlite3')

function initDb(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true })
  const db = new Database(path.join(dataDir, 'harness.db'))
  db.pragma('journal_mode = WAL')
  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      workspace_dir TEXT NOT NULL,
      tool TEXT DEFAULT 'claude',
      created_at TEXT
    );
    CREATE TABLE IF NOT EXISTS ideas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT,
      title TEXT,
      url TEXT,
      guid TEXT UNIQUE,
      excerpt TEXT,
      content_md TEXT,
      tags TEXT,
      status TEXT DEFAULT 'new',
      created_at TEXT
    );
    CREATE TABLE IF NOT EXISTS briefs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER,
      idea_id INTEGER,
      title TEXT,
      content_md TEXT,
      status TEXT DEFAULT 'draft',
      created_at TEXT
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER,
      tool TEXT,
      mode TEXT,
      command TEXT,
      cwd TEXT,
      started_at TEXT,
      ended_at TEXT,
      status TEXT DEFAULT 'running',
      exit_code INTEGER
    );
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER,
      ts TEXT,
      kind TEXT,
      data TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_events_session ON events(session_id);
    CREATE TABLE IF NOT EXISTS outputs (      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER,
      rel_path TEXT,
      abs_path TEXT UNIQUE,
      kind TEXT,
      size INTEGER,
      mtime INTEGER,
      created_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_outputs_project ON outputs(project_id);
    CREATE TABLE IF NOT EXISTS assets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      path TEXT UNIQUE,
      name TEXT,
      kind TEXT,
      size INTEGER,
      mtime INTEGER,
      include_prompt INTEGER DEFAULT 1,
      created_at TEXT
    );
    CREATE TABLE IF NOT EXISTS activities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT,
      kind TEXT,
      message TEXT,
      meta TEXT
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT
    );
    CREATE TABLE IF NOT EXISTS memes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      niche TEXT,
      title TEXT,
      source_url TEXT,
      local_path TEXT,
      ext TEXT,
      size INTEGER,
      duration REAL,
      status TEXT DEFAULT 'new',
      error TEXT,
      created_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_memes_niche ON memes(niche);
    CREATE TABLE IF NOT EXISTS facebook_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER,
      page_name TEXT,
      page_id TEXT,
      token_enc TEXT,
      api_version TEXT DEFAULT 'v21.0',
      status TEXT DEFAULT 'unverified',
      verified_name TEXT,
      verified_at TEXT,
      updated_at TEXT
    );
  `)
  try {
    db.exec(`ALTER TABLE sessions ADD COLUMN pid INTEGER`)
  } catch {}
  try {
    db.exec(`ALTER TABLE sessions ADD COLUMN pgid INTEGER`)
  } catch {}
  try {
    db.exec(`ALTER TABLE sessions ADD COLUMN agent_id TEXT`)
  } catch {}
  try {
    db.exec(`ALTER TABLE memes ADD COLUMN post_id TEXT`)
  } catch {}
  try {
    db.exec(`ALTER TABLE memes ADD COLUMN permalink TEXT`)
  } catch {}
  try {
    db.exec(`ALTER TABLE memes ADD COLUMN published_at TEXT`)
  } catch {}
  try {
    db.exec(`ALTER TABLE memes ADD COLUMN render_path TEXT`)
  } catch {}
  return db
}

module.exports = { initDb }
