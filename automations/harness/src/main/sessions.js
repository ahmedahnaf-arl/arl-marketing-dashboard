'use strict'

const { which, nowIso, killTree } = require('./util')

const TOOLS = {
  claude: { label: 'Claude Code' },
  codex: { label: 'Codex' },
  opencode: { label: 'OpenCode' },
}

function createSessions({ db, emit }) {
  const pty = require('node-pty')
  const live = new Map()

  function start({ project, tool, cols = 120, rows = 32, model = null }) {
    const bin = which(tool)
    if (!bin) {
      emit('term:error', { projectId: project.id, tool, message: `${tool} not found on PATH` })
      return null
    }
    const needsShell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin)
    if (live.has(project.id)) {
      const cur = live.get(project.id)
      return { sessionId: cur.sessionId, projectId: project.id, tool: cur.tool }
    }
    const args = []
    if (model && (tool === 'claude' || tool === 'opencode')) args.push('--model', model)
    const cmd = [bin, ...args].join(' ')
    const ins = db.prepare(`INSERT INTO sessions (project_id, tool, mode, command, cwd, started_at, status) VALUES (?,?,?,?,?,?,?)`)
      .run(project.id, tool, 'pty', cmd, project.workspace_dir, nowIso(), 'running')
    const sessionId = ins.lastInsertRowid
    const p = pty.spawn(bin, args, {
      name: 'xterm-256color',
      cols,
      rows,
      cwd: project.workspace_dir,
      env: { ...process.env, TERM: 'xterm-256color' },
      windowsHide: true,
      shell: needsShell,
    })
    try {
      db.prepare(`UPDATE sessions SET pid = ?, pgid = ? WHERE id = ?`).run(p.pid, p.pid, sessionId)
    } catch {}
    const rec = { sessionId, projectId: project.id, tool, pty: p, buffered: 0, closed: false }
    live.set(project.id, rec)
    emit('term:start', { sessionId, projectId: project.id, tool })
    emit('activities', { kind: 'term', message: `Live session started: ${tool} in ${project.name}` })
    p.onData((data) => {
      if (rec.closed) return
      rec.buffered += data.length
      emit('term:data', { sessionId, projectId: project.id, data })
      if (rec.buffered > 2000) {
        db.prepare(`INSERT INTO events (session_id, ts, kind, data) VALUES (?,?,?,?)`).run(sessionId, nowIso(), 'out', data.slice(-2000))
        rec.buffered = 0
      }
    })
    p.onExit(({ exitCode }) => {
      if (rec.closed) return
      rec.closed = true
      db.prepare(`UPDATE sessions SET ended_at=?, status=?, exit_code=?, pid=NULL, pgid=NULL WHERE id=?`).run(nowIso(), 'ended', exitCode, sessionId)
      live.delete(project.id)
      emit('term:exit', { sessionId, projectId: project.id, exitCode })
      emit('activities', { kind: 'term', message: `Live session ended: ${tool} in ${project.name}` })
    })
    return { sessionId, projectId: project.id, tool }
  }

  function write(projectId, data) {
    const rec = live.get(projectId)
    if (rec && !rec.closed) {
      rec.pty.write(data)
      return true
    }
    return false
  }

  function resize(projectId, cols, rows) {
    const rec = live.get(projectId)
    if (rec && !rec.closed) {
      try { rec.pty.resize(Math.max(2, cols), Math.max(2, rows)) } catch {}
    }
  }

  function kill(projectId) {
    const rec = live.get(projectId)
    if (rec && !rec.closed) {
      const pid = rec.pty && rec.pty.pid
      try { rec.pty.kill() } catch {}
      if (pid) {
        try { killTree(pid, 'SIGKILL') } catch {}
        setTimeout(() => { try { killTree(pid, 'SIGKILL') } catch {} }, 1500)
      }
      return true
    }
    return false
  }

  function list() {
    return [...live.values()].filter((r) => !r.closed).map((r) => ({ sessionId: r.sessionId, projectId: r.projectId, tool: r.tool }))
  }

  function killAll() {
    let n = 0
    for (const rec of live.values()) {
      if (!rec.closed) {
        try { rec.pty.kill() } catch {}
        if (rec.pty.pid) {
          try { process.kill(-rec.pty.pid, 'SIGKILL') } catch { try { process.kill(rec.pty.pid, 'SIGKILL') } catch {} }
        }
        n++
      }
    }
    const rows = db.prepare(`SELECT id, pid FROM sessions WHERE status = 'running'`).all()
    for (const row of rows) {
      if (liveKeys().has(Number(row.id))) continue
      if (row.pid) {
        try { process.kill(-row.pid, 'SIGKILL') } catch { try { process.kill(row.pid, 'SIGKILL') } catch {} }
        n++
      }
      db.prepare(`UPDATE sessions SET ended_at=?, status='ended', pid=NULL, pgid=NULL WHERE id=?`).run(nowIso(), row.id)
    }
    return n
  }

  function liveKeys() {
    return new Set([...live.values()].filter((r) => !r.closed).map((r) => r.sessionId))
  }

  return { start, write, resize, kill, killAll, list }
}

module.exports = { createSessions, TOOLS }
