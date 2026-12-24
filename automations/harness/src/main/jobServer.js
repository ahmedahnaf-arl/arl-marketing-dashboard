'use strict'

// Localhost job server.
//
// A tiny HTTP endpoint (bound to 127.0.0.1 only) that lets an external process on
// the same machine — e.g. competitor-radar — start a Create Studio generation and
// poll its status. It is a thin wrapper over createStudio.generate/list/publish,
// so every job still runs through the app's normal duplicate-check → QC →
// publish-gate flow. Because Create Studio runs each job in its own agent session,
// several product jobs POSTed together run concurrently (up to the runner's cap).
//
// Security: localhost-bound and gated by a shared token (settings key
// `job_server_token`, auto-generated on first boot). Callers send it as the
// `x-radar-key` header. Turn the whole thing off with settings
// `job_server_enabled` = '0'. Port is settings `job_server_port` (default 8765).
//
// Endpoints:
//   GET  /health                 → { ok, service, accounts:[{id,page_name,page_id,status}] }
//   POST /generate               → { kind, prompt, skill?, caption?, autoPublish?,
//                                     accountId? | pageId? | pageName? }
//                                  → { ok, id, sessionId, accountId, pageId, kind }
//   GET  /status?id=<id>         → { ok, id, status, renderPath, permalink, error }

const http = require('node:http')
const crypto = require('node:crypto')

