'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { execFile } = require('node:child_process')
const { MEMES_DIR, ROOT, nowIso, slugify } = require('./util')

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36 VideoHarness/0.1'
const URL_RE = /(https?:\/\/[^\s"',)\]<>]+)/g
const AD_RE = /\b(ads|ad)\b|sponsored|advert|promotional|promo\b|বিজ্ঞাপন|প্রোমো|pre-roll|pre-roll/i
const SITE_MAP = [
  [/vlipsy/i, 'https://vlipsy.com/search?q=', true],
  [/yarn/i, 'https://getyarn.io/yarn-find?text=', true],
  [/giphy/i, 'https://giphy.com/search/', true],
  [/playphrase/i, 'https://www.playphrase.me/#/search?q=', true],
  [/memeswala|memes wala/i, 'https://memeswala.com/', false],
  [/indian meme/i, 'https://indianmemetemplates.com/', false],
  [/memes\.co/i, 'https://memes.co.in/', false],
  [/capcut/i, 'https://www.capcut.com/', false],
]

function createMemes({ db, emit, fb, recordAsset }) {
  const ins = db.prepare(`
    INSERT INTO memes (niche, title, source_url, status, created_at)
    VALUES (?,?,?, 'new', ?)
  `)
  const byUrl = db.prepare(`SELECT id FROM memes WHERE source_url = ?`)
  const isYt = (u) => /youtube\.com|youtu\.be/i.test(String(u || ''))
  const OUT_DIR = path.join(MEMES_DIR, 'out')
  const pad = (n) => String(n).padStart(4, '0')

  function runCmd(cmd, args, opts = {}) {
    return new Promise((resolve) => {
      execFile(cmd, args, {
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024,
        timeout: opts.timeout || 600000,
      }, (err, stdout, stderr) => {
        if (!err) return resolve({ ok: true, status: 0, stdout: stdout || '', stderr: stderr || '' })
        resolve({
          ok: false,
          status: typeof err.code === 'number' ? err.code : 1,
          stdout: stdout || '',
          stderr: err.stderr || stderr || String(err.message || 'command failed'),
        })
      })
    })
  }

  async function probeDuration(file) {
    const r = await runCmd('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { timeout: 30000 })
    const v = Number((r.stdout || '').trim())
    if (!r.ok || !isFinite(v) || v <= 0) return null
    return v
  }

  async function probeHeight(file) {
    const r = await runCmd('ffprobe', ['-v', 'error', '-show_entries', 'stream=height', '-of', 'csv=p=0', file], { timeout: 30000 })
    const v = Number((r.stdout || '').trim())
    if (!r.ok || !isFinite(v)) return null
    return v
  }

  async function pythonForCaptions() {
    const fallback = process.platform === 'win32' ? 'python' : 'python3'
    const candidates = [
      process.env.MEME_PYTHON,
      fallback,
    ].filter(Boolean)
    for (const c of candidates) {
      try {
        const r = await runCmd(c, ['-c', 'import PIL'], { timeout: 15000 })
        if (r.ok) return c
      } catch {}
    }
    return fallback
  }

  function extractLines(text) {
    return String(text || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 1)
  }

  async function importText(text, niche) {
    let count = 0
    let skipped = 0
    for (const line of extractLines(text)) {
      const urls = line.match(URL_RE)
      if (!urls || !urls.length) continue
      if (AD_RE.test(line)) { skipped++; continue }
      let title = line.replace(URL_RE, '').trim()
      if (!title) title = urls[0]
      for (const url of urls) {
        if (byUrl.get(url)) continue
        ins.run(niche || 'general', title.slice(0, 200), url, nowIso())
        count++
      }
    }
    if (count || skipped) {
      emit('memes:changed', { count })
      emit('activities', { kind: 'memes', message: `Imported ${count} clip link(s)${niche ? ' for “' + niche + '”' : ''}${skipped ? `, skipped ${skipped} with ad keywords` : ''}` })
    }
    return count
  }

  async function importGdoc(url, niche) {
    const m = url.match(/\/document\/d\/([\w-]+)/)
    if (!m) throw new Error('Not a Google Doc URL')
    const exportUrl = `https://docs.google.com/document/d/${m[1]}/export?format=txt`
    const res = await fetch(exportUrl, { headers: { 'User-Agent': UA } })
    if (!res.ok) throw new Error(`Google Doc HTTP ${res.status}`)
    const text = await res.text()
    const count = await importText(text, niche)
    let siteCount = 0
    const kw = encodeURIComponent(String(niche || 'meme').trim())
    for (const line of extractLines(text)) {
      if (URL_RE.test(line)) continue
      for (const [re, template, searchable] of SITE_MAP) {
        if (re.test(line) && !byUrl.get(searchable ? template + kw : template)) {
          const title = searchable ? `${line.slice(0, 60)} — ${niche || kw}` : line.slice(0, 80)
          ins.run(niche || 'general', title, searchable ? template + kw : template, nowIso())
          siteCount++
        }
      }
    }
    emit('activities', { kind: 'memes', message: `Parsed Google Doc meme source list (+${siteCount} source sites)` })
    return count + siteCount
  }

  function classify(url) {
    if (/media\.giphy\.com|i\.giphy\.com|media\.tenor\.com/i.test(url)) return 'giphy'
    if (/\.(mp4|webm|mov|m4v|mkv)(\?|$)/i.test(url)) return 'direct'
    return 'page'
  }

  function download(id) {
    const row = db.prepare(`SELECT * FROM memes WHERE id = ?`).get(id)
    if (!row) return { ok: false, error: 'not found' }
    if (!row.local_path && row.status === 'downloaded') return { ok: true }
    return fetchAndSave(row)
  }

  async function fetchAndSave(row) {
    if (isYt(row.source_url)) return ytDlpSave(row)
    let res
    try {
      res = await fetch(row.source_url, {
        headers: { 'User-Agent': UA, Referer: row.source_url },
        redirect: 'follow',
      })
    } catch (e) {
      db.prepare(`UPDATE memes SET status='failed', error=? WHERE id=?`).run(String(e.message).slice(0, 300), row.id)
      return { ok: false, error: e.message }
    }
    const type = (res.headers.get('content-type') || '').toLowerCase()
    const len = Number(res.headers.get('content-length') || 0)
    if (!res.ok && !type.includes('video/')) {
      db.prepare(`UPDATE memes SET status='failed', error=? WHERE id=?`).run(`HTTP ${res.status}`, row.id)
      return { ok: false, error: `HTTP ${res.status}` }
    }
    let ext = ''
    if (type.includes('mp4') || /\.mp4(\?|$)/i.test(row.source_url)) ext = '.mp4'
    else if (type.includes('webm') || /\.webm(\?|$)/i.test(row.source_url)) ext = '.webm'
    else if (type.includes('quicktime') || /\.mov(\?|$)/i.test(row.source_url)) ext = '.mov'
    else ext = '.mp4'
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length < 8000) {
      db.prepare(`UPDATE memes SET status='failed', error=? WHERE id=?`).run('reply too small (likely JS-blocked page)', row.id)
      return { ok: false, error: 'reply too small (likely JS-blocked page)' }
    }
    fs.mkdirSync(MEMES_DIR, { recursive: true })
    const file = path.join(MEMES_DIR, `${String(row.id).padStart(4, '0')}-${slugify(row.title || 'clip')}${ext}`)
    fs.writeFileSync(file, buf)
    let duration = null
    try {
      duration = await probeDuration(file)
      if (duration == null) throw new Error('not a valid video file')
    } catch (validationError) {
      try { fs.rmSync(file, { force: true }) } catch {}
      db.prepare(`UPDATE memes SET status='failed', error=? WHERE id=?`).run('invalid video data (could not probe — source may serve an error page)', row.id)
      return { ok: false, error: validationError.message || 'invalid video' }
    }
    const min = getSetting('meme_min_duration', 2)
    const max = getSetting('meme_max_duration', 30)
    if (duration < min || duration > max) {
      return adReject(row, `duration ${duration.toFixed(1)}s outside ${min}–${max}s (likely ad/trailer)`, file)
    }
    db.prepare(`UPDATE memes SET local_path=?, ext=?, size=?, duration=?, status='downloaded', error=NULL WHERE id=?`)
      .run(file, ext.replace('.', ''), buf.length, duration, row.id)
    emit('memes:changed', { id: row.id })
    emit('activities', { kind: 'memes', message: `Downloaded meme clip: ${row.title || row.source_url}` })
    return { ok: true, path: file, duration, size: buf.length }
  }

  function getSetting(key, def) {
    const row = db.prepare(`SELECT value FROM settings WHERE key = ?`).get(key)
    const v = row ? Number(row.value) : NaN
    return isNaN(v) ? def : v
  }

  function adReject(row, reason, file) {
    if (file) { try { fs.rmSync(file, { force: true }) } catch {} }
    db.prepare(`UPDATE memes SET status='ad', error=?, local_path=NULL, size=NULL WHERE id=?`).run(reason, row.id)
    emit('activities', { kind: 'memes', message: `Skipped as ad: ${row.title || row.source_url} (${reason})` })
    return { ok: false, ad: true, error: reason }
  }

  function flagAd(id) {
    const row = db.prepare(`SELECT * FROM memes WHERE id = ?`).get(id)
    if (!row) return false
    if (row.local_path) { try { fs.rmSync(row.local_path, { force: true }) } catch {} }
    db.prepare(`UPDATE memes SET status='ad', error='flagged by user', local_path=NULL, size=NULL WHERE id=?`).run(id)
    emit('memes:changed', { id })
    return true
  }

  function unflag(id) {
    db.prepare(`UPDATE memes SET status='new', error=NULL WHERE id=?`).run(id)
    emit('memes:changed', { id })
    return true
  }

  async function ytDlpSave(row) {
    fs.mkdirSync(MEMES_DIR, { recursive: true })
    const base = path.join(MEMES_DIR, `${pad(row.id)}-${slugify(row.title || 'clip')}`)
    const clean = base.replace(/\.(mp4|webm)$/, '')
    const args = [
      '--no-playlist',
      '-f', 'bv*[height<=720]+ba/b[height<=720]',
      '--merge-output-format', 'mp4',
      '--download-sections', '*0-20',
      '--force-keyframes-at-cuts',
      '-o', clean + '.%(ext)s',
      '--newline',
      row.source_url,
    ]
    const r = await runCmd('yt-dlp', args, { timeout: 300000 })
    const found = (r.stdout || '').split('\n').filter((l) => /Destination:|\]/i.test(l)).slice(-2).join(' ')
    if (!r.ok) {
      db.prepare(`UPDATE memes SET status='failed', error=? WHERE id=?`).run(String(r.stderr || 'yt-dlp failed').slice(0, 300), row.id)
      return { ok: false, error: (r.stderr || 'yt-dlp failed').slice(0, 200) }
    }
    const candidates = fs.readdirSync(MEMES_DIR).filter((f) => f.startsWith(pad(row.id) + '-'))
    const file = candidates.map((f) => path.join(MEMES_DIR, f)).find((f) => /\.(mp4|webm|mkv)$/i.test(f)) || candidates.map((f) => path.join(MEMES_DIR, f))[0]
    if (!file) {
      db.prepare(`UPDATE memes SET status='failed', error='no file from yt-dlp' WHERE id=?`).run(row.id)
      return { ok: false, error: 'no file from yt-dlp: ' + found }
    }
    let duration = null
    try {
      duration = await probeDuration(file)
      if (duration == null) throw new Error('invalid video')
    } catch {
      try { fs.rmSync(file, { force: true }) } catch {}
      db.prepare(`UPDATE memes SET status='failed', error='yt download invalid' WHERE id=?`).run(row.id)
      return { ok: false, error: 'invalid video from yt-dlp' }
    }
    const min = getSetting('meme_min_duration', 2)
    const max = getSetting('meme_max_duration', 30)
    if (duration < min || duration > max) {
      return adReject(row, `duration ${duration.toFixed(1)}s outside ${min}–${max}s (likely ad/trailer)`, file)
    }
    db.prepare(`UPDATE memes SET local_path=?, ext='mp4', size=?, duration=?, status='downloaded', error=NULL WHERE id=?`)
      .run(file, fs.statSync(file).size, duration, row.id)
    emit('memes:changed', { id: row.id })
    return { ok: true, path: file, duration, size: fs.statSync(file).size }
  }

  async function youtubeSearch(query, limit = 8) {
    const args = ['--dump-json', '--flat-playlist', '--no-playlist', `ytsearch${Math.min(20, Math.max(1, limit))}:${query}`]
    const r = await runCmd('yt-dlp', args, { timeout: 120000 })
    if (!r.ok) throw new Error(String(r.stderr || 'yt-dlp failed').slice(0, 300))
    let count = 0
    const out = []
    for (const line of String(r.stdout).split('\n')) {
      if (!line.trim()) continue
      try {
        const d = JSON.parse(line)
        const url = d.webpage_url || d.url
        if (!url) continue
        out.push({ title: d.title, duration: d.duration || null, url })
        if (!byUrl.get(url)) {
          ins.run(query, (d.title || url).slice(0, 200), url, nowIso())
          count++
        }
      } catch {}
    }
    if (count) {
      emit('memes:changed', { count })
      emit('activities', { kind: 'memes', message: `YouTube search “${query}” → ${count} new clip candidate(s)` })
    }
    return { count, results: out.slice(0, limit) }
  }

  async function downloadAll() {
    const rows = db.prepare(`SELECT * FROM memes WHERE status != 'downloaded' AND status != 'ad'`).all()
    const results = []
    for (const r of rows) results.push(await fetchAndSave(r))
    return { queued: rows.length, results }
  }

  function listVersions(id) {
    fs.mkdirSync(OUT_DIR, { recursive: true })
    const prefix = pad(id) + '-'
    return fs.readdirSync(OUT_DIR)
      .filter((f) => f.startsWith(prefix) && /\.mp4$/i.test(f))
      .sort()
      .map((f) => {
        const m = f.match(/v(\d+)\.mp4$/i)
        return { version: m ? parseInt(m[1], 10) || 0 : 0, path: path.join(OUT_DIR, f) }
      })
  }

  function captions(text, out, w, maxH, fontSize) {
    return (async () => {
      const py = await pythonForCaptions()
      const capScript = path.join(ROOT, 'scripts', 'caption.py')
      const r = await runCmd(py, [
        capScript, '--text', String(text || ''), '--out', out,
        '--w', String(w), '--max-h', String(maxH),
        '--font-size', String(fontSize || 64),
      ], { timeout: 30000 })
      if (!r.ok) throw new Error('caption render failed: ' + String(r.stderr || '').slice(0, 200))
      return r
    })()
  }

  async function renderMeme({ id, topText = '', bottomText = '', width = 1080, height = 1080, fontSize }) {
    const row = db.prepare(`SELECT * FROM memes WHERE id = ?`).get(id)
    if (!row || !row.local_path) throw new Error('clip not downloaded yet')
    const W = width === 1080 ? 1080 : Number(width) || 1080
    const H = height === 1920 ? 1920 : Number(height) || 1080
    const fs2 = Number(fontSize) || Math.round(W * 0.055)
    fs.mkdirSync(OUT_DIR, { recursive: true })
    const versions = listVersions(id)
    const ver = versionCounter(id)
    const out = path.join(OUT_DIR, `${pad(id)}-${slugify(row.title || 'meme')}-v${String(ver).padStart(2, '0')}.mp4`)
    const capTop = path.join(OUT_DIR, `.cap-${pad(id)}-${ver}-t.png`)
    const capBot = path.join(OUT_DIR, `.cap-${pad(id)}-${ver}-b.png`)
    try {
      if (topText.trim()) await captions(topText, capTop, W, Math.round(H * 0.28), fs2)
      if (bottomText.trim()) await captions(bottomText, capBot, W, Math.round(H * 0.28), fs2)
    } catch (e) {
      try { fs.rmSync(capTop, { force: true }); fs.rmSync(capBot, { force: true }) } catch {}
      throw e
    }
    const scaleCrop = `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}[bg]`
    const yTop = Math.round(H * 0.045)
    const yBot = Math.round(H * 0.045)
    const inputs = ['-i', row.local_path]
    const fc = [scaleCrop]
    let last = 'bg'
    let idx = 1
    if (topText.trim()) {
      inputs.push('-loop', '1', '-i', capTop)
      fc.push(`[${last}][${idx}:v]overlay=x=0:y=${yTop}[o${idx}]`)
      last = `o${idx}`
      idx++
    }
    if (bottomText.trim()) {
      inputs.push('-loop', '1', '-i', capBot)
      const ch = (await probeHeight(capBot)) || Math.round(H * 0.12)
      fc.push(`[${last}][${idx}:v]overlay=x=0:y=${H - ch - yBot}[o${idx}]`)
      last = `o${idx}`
    }
    const args = ['-y', ...inputs, '-filter_complex', fc.join(';'), '-map', `[${last}]`, '-map', '0:a?',
      '-t', '20', '-c:v', 'libx264', '-preset', 'fast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', out]
    const rr = await runCmd('ffmpeg', args, { timeout: 600000 })
    try { fs.rmSync(capTop, { force: true }); fs.rmSync(capBot, { force: true }) } catch {}
    if (!rr.ok) throw new Error('ffmpeg render failed: ' + String(rr.stderr || '').split('\n').slice(-3).join(' ').slice(0, 300))
    db.prepare(`UPDATE memes SET render_path=? WHERE id=?`).run(out, id)
    emit('memes:changed', { id: row.id })
    emit('activities', { kind: 'memes', message: `Rendered meme v${ver} from “${row.title}”` })
    return { path: out, version: ver, versions: listVersions(id) }
  }

  function versionCounter(id) {
    fs.mkdirSync(OUT_DIR, { recursive: true })
    const count = listVersions(id).length
    return count + 1
  }

  async function publishMeme({ id, accountId, description, path: fileOverride } = {}) {
    const row = db.prepare(`SELECT * FROM memes WHERE id = ?`).get(id)
    const file = fileOverride || (row && row.render_path) || (row && row.local_path)
    if (!row || !file || !fs.existsSync(file)) throw new Error('rendered meme missing — render it first')
    let account = null
    try { account = fb.tokenFor(accountId) } catch (e) { throw new Error('stored credential not readable') }
    if (!account) throw new Error('facebook account not found')
    const fd = new FormData()
    fd.append('access_token', account.token)
    fd.append('description', String(description || row.title || 'meme').slice(0, 2200))
    fd.append('source', new Blob([fs.readFileSync(file)]), path.basename(file))
    const res = await fetch(`https://graph.facebook.com/${account.apiVersion}/${account.pageId}/videos`, { method: 'POST', body: fd })
    const j = await res.json()
    if (!res.ok || j.error) throw new Error(String((j.error && j.error.message) || 'Graph HTTP ' + res.status).slice(0, 240))
    db.prepare(`UPDATE memes SET post_id=?, permalink=?, published_at=? WHERE id=?`).run(j.id, j.permalink_url || '', nowIso(), id)
    emit('activities', { kind: 'memes', message: `Published meme “${row.title}” → post ${j.id}` })
    if (recordAsset) {
      try {
        await recordAsset({
          pageId: account.pageId, studio: 'meme',
          topic: row.title, title: row.title,
          caption: String(description || row.title || ''), cta: null,
          sourceUrl: row.source_url, sourceTitle: row.title,
          sourceScene: row.niche, sourceActor: row.niche,
          filePath: file, status: 'published', postId: j.id,
          permalink: j.permalink_url || '', postedAt: nowIso(),
          runId: 'meme:' + id,
        })
      } catch (e) { emit('activities', { kind: 'registry', message: 'registry record failed: ' + e.message }) }
    }
    return { post_id: j.id, permalink: j.permalink_url || '' }
  }

  function list(niche) {
    if (niche) return db.prepare(`SELECT * FROM memes WHERE niche = ? ORDER BY id DESC LIMIT 500`).all(niche)
    return db.prepare(`SELECT * FROM memes ORDER BY id DESC LIMIT 500`).all()
  }

  function niches() {
    return db.prepare(`SELECT niche, COUNT(*) c FROM memes GROUP BY niche ORDER BY c DESC`).all()
  }

  function remove(id) {
    const row = db.prepare(`SELECT * FROM memes WHERE id = ?`).get(id)
    if (row && row.local_path) {
      try { fs.rmSync(row.local_path, { force: true }) } catch {}
    }
    db.prepare(`DELETE FROM memes WHERE id = ?`).run(id)
    emit('memes:changed', {})
    return true
  }

  return { importText, importGdoc, download, downloadAll, list, niches, remove, classify, flagAd, unflag, youtubeSearch, renderMeme, listVersions, publishMeme }
}

module.exports = { createMemes }
