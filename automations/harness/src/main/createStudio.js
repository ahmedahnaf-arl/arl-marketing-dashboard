'use strict'

const fs = require('node:fs')
const path = require('node:path')
const skillCatalog = require('./skills')
const { WORKSPACES_DIR, nowIso } = require('./util')
const { RENDER_ONLY_RULE, POST_ONLY_RULE } = require('./memeScheduler')
const { kbBlock } = require('./kb')

const IS_WIN = process.platform === 'win32'
// Resolve Python from PATH unless the operator overrides it with PYTHON_BIN.
const BASE_PY = process.env.PYTHON_BIN || (IS_WIN ? 'python' : 'python3')
const APP_ROOT = path.join(__dirname, '..', '..')
const BASE_SCRIPTS = path.join(APP_ROOT, 'scripts')

const SLUG = 'create-studio'
const BASE_WS = path.join(WORKSPACES_DIR, SLUG)
const RENDERS_DIR = path.join(BASE_WS, 'renders')
const CUSTOM_DIR = path.join(BASE_WS, 'custom')
const PENDING_DIR = path.join(BASE_WS, 'pending')

function createCreateStudio({ db, runner, fb, settings, emit, activity }) {
  const running = new Map()

  function ensureDirs() {
    for (const d of [BASE_WS, RENDERS_DIR, CUSTOM_DIR, PENDING_DIR]) {
      try { fs.mkdirSync(d, { recursive: true }) } catch {}
    }
  }

  function ensureProject() {
    ensureDirs()
    let project = db.prepare(`SELECT * FROM projects WHERE slug = ?`).get(SLUG)
    if (!project) {
      db.prepare(`INSERT INTO projects (name, slug, workspace_dir, tool, created_at) VALUES (?,?,?,?,?)`)
        .run('Create Studio', SLUG, BASE_WS, 'claude', nowIso())
      project = db.prepare(`SELECT * FROM projects WHERE slug = ?`).get(SLUG)
    }
    return project
  }

  function getProject() {
    return db.prepare(`SELECT * FROM projects WHERE slug = ?`).get(SLUG)
  }

  function readPending() {
    try {
      const v = JSON.parse(settings.get('create_pending') || '[]')
      if (Array.isArray(v)) return v
      return v ? [v] : []
    } catch { return [] }
  }
  function putPending(list) {
    settings.put('create_pending', JSON.stringify((list || []).slice(0, 100)))
  }
  function updateItem(id, patch) {
    const list = readPending().map((it) => it.id === id ? { ...it, ...patch, updatedAt: nowIso() } : it)
    putPending(list)
    emit('create:changed', {})
  }
  function getItem(id) {
    return readPending().find((it) => it.id === id) || null
  }

  function list() {
    return readPending()
  }

  function info() {
    const p = getProject()
    return { projectId: p ? p.id : null, workspace: BASE_WS, pending: readPending().length }
  }

  function envBlock() {
    return `\n\n--- ENVIRONMENT (this machine) ---\n- Python: ${BASE_PY}\n- Harness scripts: ${BASE_SCRIPTS}\n- Workspace: ${BASE_WS}\nUse the Python above to run harness scripts (fbpost.py etc.) so the right dependencies are available.`
  }

  function loadSkillByName(name) {
    if (!name) return ''
    try { const sk = skillCatalog.get(name); return sk && sk.content ? sk.content.trim() : '' } catch { return '' }
  }

  // Names the brand/page for this run (same block the studio schedulers use), so a
  // Create Studio piece is made on-brand instead of generic.
  function brandBlock(accountId) {
    let name = ''
    try {
      const row = accountId ? db.prepare(`SELECT page_name, page_id FROM facebook_accounts WHERE id = ?`).get(accountId) : null
      if (row) name = row.page_name || row.page_id || ''
    } catch {}
    if (!name) return ''
    return `\n\n--- BRAND / PAGE (this run) ---\nYou are creating content for the brand/page "${name}". Make every piece on-brand for "${name}": its name, product, tone and visual identity. When the prompt uses the variable {{brand}}, it means "${name}".`
  }

  // Real brand assets (logo/colours/fonts) for this page, fetched from a Google
  // Drive public folder configured per account (settings key create_assets_<id>,
  // falling back to a global create_assets). Without one, generation relies on the
  // skill + KB as before.
  function brandAssetsBlock(accountId) {
    let u = ''
    try { u = (accountId && settings.get('create_assets_' + accountId)) || settings.get('create_assets') || '' } catch {}
    u = String(u || '').trim()
    if (!u) return ''
    return `\n\n--- BRAND ASSETS (Google Drive public folder) ---
Public folder link: ${u}
- Fetch the ENTIRE public folder (including subfolders) into ${BASE_WS}/assets using gdown:
  ${BASE_PY} -m gdown --folder "${u}" -O ${BASE_WS}/assets
  (gdown is a Python MODULE, not a standalone command — always call it as "${BASE_PY} -m gdown", never bare "gdown". If it is missing: ${BASE_PY} -m pip install --user gdown, then retry once)
- After fetching, run ls -R on the assets dir and find the brand subfolders: logos, colors/style-guide, fonts, images, and any brand.json / style-guide.md.
- USE them: apply the REAL brand logo, colors, fonts and imagery; read and follow any brand.json / style-guide / tokens like a spec. NEVER invent brand colors or logos.
- If the folder could not be fetched: report one line "assets fetch failed: <reason>" and continue with generic styling.
- Do not upload asset files; they are local brand reference only.`
  }

  // Minimal last-resort caption so the publish gate never receives an empty
  // description when a caller (e.g. the Radar trigger) didn't supply one.
  function fallbackCaption(accountId) {
    try {
      const row = accountId ? db.prepare(`SELECT page_name FROM facebook_accounts WHERE id = ?`).get(accountId) : null
      return row && row.page_name ? `${row.page_name} — আরও জানতে আমাদের সঙ্গে থাকুন।` : ''
    } catch { return '' }
  }

  // Appended only when a job is queued for auto-publish. The publish gate needs a
  // recorded QC verdict of "pass", so the generation run must record the asset and
  // run the QC rubric before stopping — otherwise autoPublish is always blocked by
  // the gate (render-only runs never record QC). It still does NOT post; the
  // harness publishes through the gate after the session ends.
  function qcBlock(kind, accountId) {
    const pageId = accountId ? (pageIdFor(accountId) || '') : ''
    const skill = loadSkillByName('creative-qc-approver')
    return `\n\n--- REQUIRED BEFORE YOU FINISH: RECORD + QC (this job will be auto-published) ---
This generation is queued for AUTOMATIC publishing, so the publish gate must be unlocked before you stop:
1. Record the rendered file in the registry:
   ${BASE_PY} ${BASE_SCRIPTS}/registry.py record --file <render> --studio ${kind} --page-id ${pageId || '<page-id>'} --topic "<short topic>"
2. Apply the QC rubric to the REAL rendered file and record the verdict (this is what unlocks publishing):
   ${BASE_PY} ${BASE_SCRIPTS}/registry.py qc --sha256 <sha256 from the record step> --verdict pass|fail --score <0-1> --reasons "<summary>"
   Only "pass" unlocks publishing. If the piece is not genuinely approved, record "fail" and reply RENDER_PATH:NONE with the blocking issues so nothing is published.
3. Do NOT post — the harness will publish through the gate after you stop.
Finish by replying with the QC summary, then on your OWN final line exactly: RENDER_PATH:<absolute path to the rendered file>.${skill ? `\n\nQC RUBRIC (creative-qc-approver):\n${skill}` : ''}`
  }

  function assetsBlock(assets, sourceUrl) {
    const arr = (assets || []).filter(Boolean)
    if (!arr.length && !sourceUrl) return ''
    const lines = ['\n\n--- CUSTOM CONTENT (use these EXACT assets — the only allowed source material) ---']
    if (arr.length) {
      lines.push(`Use these ${arr.length} uploaded asset(s) as the core material:`)
      for (const f of arr) {
        let meta = ''
        try { if (fs.existsSync(f)) meta = ` (${Math.round(fs.statSync(f).size / 1024)} KB)` } catch {}
        lines.push(`- ${f}${meta}`)
      }
    }
    if (sourceUrl) lines.push(`- Source (URL or local path): ${sourceUrl}`)
    lines.push('- Build the piece AROUND these exact assets; do NOT substitute a different clip/image.')
    return lines.join('\n')
  }

  function renderInstruction() {
    return `\n\n--- OUTPUT LOCATION ---\nProduce the final file into: ${RENDERS_DIR}\nVerify it exists and is non-empty before you stop.`
  }

  // Concurrent Create Studio runs share one renders folder, so the render must
  // carry a per-run token — otherwise two runs ending together can be mistaken
  // for each other (see findRenderPath).
  function tokenRule(id) {
    return `\n\n--- FILE NAMING (required) ---\nName the final rendered file so it CONTAINS this exact run token: ${id}\n(e.g. my-post-${id}.png). Never reuse another run's filename.`
  }

  function latestRenderPath(sinceMs) {
    if (!fs.existsSync(RENDERS_DIR)) return null
    let best = null
    for (const f of fs.readdirSync(RENDERS_DIR)) {
      if (!/\.(mp4|webm|mov|png|jpe?g|webp)$/i.test(f)) continue
      const fp = path.join(RENDERS_DIR, f)
      let stat
      try { stat = fs.statSync(fp) } catch { continue }
      if (sinceMs && stat.mtimeMs < sinceMs - 2000) continue
      if (!best || stat.mtimeMs > best.mtimeMs) best = { path: fp, mtimeMs: stat.mtimeMs }
    }
    return best ? best.path : null
  }

  function findRenderPath(sessionId, sinceMs, token) {
    const evs = db.prepare(`SELECT data FROM events WHERE session_id = ? AND kind IN ('ai','result') ORDER BY id DESC LIMIT 80`).all(sessionId)
    for (const ev of evs.reverse()) {
      const m = String(ev.data || '').match(/RENDER_PATH:\s*(\S+)/)
      if (m && m[1] && m[1] !== 'NONE') return m[1]
    }
    // Fallback: pick the run's OWN file by its token, never "whatever is newest"
    // (which cross-wires concurrent runs sharing this folder).
    if (token && fs.existsSync(RENDERS_DIR)) {
      let best = null
      for (const f of fs.readdirSync(RENDERS_DIR)) {
        if (!f.includes(token) || !/\.(mp4|webm|mov|png|jpe?g|webp)$/i.test(f)) continue
        const fp = path.join(RENDERS_DIR, f)
        let stat
        try { stat = fs.statSync(fp) } catch { continue }
        if (!best || stat.mtimeMs > best.mtimeMs) best = { path: fp, mtimeMs: stat.mtimeMs }
      }
      if (best) return best.path
    }
    return null
  }

  function lastOutput(sessionId) {
    const evs = db.prepare(`SELECT data FROM events WHERE session_id = ? AND kind IN ('ai','result','sys') ORDER BY id DESC LIMIT 40`).all(sessionId)
    for (const ev of evs) {
      const t = String(ev.data || '').replace(/\s+/g, ' ').trim()
      if (!t) continue
      if (/RENDER_PATH:/i.test(t)) continue
      return t.slice(0, 240)
    }
    return ''
  }

  function stageRender(srcPath, id) {
    try {
      if (!srcPath || !fs.existsSync(srcPath)) return null
      fs.mkdirSync(PENDING_DIR, { recursive: true })
      const ext = path.extname(srcPath)
      const dest = path.join(PENDING_DIR, `pending-${id}-${Date.now().toString(36)}${ext}`)
      fs.copyFileSync(srcPath, dest)
      return dest
    } catch { return null }
  }
  function cleanStaged(p) {
    try {
      if (p && String(p).includes(PENDING_DIR) && fs.existsSync(p)) fs.rmSync(p, { force: true })
    } catch {}
  }

  function fillPlaceholders(prompt) {
    return prompt
      .split('__PY__').join(BASE_PY)
      .split('__SCRIPTS__').join(BASE_SCRIPTS)
      .replace(/\\/g, '/')
  }

  function pageIdFor(accountId) {
    try {
      const row = db.prepare(`SELECT page_id, page_name FROM facebook_accounts WHERE id = ?`).get(accountId)
      return row ? row.page_id : null
    } catch { return null }
  }

  function generate(args) {
    const kind = ['meme', 'video', 'static'].includes(args.kind) ? args.kind : 'static'
    const prompt = String(args.prompt || '').trim()
    const skill = args.skill || ''
    const assets = Array.isArray(args.assets) ? args.assets.filter(Boolean) : []
    const sourceUrl = String(args.sourceUrl || '').trim()
    const accountId = Number(args.accountId) || 0
    const caption = String(args.caption || '').trim()
    // QC is required for video/static (creative-qc-approver) but not for memes,
    // which have no QC rubric. Explicit runQc:true/false still wins.
    const runQc = args.runQc === undefined ? (kind !== 'meme') : Boolean(args.runQc)

    const project = ensureProject()
    if (!project) return { ok: false, error: 'create-studio project missing' }

    // Create the id FIRST so it can be used as a per-run token in the prompt:
    // concurrent Create Studio runs share one renders folder, so the render must
    // carry this token to stay identifiable (see findRenderPath).
    const id = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
    const skillText = loadSkillByName(skill)
    // RENDER_ONLY_RULE is kept LAST so "reply RENDER_PATH:<path>" stays the final
    // instruction, even when the QC/record steps are added before it.
    let full = `${skillText ? skillText + '\n\n' : ''}--- manual create run (${SLUG}): generate ONE ${kind}, render only ---${brandBlock(accountId)}\n${prompt}${assetsBlock(assets, sourceUrl)}${brandAssetsBlock(accountId)}${kbBlock()}${renderInstruction()}${tokenRule(id)}${envBlock()}${runQc ? qcBlock(kind, accountId) : ''}${RENDER_ONLY_RULE}`
    full = fillPlaceholders(full)

    const r = runner.start({ project, tool: 'claude', prompt: full, skipPerms: true, envExtra: null })
    if (!r || !r.sessionId) return { ok: false, error: 'could not start claude session' }

    const item = {
      id, kind, skill, prompt, assets, sourceUrl, accountId, caption,
      sessionId: r.sessionId, renderPath: '', status: 'generating', error: '',
      postId: '', permalink: '', createdAt: nowIso(), updatedAt: nowIso(),
    }
    const listNow = readPending()
    listNow.unshift(item)
    putPending(listNow)
    emit('create:changed', {})
    try { activity('static', `Create Studio generate (${kind}) → session ${r.sessionId}`) } catch {}
    trackGenerate(id, r.sessionId)
    return { ok: true, id, sessionId: r.sessionId }
  }

  function trackGenerate(id, sessionId) {
    const started = Date.now()
    running.set(sessionId, true)
    const rec = { tries: 0, timer: null }
    rec.timer = setInterval(() => {
      rec.tries++
      const row = db.prepare(`SELECT status, started_at FROM sessions WHERE id = ?`).get(sessionId)
      if (row && row.status === 'running' && rec.tries < 360) return
      clearInterval(rec.timer)
      running.delete(sessionId)
      if (!getItem(id)) return
      const sinceMs = row && row.started_at ? new Date(row.started_at).getTime() : started
      const renderedPath = (row && row.status === 'ended') ? findRenderPath(sessionId, sinceMs, id) : null
      if (renderedPath && fs.existsSync(renderedPath)) {
        const staged = stageRender(renderedPath, id)
        updateItem(id, { status: 'ready', renderPath: staged || renderedPath, error: '' })
        try { activity('static', `Create Studio render ready → \`${staged || renderedPath}\``) } catch {}
      } else {
        const err = lastOutput(sessionId) || 'generation did not produce a verifiable render'
        updateItem(id, { status: 'failed', error: err })
        try { activity('static', `Create Studio generate failed (session ${sessionId})`) } catch {}
      }
    }, 5000)
  }

  function publish(args) {
    const id = args && args.id
    const item = getItem(id)
    if (!item) return { ok: false, error: 'item not found' }
    if (item.status !== 'ready') return { ok: false, error: 'item is not ready to post' }
    if (!item.renderPath || !fs.existsSync(item.renderPath)) {
      updateItem(id, { status: 'failed', error: 'rendered file missing' })
      return { ok: false, error: 'rendered file missing' }
    }
    const project = getProject()
    if (!project) return { ok: false, error: 'create-studio project missing' }
    const pageId = pageIdFor(item.accountId)
    if (!item.accountId || !pageId) return { ok: false, error: 'no facebook page selected for this item' }
    let envExtra = null
    try {
      const cred = fb.tokenFor(item.accountId)
      if (cred) envExtra = { FB_PAGE_ID: cred.pageId, FB_PAGE_TOKEN: cred.token, FB_API_VERSION: cred.apiVersion }
    } catch {}
    if (!envExtra) return { ok: false, error: 'facebook token unreadable — re-verify the account in Publish' }

    const filePath = item.renderPath.replace(/\\/g, '/')
    // The caption captured at generate time (the Radar trigger's brief caption)
    // is what gets posted. Fall back to a minimal on-brand line if it's empty.
    const captionText = String(item.caption || '').trim() || fallbackCaption(item.accountId)
    const caption = captionText.replace(/"/g, '\\"')
    const cmd = `__PY__ __SCRIPTS__/publish_gate.py --file ${filePath} --studio ${item.kind} --page-id ${pageId} --description "${caption}"`
    let full = `--- manual create post (${SLUG}): upload the already-approved file ---\nFile to post: ${filePath}\nRun exactly:\n  ${cmd}\nReply with the resulting permalink.${POST_ONLY_RULE}${envBlock()}`
    full = fillPlaceholders(full)

    const r = runner.start({ project, tool: 'claude', prompt: full, skipPerms: true, envExtra })
    if (!r || !r.sessionId) return { ok: false, error: 'could not start post session' }
    updateItem(id, { status: 'posting', sessionId: r.sessionId, error: '' })
    try { activity('static', `Create Studio posting → session ${r.sessionId}`) } catch {}
    trackPublish(id, r.sessionId)
    return { ok: true, id, sessionId: r.sessionId }
  }

  function trackPublish(id, sessionId) {
    running.set(sessionId, true)
    const rec = { tries: 0, timer: null }
    rec.timer = setInterval(() => {
      rec.tries++
      const row = db.prepare(`SELECT status FROM sessions WHERE id = ?`).get(sessionId)
      if (row && row.status === 'running' && rec.tries < 240) return
      clearInterval(rec.timer)
      running.delete(sessionId)
      if (!getItem(id)) return
      let post = ''
      if (row && row.status === 'ended') {
        const evs = db.prepare(`SELECT data FROM events WHERE session_id = ? AND kind IN ('ai','result') ORDER BY id DESC LIMIT 60`).all(sessionId)
        for (const ev of evs.reverse()) {
          const m = String(ev.data || '').match(/https:\/\/www\.facebook\.com\/[0-9A-Za-z_/?=.-]+/)
          if (m) { post = m[0]; break }
        }
      }
      if (post) {
        updateItem(id, { status: 'posted', permalink: post, postId: post, error: '' })
        try { activity('static', `Create Studio posted → ${post}`) } catch {}
      } else {
        const err = lastOutput(sessionId) || 'post ended without a facebook post'
        updateItem(id, { status: 'failed', error: err })
        try { activity('static', `Create Studio post failed (session ${sessionId})`) } catch {}
      }
    }, 5000)
  }

  function discard(args) {
    const id = args && args.id
    const item = getItem(id)
    if (!item) return { ok: false, error: 'item not found' }
    cleanStaged(item.renderPath)
    putPending(readPending().filter((it) => it.id !== id))
    emit('create:changed', {})
    return { ok: true }
  }

  return { ensureProject, list, generate, publish, discard, info, SLUG }
}

module.exports = { createCreateStudio }