function createJobServer({ db, settings, createStudio, fb, activity, log }) {
  const say = typeof log === 'function' ? log : () => {}
  let server = null

  function enabled() { return settings.get('job_server_enabled') !== '0' }
  function port() { return Number(settings.get('job_server_port')) || 8765 }

  function token() {
    let t = settings.get('job_server_token')
    if (!t) {
      t = crypto.randomBytes(24).toString('hex')
      settings.put('job_server_token', t)
    }
    return t
  }

  // Timing-safe token check. /health is allowed without a token.
  function authed(req) {
    const want = token()
    const got = req.headers['x-radar-key'] || ''
    if (!want) return true
    if (typeof got !== 'string' || got.length !== want.length) return false
    try { return crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want)) } catch { return false }
  }

  function accountsList() {
    try {
      return db.prepare(`SELECT id, page_name, page_id, status FROM facebook_accounts ORDER BY id`).all()
    } catch { return [] }
  }

  // Resolve a Facebook account id from any of the three addressing modes.
  function resolveAccountId({ accountId, pageId, pageName }) {
    try {
      if (accountId) {
        const r = db.prepare(`SELECT id FROM facebook_accounts WHERE id = ?`).get(Number(accountId))
        if (r) return r.id
      }
      if (pageId) {
        const r = db.prepare(`SELECT id FROM facebook_accounts WHERE page_id = ?`).get(String(pageId))
        if (r) return r.id
      }
      if (pageName) {
        const r = db.prepare(`SELECT id FROM facebook_accounts WHERE lower(page_name) = lower(?)`).get(String(pageName))
        if (r) return r.id
      }
    } catch {}
    return null
  }

  function pageIdFor(accountId) {
    try {
      const r = db.prepare(`SELECT page_id FROM facebook_accounts WHERE id = ?`).get(Number(accountId))
      return r ? r.page_id : null
    } catch { return null }
  }

  // When autoPublish is requested, watch the pending item and, once it renders
  // (status 'ready'), send it through the publish gate. Fully guarded; a failure
  // just leaves the item 'ready' for manual review in the app.
  function watchAutoPublish(id) {
    const started = Date.now()
    const maxMs = 30 * 60 * 1000
    const timer = setInterval(() => {
      let item = null
      try { item = (createStudio.list() || []).find((it) => it.id === id) || null } catch {}
      if (!item || Date.now() - started > maxMs) { clearInterval(timer); return }
      if (item.status === 'ready') {
        clearInterval(timer)
        try {
          const r = createStudio.publish({ id })
          say(`[jobServer] autoPublish ${id} → ${r && r.ok ? 'posting (session ' + r.sessionId + ')' : 'failed: ' + (r && r.error)}`)
        } catch (e) { say('[jobServer] autoPublish error: ' + (e && e.message || e)) }
      } else if (item.status === 'failed' || item.status === 'posted' || item.status === 'posting') {
        clearInterval(timer)
      }
    }, 5000)
    if (timer.unref) timer.unref()
  }

  function readBody(req, cap = 256 * 1024) {
    return new Promise((resolve) => {
      let buf = '', over = false
      req.on('data', (c) => { buf += c; if (buf.length > cap) { over = true; try { req.destroy() } catch {} } })
      req.on('end', () => resolve(over ? null : buf))
      req.on('error', () => resolve(null))
    })
  }

  function send(res, code, obj) {
    const body = JSON.stringify(obj)
    res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) })
    res.end(body)
  }

  async function handle(req, res) {
    let url
    try { url = new URL(req.url, 'http://127.0.0.1') } catch { return send(res, 400, { ok: false, error: 'bad url' }) }
    const p = url.pathname.replace(/\/+$/, '') || '/'

    if (req.method === 'GET' && (p === '/health' || p === '/')) {
      return send(res, 200, { ok: true, service: 'marketing-os', accounts: accountsList() })
    }

    if (!authed(req)) return send(res, 401, { ok: false, error: 'unauthorized (x-radar-key)' })

    if (req.method === 'GET' && p === '/status') {
      const id = url.searchParams.get('id')
      if (!id) return send(res, 400, { ok: false, error: 'id required' })
      let item = null
      try { item = (createStudio.list() || []).find((it) => it.id === id) || null } catch {}
      if (!item) return send(res, 404, { ok: false, error: 'not found' })
      return send(res, 200, {
        ok: true, id: item.id, status: item.status, kind: item.kind,
        renderPath: item.renderPath || '', permalink: item.permalink || '', error: item.error || '',
      })
    }

    if (req.method === 'POST' && p === '/generate') {
      const raw = await readBody(req)
      if (raw == null) return send(res, 413, { ok: false, error: 'body missing or too large' })
      let b
      try { b = JSON.parse(raw) } catch { return send(res, 400, { ok: false, error: 'invalid JSON' }) }

      const kind = ['meme', 'video', 'static'].includes(b.kind) ? b.kind : 'static'
      const prompt = String(b.prompt || '').trim()
      if (!prompt) return send(res, 400, { ok: false, error: 'prompt required' })

      const accountId = resolveAccountId({ accountId: b.accountId, pageId: b.pageId, pageName: b.pageName })
      if ((b.accountId || b.pageId || b.pageName) && !accountId) {
        return send(res, 404, { ok: false, error: 'no facebook account matched accountId/pageId/pageName' })
      }
      if (b.autoPublish && !accountId) {
        return send(res, 400, { ok: false, error: 'autoPublish requires a resolvable account (accountId/pageId/pageName)' })
      }

      let r
      try {
        r = createStudio.generate({
          kind, prompt,
          skill: b.skill || '',
          assets: [],          // inspiration lives in the prompt, never as "exact assets"
          sourceUrl: '',
          accountId: accountId || 0,
          caption: String(b.caption || ''),
          // When this job will be auto-published, have generation record the QC
          // verdict the publish gate requires. Without it the gate always blocks.
          runQc: Boolean(b.autoPublish && accountId),
        })
      } catch (e) { return send(res, 500, { ok: false, error: String(e && e.message || e) }) }

      if (!r || !r.ok) return send(res, 500, { ok: false, error: (r && r.error) || 'generate failed' })

      try { activity && activity('static', `Job from ${b.source || 'external'} → ${kind} for ${b.product || (accountId ? 'account ' + accountId : 'no page')} (session ${r.sessionId})`) } catch {}
      if (b.autoPublish && accountId) watchAutoPublish(r.id)

      return send(res, 200, {
        ok: true, id: r.id, sessionId: r.sessionId, kind,
        accountId: accountId || null, pageId: accountId ? pageIdFor(accountId) : null,
        autoPublish: Boolean(b.autoPublish && accountId),
      })
    }

    return send(res, 404, { ok: false, error: 'not found' })
  }

  function start() {
    if (!enabled()) { say('[jobServer] disabled (settings job_server_enabled=0)'); return }
    if (server) return
    const tok = token()   // ensure a token exists on first boot
    server = http.createServer((req, res) => { handle(req, res).catch((e) => send(res, 500, { ok: false, error: String(e && e.message || e) })) })
    server.on('error', (e) => { say('[jobServer] listen error: ' + (e && e.message || e)); server = null })
    server.listen(port(), '127.0.0.1', () => {
      say(`[jobServer] listening on http://127.0.0.1:${port()} — token in settings.job_server_token (${tok.slice(0, 6)}…)`)
    })
  }

  function stop() { if (server) { try { server.close() } catch {} ; server = null } }

  return { start, stop, port, token }
}

module.exports = { createJobServer }
