'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { which, nowIso, DATA_DIR, killTree, killPidSafe, isPidAlive } = require('./util')

function clean(s) {
  return String(s ?? '')
    .replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '')
    .replace(/[\u000e\u000f]/g, '')
    .replace(/\s+/g, ' ').trim()
}

function simplify(value) {
  if (value == null) return ''
  if (typeof value === 'string') return value
  try {
    const s = JSON.stringify(value)
    return s && s !== '{}' ? s : ''
  } catch {
    return String(value)
  }
}

function toolSnip(input) {
  if (input == null) return ''
  if (typeof input === 'string') return clean(input).slice(0, 260)
  const o = input
  const key = o.command || o.file_path || o.url || o.pattern || o.query || o.path || o.description || o.prompt
  if (key) return clean(key).slice(0, 260)
  return clean(JSON.stringify(o)).slice(0, 260)
}

function isJson(s) {
  try { JSON.parse(s); return true } catch { return false }
}

function parseClaudeEvent(line) {
  let ev
  try { ev = JSON.parse(line) } catch { return null }
  if (!ev || !ev.type) return null
  const t = ev.type

  if (t === 'control_request') {
    const p = ev.payload || {}
    return [{
      kind: 'request',
      requestId: ev.request_id || '',
      action: ev.action || '',
      tool: p.tool_name || '',
      input: p.input,
      instructions: p.instructions || '',
    }]
  }

  if (t === 'assistant') {
    const blocks = (ev.message && ev.message.content) || []
    if (!Array.isArray(blocks) || !blocks.length) return null
    const acc = []
    for (const b of blocks) {
      if (b.type === 'text' && b.text) {
        acc.push({ kind: 'ai', text: clean(b.text) })
      } else if (b.type === 'thinking' || b.type === 'redacted_thinking') {
        const chars = (b.thinking && b.thinking.length) || 0
        acc.push({ kind: 'think', text: `· thinking (${Math.round(chars / 4)} tok)` })
      } else if (b.type === 'tool_use') {
        if (/^mcp__/.test(b.name || '')) {
          continue
        } else if (/AskUserQuestion/i.test(b.name || '')) {
          acc.push({ kind: 'request', requestId: `q-${Date.now()}`, tool: 'AskUserQuestion', input: b.input })
        } else {
          const snip = toolSnip(b.input)
          acc.push({ kind: 'tool', text: `→ ${b.name}${snip ? ' — ' + snip : ''}` })
        }
      }
    }
    return acc.length ? acc : null
  }

  if (t === 'user') {
    const blocks = (ev.message && ev.message.content) || []
    if (!Array.isArray(blocks)) return null
    const acc = []
    for (const b of blocks) {
      if (b.type === 'tool_result') {
        const r = typeof b.content === 'string' ? b.content : simplify(b.content)
        acc.push({ kind: 'result', text: `← ${clean(r).slice(0, 260)}` })
      }
    }
    return acc.length ? acc : null
  }

  if (t === 'result') {
    const txt = clean(ev.result || '')
    return [{ kind: 'result', isFinal: true, text: (txt.slice(0, 3000) || `exit ${ev.is_error ? 'with error' : 'ok'}`) }]
  }

  if (t === 'file_change') {
    return [{ kind: 'file', text: `✎ ${ev.file_path || ''}` }]
  }

  if (t === 'system') {
    const sub = String(ev.subtype || '').toLowerCase()
    if (sub === 'init') {
      const tools = (ev.tools || []).map((x) => x.name || x).slice(0, 12).join(', ')
      return [{ kind: 'sys', text: `boot ${String(ev.session_id || '').slice(0, 8)} · ${ev.model || ''}${tools ? ' · tools: ' + tools : ''}`, agentId: ev.session_id || '' }]
    }
    return null
  }

  if (t === 'thinking_tokens') return null
  if (t === 'rate_limit_event') return null
  if (t === 'task_started') return [{ kind: 'sys', text: 'task started' }]
  if (t === 'task_notification' || t === 'notification') {
    const d = ev.data || {}
    const msg = clean(simplify(d.text || d.message || d).slice(0, 200))
    return msg ? [{ kind: 'sys', text: 'task: ' + msg }] : null
  }
  if (t === 'hook' || t === 'control_response' || t === 'stream') return null

  const leftover = clean(simplify(ev.data || ev).slice(0, 200))
  return leftover ? [{ kind: 'sys', text: leftover }] : null
}

