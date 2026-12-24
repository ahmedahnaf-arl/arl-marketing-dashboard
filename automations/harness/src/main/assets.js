'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { walk, extKind, nowIso, watchTree } = require('./util')

const DOC_EXT = new Set(['.md', '.markdown', '.txt', '.json'])

function createAssets({ db, emit, assetsDir }) {
  const upsert = db.prepare(`
    INSERT INTO assets (path, name, kind, size, mtime, include_prompt, created_at)
    VALUES (?,?,?,?,?,1,?)
    ON CONFLICT(path) DO UPDATE SET name=excluded.name, kind=excluded.kind, size=excluded.size, mtime=excluded.mtime
  `)

  function cleanAll() {
    fs.mkdirSync(assetsDir, { recursive: true })
    const seen = new Set()
    for (const file of walk(assetsDir)) {
      seen.add(file)
      const stat = fs.statSync(file)
      upsert.run(file, path.basename(file), extKind(file), stat.size, Math.floor(stat.mtimeMs), nowIso())
    }
    for (const row of db.prepare(`SELECT id, path FROM assets`).all()) {
      if (!seen.has(row.path)) db.prepare(`DELETE FROM assets WHERE id=?`).run(row.id)
    }
  }

  function resolved() {
    return db.prepare(`
      SELECT a.*,
        (CASE WHEN a.include_prompt = 1 THEN (CASE
          WHEN lower(a.path) GLOB '*.md' OR lower(a.path) GLOB '*.txt' THEN 'doc'
          WHEN lower(a.path) GLOB '*.json' THEN 'doc'
          ELSE 'path' END) ELSE 'off' END) AS use_kind
      FROM assets a ORDER BY a.include_prompt DESC, a.name
    `).all()
  }

  function buildContext(maxChars = 16000) {
    const rows = resolved()
    const lines = [`# Brand asset library (${rows.length} files)`]
    let used = 0
    for (const r of rows) {
      if (used > maxChars) break
      if (r.use_kind === 'off') continue
      if (r.use_kind === 'path') {
        lines.push(`- ${r.name} (${path.join(assetsDir, r.name)})`)
      } else {
        lines.push(`\n## ${r.name}\n`)
        try {
          const content = fs.readFileSync(r.path, 'utf8')
          const slice = content.slice(0, maxChars - used)
          used += slice.length
          lines.push(slice)
        } catch {
          lines.push('(unreadable)')
        }
      }
    }
    return lines.join('\n')
  }

  watchTree(assetsDir, () => {
    cleanAll()
    emit('assets:changed', {})
    emit('activities', { kind: 'asset', message: 'Asset library rescan' })
  })

  cleanAll()

  return { buildContext, cleanAll, list: resolved, assetsDir }
}

module.exports = { createAssets, DOC_EXT }
