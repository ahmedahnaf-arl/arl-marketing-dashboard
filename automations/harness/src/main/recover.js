'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

function sanitize(cwd) {
  return String(cwd).replace(/[^A-Za-z0-9_.-]/g, '-')
}

function recoverAgentIds(db) {
  const root = path.join(os.homedir(), '.claude', 'projects')
  const rows = db.prepare(`SELECT s.id AS sid, s.started_at, p.workspace_dir
    FROM sessions s LEFT JOIN projects p ON p.id = s.project_id
    WHERE s.tool = 'claude' AND (s.agent_id IS NULL OR s.agent_id = '')`).all()
  if (!rows.length || !fs.existsSync(root)) return 0
  let fixed = 0
  for (const row of rows) {
    if (!row.workspace_dir) continue
    const dir = path.join(root, sanitize(row.workspace_dir))
    let files = []
    try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')) } catch { continue }
    const tRow = new Date(row.started_at).getTime()
    let best = null
    for (const f of files) {
      try {
        const st = fs.statSync(path.join(dir, f))
        const dist = Math.abs(st.mtimeMs - tRow)
        if (dist < 45 * 60 * 1000 && (!best || best.dist > dist)) best = { id: f.replace(/\.jsonl$/, ''), dist }
      } catch {}
    }
    if (best) {
      db.prepare(`UPDATE sessions SET agent_id = ? WHERE id = ?`).run(best.id, row.sid)
      fixed++
    }
  }
  return fixed
}

module.exports = { recoverAgentIds, sanitize }
