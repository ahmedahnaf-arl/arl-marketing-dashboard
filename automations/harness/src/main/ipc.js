'use strict'

const path = require('node:path')
const fs = require('node:fs')
const { ipcMain, shell, dialog } = require('electron')
const { ASSETS_DIR, WORKSPACES_DIR, DATA_DIR, ROOT, slugify, which, nowIso } = require('./util')
const { TOOLS } = require('./sessions')
const { buildPrompt, writeAgentFiles } = require('./briefing')
const { fingerprintFile } = require('./fingerprint')
const skillCatalog = require('./skills')

function register({ db, win, sessions, runner, scraper, assets, outputs, memes, fb, settings, registry, performance, createStudio, repoLaunch }) {
  const emit = (channel, payload) => {
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
  }
  const activity = (kind, message, meta) => {
    db.prepare(`INSERT INTO activities (ts, kind, message, meta) VALUES (?,?,?,?)`).run(nowIso(), kind, message, meta ? JSON.stringify(meta) : null)
    emit('activities', { ts: nowIso(), kind, message, meta })
  }

  const getProject = (id) => db.prepare(`SELECT * FROM projects WHERE id = ?`).get(id)
  const getSessionsDb = db.prepare(`SELECT * FROM sessions WHERE id = ?`)

  const handlers = {
    'app:info': () => ({
      version: '0.1.0',
      paths: { root: path.join(__dirname, '..', '..'), assets: ASSETS_DIR, workspaces: WORKSPACES_DIR, data: DATA_DIR },
      tools: Object.fromEntries(Object.keys(TOOLS).map((t) => [t, which(t) ? true : false])),
    }),

    'projects:list': () => {
      return db.prepare(`SELECT p.*,
        (SELECT COUNT(*) FROM briefs b WHERE b.project_id = p.id) AS brief_count,
        (SELECT COUNT(*) FROM outputs o WHERE o.project_id = p.id) AS output_count
      FROM projects p ORDER BY p.id DESC`).all()
    },

    'projects:create': ({ name, tool }) => {
      const slug = slugify(name)
      const dir = path.join(WORKSPACES_DIR, slug)
      fs.mkdirSync(dir, { recursive: true })
      db.prepare(`INSERT INTO projects (name, slug, workspace_dir, tool, created_at) VALUES (?,?,?,?,?)`)
        .run(name, slug, dir, tool || 'claude', nowIso())
      const project = db.prepare(`SELECT * FROM projects WHERE slug = ?`).get(slug)
      writeAgentFiles(dir, assets.buildContext().slice(0, 3000), { name, ideaText: '' })
      outputs.scanProject(project)
      outputs.watch(project)
      activity('project', `Project created: ${name}`)
      return project
    },

    'projects:delete': ({ id }) => {
      db.prepare(`DELETE FROM projects WHERE id = ?`).run(id)
      db.prepare(`DELETE FROM briefs WHERE project_id = ?`).run(id)
      db.prepare(`DELETE FROM outputs WHERE project_id = ?`).run(id)
      activity('project', `Project deleted (id ${id}) — files kept on disk`)
      return true
    },

    'projects:open': ({ id }) => {
      const p = getProject(id)
      if (p) shell.openPath(p.workspace_dir)
      return true
    },

    'ideas:list': ({ status } = {}) => {
      return db.prepare(`SELECT * FROM ideas ORDER BY id DESC LIMIT 300`).all()
    },

    'ideas:delete': ({ id }) => {
      db.prepare(`DELETE FROM ideas WHERE id = ?`).run(id)
      return true
    },

    'ideas:scrape': async ({ url }) => {
      const result = await scraper.scrapeUrl(url)
      return result
    },

    'feeds:add': ({ url, label }) => {
      const list = JSON.parse(db.prepare(`SELECT value FROM settings WHERE key=?`).get('rss_sources')?.value || '[]')
      list.push({ url, label: label || url, last: null })
      db.prepare(`INSERT INTO settings (key, value) VALUES ('rss_sources', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`)
        .run('rss_sources', JSON.stringify(list))
      return list
    },

    'feeds:list': () => {
      return JSON.parse(db.prepare(`SELECT value FROM settings WHERE key=?`).get('rss_sources')?.value || '[]')
    },

    'feeds:remove': ({ index }) => {
      const list = JSON.parse(db.prepare(`SELECT value FROM settings WHERE key=?`).get('rss_sources')?.value || '[]')
      list.splice(index, 1)
      db.prepare(`INSERT INTO settings (key, value) VALUES ('rss_sources', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`)
        .run('rss_sources', JSON.stringify(list))
      return list
    },

    'feeds:pollAll': async () => {
      const list = JSON.parse(db.prepare(`SELECT value FROM settings WHERE key=?`).get('rss_sources')?.value || '[]')
      const results = []
      for (const f of list) {
        try {
          const r = await scraper.pollSource(f.url)
          results.push({ ...f, ok: true, count: r.count || 0 })
        } catch (e) {
          results.push({ ...f, ok: false, error: e.message })
        }
      }
      return results
    },

    'ideas:toBrief': ({ ideaId, projectId }) => {
      const idea = db.prepare(`SELECT * FROM ideas WHERE id = ?`).get(ideaId)
      const project = getProject(projectId)
      if (!idea || !project) throw new Error('idea or project not found')
      const title = idea.title || 'Untitled brief'
      db.prepare(`UPDATE ideas SET status='used' WHERE id = ?`).run(ideaId)
      db.prepare(`INSERT INTO briefs (project_id, idea_id, title, content_md, status, created_at) VALUES (?,?,?,?, 'draft', ?)`)
        .run(project.id, idea.id, title, idea.content_md, nowIso())
      const briefDir = path.join(project.workspace_dir, 'briefs')
      fs.mkdirSync(briefDir, { recursive: true })
      const file = path.join(briefDir, `${String(Date.now()).slice(0, 8)}-${slugify(title)}.md`)
      fs.writeFileSync(file, `# ${title}\n\nSource: ${idea.url || ''}\n\n${idea.content_md || idea.excerpt || ''}\n`)
      writeAgentFiles(project.workspace_dir, assets.buildContext().slice(0, 3000), { name: project.name, ideaText: title })
      activity('brief', `Brief created: ${title} → ${project.name}`)
      return db.prepare(`SELECT * FROM briefs ORDER BY id DESC LIMIT 1`).get()
    },

    'briefs:list': ({ projectId }) => db.prepare(`SELECT * FROM briefs WHERE project_id = ? ORDER BY id DESC`).all(projectId),
    'briefs:content': ({ id }) => db.prepare(`SELECT * FROM briefs WHERE id = ?`).get(id),

    'term:spawn': ({ projectId, tool, cols, rows, model }) => {
      const project = getProject(projectId)
      if (!project) return null
      return sessions.start({ project, tool: tool || project.tool, cols, rows, model: model || null })
    },

    'term:write': ({ projectId, data }) => sessions.write(projectId, data),
    'term:resize': ({ projectId, cols, rows }) => sessions.resize(projectId, cols, rows),
    'term:kill': ({ projectId }) => sessions.kill(projectId),
    'term:list': () => sessions.list(),

    'autopilot:run': ({ projectId, tool, prompt, extra, skipPerms, resume, model, continueChat, fbAccountId }) => {
      const project = getProject(projectId)
      if (!project) return null
      let envExtra = null
      if (fbAccountId) {
        try {
          const cred = fb.tokenFor(fbAccountId)
          if (cred) {
            envExtra = { FB_PAGE_ID: cred.pageId, FB_PAGE_TOKEN: cred.token, FB_API_VERSION: cred.apiVersion }
          }
        } catch {}
      }
      const brief = db.prepare(`SELECT * FROM briefs WHERE project_id = ? ORDER BY id DESC LIMIT 1`).get(projectId)
      const fullPrompt = buildPrompt({
        briefText: brief ? `## ${brief.title}\n${(brief.content_md || '').slice(0, 8000)}` : '',
        assetContext: assets.buildContext(),
        extra: prompt || '',
      })
      if (!envExtra && project.slug === 'meme-studio' && /ytclip\.py|memepipeline\.py|fbpost\.py/.test(fullPrompt || '')) {
        let aid = Number(settings.get('meme_sched_account') || 0)
        if (!aid) {
          const row = db.prepare(`SELECT id FROM facebook_accounts WHERE status = 'verified' ORDER BY id DESC LIMIT 1`).get()
          if (row) aid = row.id
        }
        if (aid) {
          try {
            const cred = fb.tokenFor(aid)
            if (cred) envExtra = { FB_PAGE_ID: cred.pageId, FB_PAGE_TOKEN: cred.token, FB_API_VERSION: cred.apiVersion }
          } catch {}
        }
      }
      return runner.start({ project, tool, prompt: fullPrompt, skipPerms: skipPerms === true, resume: resume || null, model: model || null, continueChat: continueChat === true, envExtra })
    },

    'autopilot:stop': ({ sessionId }) => runner.stop(sessionId),
    'autopilot:pause': ({ sessionId }) => runner.pause(sessionId),
    'autopilot:resume': ({ sessionId }) => runner.resume(sessionId),
    'autopilot:answer': ({ requestId, behavior, tool, answerText }) => runner.answer(requestId, { behavior, tool, answerText }),
    'autopilot:state': ({ sessionId }) => runner.state(sessionId),
    'pending:asks': () => runner.pendingList(),

    'memes:importText': async ({ text, niche }) => memes.importText(text, niche),
    'memes:importGdoc': async ({ url, niche }) => memes.importGdoc(url, niche),
    'memes:list': ({ niche } = {}) => memes.list(niche),
    'memes:niches': () => memes.niches(),
    'memes:download': async ({ id }) => memes.download(id),
    'memes:downloadAll': () => memes.downloadAll(),
    'memes:delete': ({ id }) => memes.remove(id),
    'memes:flagAd': ({ id }) => memes.flagAd(id),
    'memes:unflag': ({ id }) => memes.unflag(id),
    'memes:youtubeSearch': ({ query, limit }) => memes.youtubeSearch(query, limit),
    'memes:renderMeme': (args) => memes.renderMeme(args || {}),
    'memes:versions': ({ id }) => memes.listVersions(id),
    'memes:publish': (args) => memes.publishMeme(args || {}),
    'meme:reveal': ({ path: p }) => { shell.showItemInFolder(p); return true },
    'memes:openDir': () => { shell.openPath(path.join(DATA_DIR, 'memes')); return true },

    'fb:list': () => fb.list(),
    'fb:forProject': ({ projectId }) => fb.forProject(projectId),
    'fb:save': ({ id, projectId, pageName, pageId, token, apiVersion }) => fb.save({ id, projectId, pageName, pageId, token, apiVersion }),
    'fb:verify': async ({ id }) => fb.verify(id),
    'fb:delete': ({ id }) => fb.remove(id),
    'fb:publishFile': (args) => fb.publishFile(args || {}),
    'skills:list': () => skillCatalog.list(),
    'skills:get': ({ name }) => skillCatalog.get(name),
    'styles:list': () => {
      try { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'config', 'ui-animation-presets.json'), 'utf8')) } catch { return [] }
    },
    'studio:info': ({ slug } = {}) => {
      const p = db.prepare(`SELECT * FROM projects WHERE slug = ?`).get(slug || 'meme-studio')
      const last = db.prepare(`SELECT agent_id FROM sessions WHERE project_id = ? AND agent_id IS NOT NULL ORDER BY id DESC LIMIT 1`).get(p ? p.id : -1)
      return p ? { projectId: p.id, workspace: p.workspace_dir, lastAgentId: last ? last.agent_id : null } : null
    },
    'video:studioFiles': () => {
      const p = db.prepare(`SELECT * FROM projects WHERE slug = 'video-studio'`).get()
      if (!p) return []
      const dir = path.join(p.workspace_dir, 'renders')
      try {
        return fs.readdirSync(dir)
          .filter((f) => /\.(mp4|mov|webm)$/i.test(f))
          .sort()
          .reverse()
          .slice(0, 12)
          .map((f) => ({ name: f, path: path.join(dir, f), mtime: fs.statSync(path.join(dir, f)).mtimeMs }))
      } catch { return [] }
    },
    'static:studioFiles': () => {
      const p = db.prepare(`SELECT * FROM projects WHERE slug = 'static-studio'`).get()
      if (!p) return []
      const dir = path.join(p.workspace_dir, 'renders')
      try {
        return fs.readdirSync(dir)
          .filter((f) => /\.(png|jpg|jpeg|webp)$/i.test(f))
          .sort()
          .reverse()
          .slice(0, 12)
          .map((f) => ({ name: f, path: path.join(dir, f), mtime: fs.statSync(path.join(dir, f)).mtimeMs }))
      } catch { return [] }
    },
    'memestatic:studioFiles': () => {
      const p = db.prepare(`SELECT * FROM projects WHERE slug = 'meme-static-studio'`).get()
      if (!p) return []
      const dir = path.join(p.workspace_dir, 'renders')
      try {
        return fs.readdirSync(dir)
          .filter((f) => /\.(png|jpg|jpeg|webp)$/i.test(f))
          .sort()
          .reverse()
          .slice(0, 12)
          .map((f) => ({ name: f, path: path.join(dir, f), mtime: fs.statSync(path.join(dir, f)).mtimeMs }))
      } catch { return [] }
    },
    'memes:studioFiles': () => {
      const p = db.prepare(`SELECT * FROM projects WHERE slug = 'meme-studio'`).get()
      if (!p) return []
      const dir = path.join(p.workspace_dir, 'renders')
      try {
        return fs.readdirSync(dir)
          .filter((f) => /\.mp4$/i.test(f))
          .sort()
          .reverse()
          .slice(0, 12)
          .map((f) => ({ name: f, path: path.join(dir, f), mtime: fs.statSync(path.join(dir, f)).mtimeMs }))
      } catch { return [] }
    },

    'panic:all': () => {
      const pty = sessions.killAll()
      const runs = runner.stopAll()
      activity('panic', `Panic: stopped ${pty} terminal + ${runs} autopilot run(s)`)
      return { pty, runs }
    },

    'outputs:list': ({ projectId }) => db.prepare(`SELECT * FROM outputs WHERE project_id = ? ORDER BY mtime DESC LIMIT 500`).all(projectId),
    'outputs:rescan': ({ projectId }) => {
      const p = getProject(projectId)
      if (p) outputs.scanProject(p)
      return true
    },
    'output:reveal': ({ path: p }) => { shell.showItemInFolder(p); return true },

    'open:external': ({ url }) => { if (url) shell.openExternal(String(url)); return true },

    'assets:list': () => assets.list(),
    'assets:toggle': ({ id }) => {
      db.prepare(`UPDATE assets SET include_prompt = CASE include_prompt WHEN 1 THEN 0 ELSE 1 END WHERE id = ?`).run(id)
      writeAgentFilesForAll()
      return true
    },
    'assets:refresh': () => { assets.cleanAll(); return true },
    'assets:openDir': () => { shell.openPath(ASSETS_DIR); return true },
    'asset:reveal': ({ path: p }) => { shell.showItemInFolder(p); return true },

    'activities:list': ({ limit = 200 } = {}) => db.prepare(`SELECT * FROM activities ORDER BY id DESC LIMIT ?`).all(limit),
    'activities:clear': () => { db.prepare(`DELETE FROM activities`).run(); return true },

    'settings:get': ({ key }) => settings.get(key),
    'settings:put': ({ key, value }) => { settings.put(key, value); return true },

    'session:events': ({ sessionId, limit = 2000 }) =>
      db.prepare(`SELECT * FROM events WHERE session_id = ? ORDER BY id ASC LIMIT ?`).all(sessionId, limit),

    'sessions:list': ({ projectId } = {}) => {
      const sql = `SELECT s.*, p.name AS project_name, (SELECT COUNT(*) FROM events e WHERE e.session_id = s.id) AS event_count
        FROM sessions s LEFT JOIN projects p ON p.id = s.project_id
        ${projectId ? 'WHERE s.project_id = ?' : ''} ORDER BY s.id DESC LIMIT 300`
      return projectId ? db.prepare(sql).all(projectId) : db.prepare(sql).all()
    },

    'registry:status': () => (registry ? { ...registry.status(), config: registry.config() } : { enabled: false, ready: false }),
    'registry:history': ({ pageId = null, days = null, limit = 100 } = {}) =>
      (registry ? registry.history({ pageId, days: days || undefined, limit }) : { ok: false, error: 'registry unavailable' }),
    'registry:check': ({ pageId = null, sha256 = null, phash = null, sourceUrl = null, sourceTitle = null, days = null, threshold = null } = {}) =>
      (registry ? registry.check({ pageId, sha256, phash, sourceUrl, sourceTitle, days: days || undefined, threshold: threshold || undefined }) : { ok: false, error: 'registry unavailable' }),
    'registry:record': async (entry = {}) => {
      if (!registry) return { ok: false, error: 'registry unavailable' }
      const payload = { ...entry }
      if (entry.filePath && fs.existsSync(entry.filePath)) {
        const fp = await fingerprintFile(ROOT, entry.filePath)
        if (fp.ok) {
          payload.sha256 = fp.sha256; payload.phash = fp.phash; payload.phashFrames = fp.phash_frames
          payload.sizeBytes = fp.size; payload.durationSec = fp.duration; payload.width = fp.width; payload.height = fp.height
        }
      }
      return registry.record(payload)
    },
    'registry:setQc': ({ id = null, sha256 = null, verdict, score = null, reasons = null, fixes = null } = {}) =>
      (registry ? registry.setQc({ id, sha256, verdict, score, reasons, fixes }) : { ok: false, error: 'registry unavailable' }),
    'registry:stats': ({ days = 30 } = {}) =>
      (registry ? registry.stats({ days }) : { ok: false, error: 'registry unavailable' }),
    'registry:assets': ({ pageId = null, studio = null, search = null, limit = 200, offset = 0 } = {}) =>
      (registry ? registry.listAssets({ pageId, studio, search, limit, offset }) : { ok: false, error: 'registry unavailable' }),
    'feedback:add': (entry = {}) =>
      (registry ? registry.addFeedback(entry) : { ok: false, error: 'registry unavailable' }),
    'feedback:list': ({ pageId = null, studio = null, limit = 200 } = {}) =>
      (registry ? registry.listFeedback({ pageId, studio, limit }) : { ok: false, error: 'registry unavailable' }),

    'performance:latest': ({ pageId = null, studio = null, days = 30, from = null, to = null, limit = 200 } = {}) =>
      (performance ? performance.latest({ pageId, studio, days, from, to, limit }) : { ok: false, error: 'performance unavailable' }),
    'performance:digest': ({ pageId = null, days = 30, from = null, to = null } = {}) =>
      (performance ? performance.digest({ pageId, days, from, to }) : { ok: false, error: 'performance unavailable' }),
    'performance:page': ({ pageId = null, days = 30, from = null, to = null } = {}) =>
      (performance ? performance.pageLatest({ pageId, days, from, to }) : { ok: false, error: 'performance unavailable' }),
    'performance:poll': async ({ pageId = null, days = 30 } = {}) =>
      (performance ? performance.poll({ pageId, days }) : { ok: false, error: 'performance unavailable' }),
    'performance:backfill': async ({ pageId = null, days = 90 } = {}) =>
      (performance ? performance.backfill({ pageId, days }) : { ok: false, error: 'performance unavailable' }),
    'performance:pickCsv': async () => {
      const r = await dialog.showOpenDialog(win, {
        title: 'Select the Facebook Content Library CSV export',
        properties: ['openFile'],
        filters: [{ name: 'CSV', extensions: ['csv'] }],
      })
      return { ok: !r.canceled && r.filePaths.length > 0, path: r.filePaths && r.filePaths[0] ? r.filePaths[0] : null }
    },
    'performance:importCsv': async ({ filePath = null, pageId = null } = {}) =>
      (performance ? performance.importCsv({ filePath, pageId }) : { ok: false, error: 'performance unavailable' }),

    'rag:status': () => (registry ? registry.ragStatus() : { enabled: false, configured: false }),
    'rag:setEnabled': ({ enabled } = {}) => {
      try {
        const f = path.join(ROOT, 'data', 'registry.json')
        const cfg = JSON.parse(fs.readFileSync(f, 'utf8'))
        cfg.rag = cfg.rag || {}
        cfg.rag.enabled = Boolean(enabled)
        fs.writeFileSync(f, JSON.stringify(cfg, null, 2))
        if (registry) registry.ensureSchema().catch(() => {})
        return { ok: true, rag: registry ? registry.ragStatus() : {} }
      } catch (e) { return { ok: false, error: e.message } }
    },
    'rag:similar': ({ pageId = null, text = null, days = 180, limit = 5 } = {}) =>
      (performance ? performance.similar({ pageId, text, days, limit }) : { ok: false, error: 'performance unavailable' }),

    // Custom content: upload image(s)/video(s) into the studio workspace.
    'studio:pickCustom': async ({ slug = 'static-studio', kind = 'image' } = {}) => {
      const filters = kind === 'video'
        ? [{ name: 'Video', extensions: ['mp4', 'webm', 'mov', 'mkv', 'm4v'] }]
        : [{ name: 'Image', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }]
      const r = await dialog.showOpenDialog(win, {
        title: 'Select file(s) for custom content (multi-select supported)',
        properties: ['openFile', 'multiSelections'],
        filters,
      })
      if (r.canceled || !r.filePaths.length) return { ok: false, error: 'cancelled' }
      const project = db.prepare(`SELECT * FROM projects WHERE slug = ?`).get(slug)
      const destDir = path.join((project && project.workspace_dir) || DATA_DIR, 'custom')
      fs.mkdirSync(destDir, { recursive: true })
      const files = []
      for (const src of r.filePaths) {
        let dest = path.join(destDir, path.basename(src))
        try {
          if (path.resolve(src) !== path.resolve(dest)) fs.copyFileSync(src, dest)
        } catch (e) { files.push({ path: src, error: 'copy failed: ' + e.message }); continue }
        const ext = path.extname(src).toLowerCase()
        const kindOut = ['.mp4', '.webm', '.mov', '.mkv', '.m4v'].includes(ext) ? 'video' : 'image'
        let size = 0
        try { size = fs.statSync(dest).size } catch {}
        files.push({ path: dest, kind: kindOut, name: path.basename(src), size })
      }
      const ok = files.filter((f) => !f.error)
      return { ok: ok.length > 0, files: ok, kind: ok[0] ? ok[0].kind : kind }
    },

    'create:list': () => createStudio.list(),
    'create:generate': (args) => createStudio.generate(args || {}),
    'create:publish': (args) => createStudio.publish(args || {}),
    'create:discard': ({ id }) => createStudio.discard({ id }),
    'create:info': () => createStudio.info(),
    'create:pickAssets': async ({ kind = 'image' } = {}) => handlers['studio:pickCustom']({ slug: 'create-studio', kind }),

    // Repo Launch — make a launch video for a project repo already on this machine.
    'repo:info': () => repoLaunch.info(),
    'repo:list': () => repoLaunch.list(),
    'repo:pick': async () => {
      const r = await dialog.showOpenDialog(win, {
        title: 'Select a project folder already on this device',
        buttonLabel: 'Use this folder',
        properties: ['openDirectory'],
      })
      if (r.canceled || !r.filePaths.length) return { ok: false, error: 'cancelled' }
      return repoLaunch.addRepo({ dir: r.filePaths[0] })
    },
    'repo:inspect': ({ dir }) => repoLaunch.inspectPath(dir),
    'repo:addPath': ({ dir, name }) => repoLaunch.addRepo({ dir, name }),
    'repo:remove': ({ id }) => repoLaunch.removeRepo({ id }),
    'repo:open': ({ path: p }) => { if (p) shell.openPath(p); return true },
    'repo:generate': (args) => repoLaunch.generate(args || {}),
    'repo:discard': ({ id }) => repoLaunch.discard({ id }),
  }

  function writeAgentFilesForAll() {
    const ctx = assets.buildContext().slice(0, 3000)
    for (const p of db.prepare(`SELECT * FROM projects`).all()) {
      writeAgentFiles(p.workspace_dir, ctx, { name: p.name, ideaText: '' })
    }
  }

  for (const [ch, fn] of Object.entries(handlers)) {
    const isAsync = fn.constructor.name === 'AsyncFunction'
    if (isAsync) {
      ipcHandle(ch, async (event, args) => {
        try { return await fn(args || {}) } catch (e) { console.error(`[ipc:${ch}]`, e); return { error: e.message } }
      })
    } else {
      ipcHandle(ch, (event, args) => {
        try { return fn(args || {}) } catch (e) { console.error(`[ipc:${ch}]`, e); return { error: e.message } }
      })
    }
  }

  return { activity, emit, defaultPrompt: buildPrompt }
}

function ipcHandle(channel, fn) {
  ipcMain.handle(channel, fn)
}

module.exports = { register }