function createRunner({ db, emit }) {
  const running = new Map()
  const pending = new Map()
  const alwaysAllow = new Map()

  function start({ project, tool, prompt, skipPerms = false, resume = null, model = null, continueChat = false, envExtra = null, cwd = null }) {
    // `cwd` lets a run execute in a folder that is not the project workspace —
    // Repo Launch runs Claude Code inside the user's own repo so the skill can
    // read the real code, while the project workspace stays the content home.
    const workDir = cwd || project.workspace_dir
    const bin = which(tool)
    if (!bin) {
      emit('autopilot:log', { sessionId: 'error', kind: 'sys', text: `${tool} not found on PATH` })
      emit('autopilot:done', { sessionId: 'error', code: 1 })
      return null
    }
    const needsShell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin)
    const isWin = process.platform === 'win32'

    const ins = db.prepare(`INSERT INTO sessions (project_id, tool, mode, command, cwd, started_at, status) VALUES (?,?,?,?,?,?,?)`)
      .run(project.id, tool, 'headless', bin, workDir, nowIso(), 'running')
    const sessionId = ins.lastInsertRowid

    let args
    let stdinPrompt = null
    let runDir = null
    if (tool === 'claude') {
      args = ['-p', '--output-format', 'stream-json', '--input-format', 'stream-json', '--verbose']
      if (model) args.push('--model', model)
      if (resume) args.push('--resume', resume)
      stdinPrompt = JSON.stringify({
        type: 'user',
        message: { role: 'user', content: [{ type: 'text', text: prompt }] },
      })
      if (skipPerms) {
        args.push('--dangerously-skip-permissions')
      } else {
        runDir = path.join(DATA_DIR, 'run', String(sessionId))
        fs.mkdirSync(runDir, { recursive: true })
        const asksDir = path.join(runDir, 'asks')
        fs.mkdirSync(asksDir, { recursive: true })
        const mcpFile = path.join(runDir, 'mcp.json')
        fs.writeFileSync(mcpFile, JSON.stringify({
          mcpServers: {
            harness: {
              command: 'node',
              args: [path.join(__dirname, 'mcp', 'harness-mcp.js'), '--dir', asksDir, '--sid', String(sessionId)],
              env: {},
            },
          },
        }))
        args.push(
          '--mcp-config', mcpFile,
          '--permission-prompt-tool', 'mcp__harness__harness_ask',
          '--strict-mcp-config',
        )
      }
    } else if (tool === 'codex') {
      args = ['exec', prompt]
      if (model) args = ['exec', prompt, '--model', model]
    } else {
      args = ['run', prompt]
      if (continueChat) args = ['run', prompt, '--continue']
      if (model) args.push('--model', model)
    }

    const child = spawn(bin, args, {
      cwd: workDir,
      env: { ...process.env, ...(envExtra || {}) },
      detached: !isWin,
      windowsHide: true,
      shell: needsShell,
      stdio: tool === 'claude' ? ['pipe', 'pipe', 'pipe'] : ['ignore', 'pipe', 'pipe'],
    })
    db.prepare(`UPDATE sessions SET pid = ?, pgid = ? WHERE id = ?`).run(child.pid, child.pid, sessionId)
    if (stdinPrompt) child.stdin.write(stdinPrompt + '\n')
    if (runDir) {
      const asksDir = path.join(runDir, 'asks')
      try {
        fs.watch(asksDir, (event, file) => {
          if (!file || !file.endsWith('.json') || file.endsWith('.answer.json')) return
          const askPath = path.join(asksDir, file)
          let ask
          try { ask = JSON.parse(fs.readFileSync(askPath, 'utf8')) } catch { return }
          if (!ask || !ask.id || pending.has(ask.id)) return
          let toolName = 'permission'
          let askType = ask.askType || 'permission'
          try {
            const ra = JSON.parse(ask.prompt || '{}')
            if (ra.tool_name) toolName = ra.tool_name
            if (ra.TOOL_NAME || ra.toolName) toolName = ra.TOOL_NAME || ra.toolName
          } catch {}
          if (alwaysAllow.get(sessionId)?.has(toolName)) {
            try {
              fs.writeFileSync(askPath.replace(/\.json$/, '') + '.answer.json', JSON.stringify({ behavior: 'allow' }))
              return
            } catch {}
          }
          pending.set(ask.id, { sessionId, askPath, tool: toolName === 'AskUserQuestion' ? 'AskUserQuestion' : toolName, askType, raw: ask.prompt || '' })
          const payload = {
            sessionId,
            requestId: ask.id,
            action: 'permission',
            tool: toolName === 'AskUserQuestion' ? 'AskUserQuestion' : toolName,
            input: ask.prompt || '',
            options: ask.options || [],
            askType,
            createdAt: ask.createdAt || '',
          }
          rec.liveState = 'waiting'
          db.prepare(`INSERT INTO events (session_id, ts, kind, data) VALUES (?,?,?,?)`)
            .run(sessionId, nowIso(), 'request', JSON.stringify(payload).slice(0, 2000))
          emit('autopilot:state', { sessionId, state: 'waiting' })
          emit('autopilot:request', payload)
          emit('autopilot:log', { sessionId, kind: 'sys', text: ask.askType === 'question' ? '⏸ model asks a question' : '⏸ tool needs approval' })
        })
      } catch {}
    }
    const rec = { sessionId, child, project: project.id, tool, buf: '', liveState: 'running', runDir }
    running.set(sessionId, rec)

    emit('autopilot:log', { sessionId, kind: 'sys', text: `started: ${bin} ${args.join(' ')}` })
    emit('autopilot:state', { sessionId, state: 'running' })
    emit('activities', { kind: 'run', message: `Autopilot: ${tool} on "${project.name}" (session ${sessionId})` })

    child.stdout.on('data', (d) => handle(rec, d.toString()))
    child.stderr.on('data', (d) => handle(rec, d.toString()))
    if (child.stdin) child.stdin.on('error', () => {})

    child.on('close', (code) => {
      db.prepare(`UPDATE sessions SET ended_at=?, status=?, exit_code=?, pid=NULL, pgid=NULL WHERE id=?`).run(nowIso(), 'ended', code ?? null, sessionId)
      for (const [rid, s] of pending) if (s.sessionId === sessionId) pending.delete(rid)
      alwaysAllow.delete(sessionId)
      running.delete(sessionId)
      if (rec.runDir) { try { fs.rmSync(rec.runDir, { recursive: true, force: true }) } catch {} }
      emit('autopilot:done', { sessionId, code })
      emit('activities', { kind: 'run', message: `Autopilot finished (session ${sessionId}, exit ${code})` })
    })

    child.on('error', (err) => {
      emit('autopilot:log', { sessionId, kind: 'sys', text: `spawn error: ${err.message}` })
    })

    return { sessionId }
  }

  function handle(rec, chunk) {
    if (rec.tool === 'claude') {
      rec.buf += chunk
      let idx
      while ((idx = rec.buf.indexOf('\n')) >= 0) {
        const line = rec.buf.slice(0, idx)
        rec.buf = rec.buf.slice(idx + 1)
        if (!line.trim()) continue
        const parts = parseClaudeEvent(line)
        if (parts && parts.length) {
          for (const part of parts) {
            if (part.kind === 'request') {
              if (part.requestId && alwaysAllow.get(rec.sessionId)?.has(part.tool)) {
                rec.child.stdin.write(JSON.stringify({
                  type: 'control_response',
                  request_id: part.requestId,
                  response: { behavior: 'allow' },
                }) + '\n')
                continue
              }
              pending.set(part.requestId, { sessionId: rec.sessionId, tool: part.tool, askType: part.askType || 'permission', raw: JSON.stringify(part.input || {}).slice(0, 1500) })
              const payload = {
                sessionId: rec.sessionId,
                requestId: part.requestId,
                action: part.action,
                tool: part.tool,
                input: simplify(part.input).slice(0, 1500),
                instructions: part.instructions,
              }
              rec.liveState = 'waiting'
              emit('autopilot:state', { sessionId: rec.sessionId, state: 'waiting' })
              emit('autopilot:request', payload)
              emit('autopilot:log', { sessionId: rec.sessionId, kind: 'sys', text: part.tool === 'AskUserQuestion' ? '⏸ model asks a question' : `⏸ ${part.tool} needs approval` })
              db.prepare(`INSERT INTO events (session_id, ts, kind, data) VALUES (?,?,?,?)`)
                .run(rec.sessionId, nowIso(), 'request', JSON.stringify(payload).slice(0, 2000))
            } else {
              emit('autopilot:log', { sessionId: rec.sessionId, kind: part.kind, text: part.text || '' })
              db.prepare(`INSERT INTO events (session_id, ts, kind, data) VALUES (?,?,?,?)`).run(rec.sessionId, nowIso(), part.kind, String(part.text || '').slice(0, 2000))
              if (part.agentId) {
                db.prepare(`UPDATE sessions SET agent_id = ? WHERE id = ?`).run(part.agentId, rec.sessionId)
              }
              if (part.isFinal) {
                try { rec.finished = true } catch {}
                setTimeout(() => {
                  try { rec.child.stdin.end() } catch {}
                }, 400)
              }
            }
          }
        } else if (!isJson(line)) {
          const txt = clean(line).slice(0, 300)
          if (txt) pushRaw(rec, txt)
        }
      }
    } else {
      const text = chunk.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '').replace(/\u000e|\u000f/g, '')
      for (const line of text.split('\n')) {
        if (line.trim()) pushRaw(rec, line)
      }
    }
  }

  function answer(requestId, { behavior, tool, answerText } = {}) {
    const ent = pending.get(requestId)
    if (!ent) return false
    const rec = running.get(ent.sessionId)
    const resp = { behavior: behavior === 'deny' ? 'deny' : 'allow' }
    if (behavior === 'always') {
      if (!alwaysAllow.has(ent.sessionId)) alwaysAllow.set(ent.sessionId, new Set())
      alwaysAllow.get(ent.sessionId).add(tool || ent.tool || '*')
    }
    if (answerText) {
      resp.updatedInput = {
        type: 'tool_result',
        content: [{ type: 'text', text: String(answerText).slice(0, 2000) }],
      }
    }
    if (ent.askPath) {
      const answerPath = ent.askPath.endsWith('.answer.json') ? ent.askPath : ent.askPath.replace(/\.json$/, '') + '.answer.json'
      try { fs.writeFileSync(answerPath, JSON.stringify(resp)) } catch { return false }
    } else if (rec && rec.tool === 'claude') {
      rec.child.stdin.write(JSON.stringify({ type: 'control_response', request_id: requestId, response: resp }) + '\n')
    } else {
      return false
    }
    pending.delete(requestId)
    if (rec) {
      const still = [...pending.values()].some((p) => p.sessionId === ent.sessionId)
      rec.liveState = still ? 'waiting' : 'running'
      emit('autopilot:state', { sessionId: ent.sessionId, state: rec.liveState })
      emit('autopilot:log', { sessionId: ent.sessionId, kind: 'sys', text: `✓ answered ${requestId.slice(0, 8)} (${resp.behavior}${answerText ? ': ' + String(answerText).slice(0, 60) : ''})` })
    }
    return true
  }

  function pause(sessionId) {
    const rec = running.get(sessionId)
    if (!rec) return false
    killTreemaybe(rec.child.pid, 'SIGSTOP')
    rec.liveState = 'paused'
    emit('autopilot:state', { sessionId, state: 'paused' })
    emit('autopilot:log', { sessionId, kind: 'sys', text: '⏸ session paused (whole process tree)' })
    return true
  }

  function resume(sessionId) {
    const rec = running.get(sessionId)
    if (!rec) return false
    rec.child.pid && ((() => { try { process.kill(-rec.child.pid, 'SIGCONT') } catch { try { rec.child.kill('SIGCONT') } catch {} } })())
    rec.liveState = pending.size ? 'waiting' : 'running'
    emit('autopilot:state', { sessionId, state: rec.liveState })
    emit('autopilot:log', { sessionId, kind: 'sys', text: '▶ session resumed' })
    return true
  }

  function killTreemaybe(pid, sig) {
    try { process.kill(-pid, sig) } catch {
      try { process.kill(pid, sig) } catch {}
    }
  }

  function state(sessionId) {
    const rec = running.get(sessionId)
    return rec ? rec.liveState : null
  }

  function pendingList() {
    return [...pending.entries()].map(([id, ent]) => ({
      requestId: id,
      sessionId: ent.sessionId,
      tool: ent.tool || 'permission',
      askType: ent.askType || 'permission',
      input: ent.raw || '',
      options: [],
      createdAt: ent.createdAt || '',
    }))
  }

  function pushRaw(rec, line) {
    const text = String(line).slice(0, 500)
    emit('autopilot:log', { sessionId: rec.sessionId, kind: 'out', text })
    db.prepare(`INSERT INTO events (session_id, ts, kind, data) VALUES (?,?,?,?)`).run(rec.sessionId, nowIso(), 'out', text.slice(0, 2000))
  }

  function stop(sessionId) {
    const rec = running.get(sessionId)
    if (!rec) {
      // Not tracked in memory (e.g. app restarted) — still kill by stored pid.
      const row = db.prepare(`SELECT pid FROM sessions WHERE id = ?`).get(sessionId)
      if (row && row.pid) {
        killTree(row.pid, 'SIGKILL')
        db.prepare(`UPDATE sessions SET ended_at=?, status='ended', pid=NULL, pgid=NULL WHERE id=?`).run(nowIso(), sessionId)
        return true
      }
      return false
    }
    killTree(rec.child.pid, 'SIGKILL')
    try { rec.child.kill('SIGKILL') } catch {}
    // Fallback: if the close event doesn't arrive, mark it ended anyway.
    setTimeout(() => {
      try {
        if (running.has(sessionId)) {
          running.delete(sessionId)
          db.prepare(`UPDATE sessions SET ended_at=?, status='ended', pid=NULL, pgid=NULL WHERE id=?`).run(nowIso(), sessionId)
          emit('autopilot:done', { sessionId, code: null })
          emit('autopilot:state', { sessionId, state: 'ended' })
        }
      } catch {}
    }, 5000)
    return true
  }

  function sweepRunningRows() {
    const rows = db.prepare(`SELECT id, pid FROM sessions WHERE status = 'running'`).all()
    let swept = 0
    for (const row of rows) {
      if (running.has(row.id)) continue
      if (row.pid) {
        const alive = isPidAlive(row.pid)
        if (alive) {
          killTree(row.pid, 'SIGTERM')
          setTimeout(() => killTree(row.pid, 'SIGKILL'), 6000)
          swept++
        }
      }
      db.prepare(`UPDATE sessions SET ended_at=?, status='ended', pid=NULL, pgid=NULL WHERE id=?`).run(nowIso(), row.id)
      try { fs.rmSync(path.join(DATA_DIR, 'run', String(row.id)), { recursive: true, force: true }) } catch {}
    }
    return swept
  }

  function stopAll() {
    let n = 0
    for (const sid of [...running.keys()]) {
      if (stop(sid)) n++
    }
    pending.clear()
    for (const [sid, rec] of running) {
      rec.liveState = 'ended'
      emit('autopilot:state', { sessionId: sid, state: 'ended' })
    }
    const swept = sweepRunningRows()
    return n + swept
  }

  return { start, stop, stopAll, answer, pause, resume, state, sweepRunningRows, pendingList }
}

module.exports = { createRunner, parseClaudeEvent }
