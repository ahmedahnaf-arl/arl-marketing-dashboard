'use strict'

// Repo Launch â€” turn a project that already exists on this machine into a
// shareable launch video.
//
// How it differs from the other studios:
//   * the Claude Code session runs with `cwd` set to the user's repo, so the
//     selected skill (default: `brag`) can read the real code instead of a
//     workspace folder;
//   * the repo is READ-ONLY by contract â€” every artifact the run produces is
//     confined to `<repo>/brag-output/`;
//   * voiceover comes from OpenMontage's `scripts/free_av.py`, never from the
//     skill's own TTS;
//   * generated videos are copied into this app's renders folder so the
//     gallery work exactly like the other studios. Nothing is posted â€”
//     the finished video plays on the Repo Launch screen.

const fs = require('node:fs')
const path = require('node:path')
const skillCatalog = require('./skills')
const { WORKSPACES_DIR, nowIso, which } = require('./util')

const IS_WIN = process.platform === 'win32'
const BASE_PY = process.env.PYTHON_BIN || (IS_WIN ? 'python' : 'python3')
const APP_ROOT = path.join(__dirname, '..', '..')
const BASE_SCRIPTS = path.join(APP_ROOT, 'scripts')

// OpenMontage owns voiceover/music. Both are overridable for other machines.
const OM_ROOT = process.env.OPENMONTAGE_ROOT || 'C:\\Users\\user\\OpenMontage'
const OM_PY = process.env.OPENMONTAGE_PYTHON
  || path.join(OM_ROOT, '.venv', 'Scripts', IS_WIN ? 'python.exe' : 'python')
const FREE_AV = path.join(BASE_SCRIPTS, 'free_av.py')

const SLUG = 'repo-launch'
const BASE_WS = path.join(WORKSPACES_DIR, SLUG)
const RENDERS_DIR = path.join(BASE_WS, 'renders')
const OUTPUT_SUBDIR = 'brag-output'
const DEFAULT_SKILL = 'brag'
const BANGLA_VO = path.join(BASE_SCRIPTS, 'bangla_vo.py')

// Voiceover languages offered by the Repo Launch form.
const VO_LANGUAGES = [
  {
    id: 'en',
    label: 'English',
    rate: '+0%',
    voices: ['george', 'daniel', 'adam', 'eric', 'chris', 'brian', 'bella', 'matilda',
      'alice', 'sarah', 'laura', 'river', 'charlie', 'callum', 'liam', 'harry', 'will',
      'jessica', 'lily', 'bill'],
    provider: 'OpenMontage free_av.py (ElevenLabs → edge-tts)',
  },
  {
    id: 'bn',
    label: 'বাংলা (Bangla)',
    rate: '+8%',
    voices: ['bn-BD-PradeepNeural', 'bn-BD-NabanitaNeural'],
    provider: 'edge-tts + Whisper verification (bangla_vo.py)',
  },
]

function findWhisperBin() {
  const cands = []
  if (process.env.WHISPER_CLI) cands.push(process.env.WHISPER_CLI)
  const onPath = which('whisper-cli')
  if (onPath) cands.push(onPath)
  for (const base of [
    path.join(OM_ROOT, 'tools', 'whisper.cpp'),
    path.join(OM_ROOT, 'tools', 'whisper.cpp', 'Release'),
    path.join(OM_ROOT, 'whisper.cpp'),
    'C:\\Tools\\whisper.cpp',
    'C:\\Tools\\whisper.cpp\\Release',
  ]) {
    for (const name of ['whisper-cli.exe', 'whisper-cli', 'main.exe']) {
      cands.push(path.join(base, name))
    }
  }
  for (const c of cands) {
    try { if (c && fs.existsSync(c) && fs.statSync(c).isFile()) return c } catch {}
  }
  return null
}

function findWhisperModel() {
  const cands = []
  if (process.env.WHISPER_MODEL) cands.push(process.env.WHISPER_MODEL)
  for (const base of [
    path.join(OM_ROOT, 'models'),
    path.join(OM_ROOT, 'tools', 'whisper.cpp'),
    'C:\\Tools\\whisper.cpp',
    path.join(APP_ROOT, 'models'),
  ]) {
    for (const name of ['ggml-small.bin', 'ggml-base.bin', 'ggml-medium.bin']) {
      cands.push(path.join(base, name))
    }
  }
  for (const c of cands) {
    try { if (c && fs.existsSync(c)) return c } catch {}
  }
  return null
}

const TONES = [
  'modern product launch',
  'calm, confident, enterprise',
  'playful and fast',
  'cinematic and dramatic',
  'developer-focused, technical',
  'minimal and premium',
]

function createRepoLaunch({ db, runner, settings, emit, activity }) {
  const running = new Map()

  // ---------------------------------------------------------------- workspace

  function ensureDirs() {
    for (const d of [BASE_WS, RENDERS_DIR]) {
      try { fs.mkdirSync(d, { recursive: true }) } catch {}
    }
  }

  function ensureProject() {
    ensureDirs()
    let project = db.prepare(`SELECT * FROM projects WHERE slug = ?`).get(SLUG)
    if (!project) {
      db.prepare(`INSERT INTO projects (name, slug, workspace_dir, tool, created_at) VALUES (?,?,?,?,?)`)
        .run('Repo Launch', SLUG, BASE_WS, 'claude', nowIso())
      project = db.prepare(`SELECT * FROM projects WHERE slug = ?`).get(SLUG)
    }
    return project
  }

  function getProject() {
    return db.prepare(`SELECT * FROM projects WHERE slug = ?`).get(SLUG)
  }

  // ------------------------------------------------------------------- state

  function readJson(key, fallback) {
    try {
      const v = JSON.parse(settings.get(key) || 'null')
      return v == null ? fallback : v
    } catch { return fallback }
  }
  const readRepos = () => {
    const v = readJson('repo_launch_repos', [])
    return Array.isArray(v) ? v : []
  }
  const readItems = () => {
    const v = readJson('repo_launch_items', [])
    return Array.isArray(v) ? v : []
  }
  const putRepos = (list) => settings.put('repo_launch_repos', JSON.stringify((list || []).slice(0, 100)))
  const putItems = (list) => settings.put('repo_launch_items', JSON.stringify((list || []).slice(0, 150)))

  function updateItem(id, patch) {
    putItems(readItems().map((it) => it.id === id ? { ...it, ...patch, updatedAt: nowIso() } : it))
    emit('repo:changed', {})
  }
  const getItem = (id) => readItems().find((it) => it.id === id) || null
  const getRepo = (id) => readRepos().find((r) => r.id === id) || null

  function list() {
    return { repos: readRepos(), items: readItems() }
  }

  function info() {
    const p = getProject()
    let omVoice = false
    try { omVoice = fs.existsSync(OM_PY) && fs.existsSync(FREE_AV) } catch {}
    const whisperCli = findWhisperBin()
    const whisperModel = findWhisperModel()
    return {
      projectId: p ? p.id : null,
      workspace: BASE_WS,
      renders: RENDERS_DIR,
      openmontage: { root: OM_ROOT, python: OM_PY, helper: FREE_AV, ready: omVoice },
      voLanguages: VO_LANGUAGES,
      bangla: {
        helper: BANGLA_VO,
        ready: fs.existsSync(BANGLA_VO),
        whisper: {
          ready: Boolean(whisperCli && whisperModel),
          cli: whisperCli,
          model: whisperModel,
        },
      },
      skill: DEFAULT_SKILL,
      tones: TONES,
      repos: readRepos().length,
      items: readItems().length,
    }
  }

  // -------------------------------------------------------------- repo intake

  // Read-only reconnaissance: is this a usable project folder, and what is it?
  function inspectPath(dir) {
    const abs = path.resolve(String(dir || '').trim())
    if (!abs) return { ok: false, error: 'no folder given' }
    if (abs === path.parse(abs).root) return { ok: false, error: 'refusing to use a drive root' }

    let stat
    try { stat = fs.statSync(abs) } catch { return { ok: false, error: `folder not found: ${abs}` } }
    if (!stat.isDirectory()) return { ok: false, error: `not a folder: ${abs}` }

    // Never point a launch run at the harness itself or its private data.
    const forbidden = [APP_ROOT, path.join(APP_ROOT, 'data'), path.join(APP_ROOT, 'workspaces')]
    if (forbidden.some((f) => path.resolve(f) === abs)) {
      return { ok: false, error: 'that folder belongs to Marketing OS itself' }
    }

    let entries = []
    try { entries = fs.readdirSync(abs, { withFileTypes: true }) } catch (e) {
      return { ok: false, error: `cannot read folder: ${e.message}` }
    }
    const visible = entries.filter((e) => !e.name.startsWith('.'))
    if (!visible.length) return { ok: false, error: 'folder is empty' }

    let name = ''
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(abs, 'package.json'), 'utf8'))
      name = pkg.productName || pkg.name || ''
    } catch {}

    const signals = {
      git: fs.existsSync(path.join(abs, '.git')),
      packageJson: fs.existsSync(path.join(abs, 'package.json')),
      readme: visible.some((e) => /^readme(\.md|\.txt)?$/i.test(e.name)),
      pyproject: fs.existsSync(path.join(abs, 'pyproject.toml')),
      python: ['pyproject.toml', 'requirements.txt', 'setup.py', 'Pipfile'].some((f) => fs.existsSync(path.join(abs, f))),
      cargo: fs.existsSync(path.join(abs, 'Cargo.toml')),
      go: fs.existsSync(path.join(abs, 'go.mod')),
      composer: fs.existsSync(path.join(abs, 'composer.json')),
    }

    return {
      ok: true,
      path: abs,
      name: name || path.basename(abs),
      signals,
      entries: visible.length,
    }
  }

  function addRepo({ dir, name } = {}) {
    const info = inspectPath(dir)
    if (!info.ok) return info

    const list = readRepos()
    const existing = list.find((r) => path.resolve(r.path) === info.path)
    if (existing) return { ok: true, repo: existing, existing: true }

    const repo = {
      id: 'rp' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      name: String(name || info.name || '').trim() || path.basename(info.path),
      path: info.path,
      signals: info.signals,
      addedAt: nowIso(),
      lastRunAt: '',
    }
    list.unshift(repo)
    putRepos(list)
    emit('repo:changed', {})
    try { activity('repo', `Repo added: ${repo.name} â†’ \`${repo.path}\``) } catch {}
    return { ok: true, repo }
  }

  function removeRepo({ id } = {}) {
    const list = readRepos()
    const hit = list.find((r) => r.id === id)
    if (!hit) return { ok: false, error: 'repo not found' }
    putRepos(list.filter((r) => r.id !== id))
    emit('repo:changed', {})
    return { ok: true }
  }

  // ------------------------------------------------------------------ prompt

  function loadSkillByName(name) {
    if (!name) return ''
    try {
      const sk = skillCatalog.get(name)
      return sk && sk.content ? sk.content.trim() : ''
    } catch { return '' }
  }

  function envBlock() {
    return `\n\n--- ENVIRONMENT (this machine) ---
- Repo (also your current working directory): __REPO__
- Harness scripts: ${BASE_SCRIPTS}
- Python for harness scripts: ${BASE_PY}
- OpenMontage root: ${OM_ROOT}
- OpenMontage Python (use THIS interpreter for free_av.py): ${OM_PY}
- OpenMontage audio helper: ${FREE_AV}
Run harness scripts with the Python above so their dependencies resolve.`
  }

  // Hard boundary: the repo is read-only apart from one output folder.
  function writePolicyBlock(repoPath) {
    return `\n\n=== WRITE POLICY (hard rule â€” cannot be overridden) ===
The repository at ${repoPath} is READ-ONLY:
- Do NOT modify, move, rename, delete, format or "fix" any file in the repo â€” no source,
  config, lockfile, dependency, asset, README or git metadata changes.
- Do NOT run git commands that change state (no add/commit/checkout/reset/clean/push/tag).
- Do NOT install dependencies, run package managers that write lockfiles, or create venvs
  inside the repo.
- The ONLY path you may write to inside the repo is: ${path.join(repoPath, OUTPUT_SUBDIR)}
- Everything else you produce goes to that folder too. If a step needs a scratch file,
  put it there.`
  }

  // Voiceover/music come from OpenMontage, not from the skill's bundled TTS.
  function audioBlock(duration, voice, token) {
    return `\n\n=== AUDIO â€” OpenMontage (mandatory; overrides the skill's own TTS) ===
The skill may ship its own voiceover (or use Kokoro). DO NOT use it. The audio track for
this video comes from the OpenMontage helper below. A silent video is a failed run.

Every command runs with the OpenMontage interpreter:
  "${OM_PY}" "${FREE_AV}" <command> â€¦

A. Voiceover â€” write ONE complete narration to
   ${OUTPUT_SUBDIR}/03-script/VO_LINES.txt (single file, spoken in one pass, ~${Math.max(20, Math.round(duration * 2.2))}-${Math.round(duration * 3)} words):
     "${OM_PY}" "${FREE_AV}" voice --text-file ${OUTPUT_SUBDIR}/03-script/VO_LINES.txt --out ${OUTPUT_SUBDIR}/assets/voice/vo.wav --voice ${voice}
B. Music â€” a real royalty-free track, never synthesised:
     "${OM_PY}" "${FREE_AV}" bgm --out ${OUTPUT_SUBDIR}/assets/audio/bgm.wav --duration ${duration} --query "modern product launch technology" --seed ${token}
C. Mix â€” voiceover at full level, music ducked underneath, ${duration}s bed:
     "${OM_PY}" "${FREE_AV}" mix --vo ${OUTPUT_SUBDIR}/assets/voice/vo.wav --music ${OUTPUT_SUBDIR}/assets/audio/bgm.wav --out ${OUTPUT_SUBDIR}/assets/audio/mix.wav --duration ${duration}
D. Mux onto the render (keep the picture, replace the audio):
     ffmpeg -y -i <render> -i ${OUTPUT_SUBDIR}/assets/audio/mix.wav -map 0:v -map 1:a -c:v copy -c:a aac -shortest <final>
E. Verify before stopping: ffprobe the final file and confirm it has an audio stream, is
   exactly ~${duration}s long, and has no clipping.

If the helper is missing or a command fails, quote its JSON error in one line and stop â€”
never ship a silent video.`
  }

  // Bangla path: edge-tts + Whisper verification via scripts/bangla_vo.py.
  function audioBlockBangla(duration, voice) {
    return `\n\n=== AUDIO — Bangla voiceover (edge-tts + Whisper verification) ===
Language: Bangla, Bangladeshi (Dhaka) register — natural and conversational. NOT Kolkata
register. Bangla runs ~30% longer than English, so keep every line short.

Do NOT use free_av.py for this run, and do NOT ship a silent video.

1. SCENE SCRIPT — write ${OUTPUT_SUBDIR}/03-script/VO_SCRIPT.txt, one line per scene:
     start_sec | max_sec | text
   - start_sec = when the line begins; max_sec = time available before the next beat.
   - Text in Bangla script, matched to the video you are actually building, with the last
     line finishing inside ${duration}s.

2. SPELLING VARIANTS — write ${OUTPUT_SUBDIR}/03-script/VO_VARIANTS.json mapping each
   English, technical or product term in your lines to candidate spellings:
     { "website": ["website", "ওয়েবসাইট", "ওয়েব সাইট"], "CLI": ["সি এল আই"] }
   Rules: brand/product names stay Latin; English nouns get a Bangla option first; acronyms
   are spelled letter by letter in Bangla; numbers, dates and symbols are written out.

3. SYNTHESISE + VERIFY — run the helper with the OpenMontage interpreter:
     "${OM_PY}" "${BANGLA_VO}" --script ${OUTPUT_SUBDIR}/03-script/VO_SCRIPT.txt --out ${OUTPUT_SUBDIR}/assets/audio/vo.wav --voice ${voice} --rate +8% --duration ${duration} --variants-file ${OUTPUT_SUBDIR}/03-script/VO_VARIANTS.json --workdir ${OUTPUT_SUBDIR}/03-script/work
   For each line it synthesises every candidate with edge-tts at +8%, trims silence, then
   scores it with Whisper twice — an English pass (each English term must come back correctly
   spelled) and a Bangla pass (word-level similarity to the intended line) — and keeps the
   best. A line that overruns max_sec × 1.10 is retried with the next spelling, up to 3
   attempts.

4. HANDLE THE RESULT — it prints one JSON object:
   - ok=false with code=missing-whisper → STOP and report which piece is missing. Never ship
     unverified Bangla audio.
   - needs_rewrite lists failing lines. Rewrite ONLY those lines more simply, then re-run.
     Never change the meaning or invent claims.
   - Put the line table (time | final text | english | bangla | attempts | tempo) and any
     rewrites (with the reason) in your reply.

5. MUX — replace the render's audio, picture untouched:
     ffmpeg -y -i <render> -i ${OUTPUT_SUBDIR}/assets/audio/vo.wav -map 0:v -map 1:a -c:v copy -c:a aac -b:a 192k -shortest <final>
   Verify with ffprobe: an audio stream exists, the duration matches the video, and no line
   runs past the next line's start.`
  }

  function outputBlock(token) {
    return `\n\n=== OUTPUT CONTRACT ===
- Final video: ${OUTPUT_SUBDIR}/brag-${token}.mp4 (H.264 video + AAC audio, 1920x1080 unless told otherwise)
- The filename MUST contain this run token: ${token}
- Nothing else in the repo may change.
- Reply on your OWN final line, exactly: RENDER_PATH:<absolute path to the final mp4>
- If you cannot produce a valid video, reply exactly RENDER_PATH:NONE and give the reason.`
  }

  function buildGeneratePrompt({ repo, skill, tone, title, duration, voice, notes, token, voLang }) {
    const skillText = loadSkillByName(skill || DEFAULT_SKILL)
    const repoPath = repo.path.replace(/\\/g, '/')

    const direction = [
      title ? `- Video title / product name: ${title}` : '',
      tone ? `- Tone: ${tone}` : '',
      `- Length: about ${duration} seconds`,
      notes ? `- Extra direction from the operator: ${notes}` : '',
    ].filter(Boolean).join('\n')

    const audio = voLang === 'bn'
      ? audioBlockBangla(duration, voice)
      : audioBlock(duration, voice, token)

    return `${skillText ? skillText + '\n\n' : ''}--- repo launch run (${SLUG}): launch video for an existing local project ---
You are making a short launch video for a software project that already exists on this
machine. You have its source code â€” read it and use what is actually there; never invent
features, metrics, customers or screenshots that the repo does not support.

--- TARGET PROJECT ---
- Name: ${repo.name}
- Repo root: ${repoPath}
- Your current working directory IS this repo. Start by reading the README, package
  manifest, main entry points, routes/components and any docs to understand the product,
  its real feature set and its actual UI.
- If it has a runnable UI and you need screenshots for the video, start it locally and
  capture them; otherwise work from code and docs. Do not open paid external services.

--- DIRECTION ---
${direction}

${writePolicyBlock(repoPath)}${audio}${outputBlock(token)}${envBlock()}`
      .replace(/\\/g, '/')
  }

  // ------------------------------------------------------------------- runs

  function generate(args = {}) {
    const repo = getRepo(args.repoId)
    if (!repo) return { ok: false, error: 'pick a repo first' }
    if (!fs.existsSync(repo.path)) return { ok: false, error: `repo folder is gone: ${repo.path}` }

    const project = ensureProject()
    if (!project) return { ok: false, error: 'repo-launch project missing' }

    const voLang = args.voLang === 'bn' ? 'bn' : 'en'
    const langCfg = VO_LANGUAGES.find((l) => l.id === voLang) || VO_LANGUAGES[0]
    const skill = String(args.skill || DEFAULT_SKILL).trim() || DEFAULT_SKILL
    const duration = Math.min(60, Math.max(10, Number(args.duration) || 20))
    const voice = String(args.voice || langCfg.voices[0]).trim() || langCfg.voices[0]
    const tone = String(args.tone || '').trim()
    const title = String(args.title || '').trim()
    const notes = String(args.notes || '').trim()

    // Per-run token: keeps concurrent runs from cross-wiring their renders.
    const id = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)

    const prompt = buildGeneratePrompt({ repo, skill, tone, title, duration, voice, notes, token: id, voLang })

    const r = runner.start({ project, tool: 'claude', prompt, skipPerms: true, envExtra: null, cwd: repo.path })
    if (!r || !r.sessionId) return { ok: false, error: 'could not start a Claude Code session' }

    const item = {
      id, repoId: repo.id, repoName: repo.name, repoPath: repo.path,
      skill, tone, title, duration, voice, voLang, rate: langCfg.rate,
      sessionId: r.sessionId, renderPath: '', sourcePath: '',
      status: 'generating', error: '',
      createdAt: nowIso(), updatedAt: nowIso(),
    }
    const items = readItems()
    items.unshift(item)
    putItems(items)

    putRepos(readRepos().map((x) => x.id === repo.id ? { ...x, lastRunAt: nowIso() } : x))
    emit('repo:changed', {})
    try { activity('repo', `Repo Launch: ${repo.name} â†’ session ${r.sessionId}`) } catch {}
    trackGenerate(id, r.sessionId, repo.path)
    return { ok: true, id, sessionId: r.sessionId }
  }

  function findRenderPath(sessionId, sinceMs, token, repoPath) {
    const evs = db.prepare(`SELECT data FROM events WHERE session_id = ? AND kind IN ('ai','result') ORDER BY id DESC LIMIT 120`).all(sessionId)
    for (const ev of evs.reverse()) {
      const m = String(ev.data || '').match(/RENDER_PATH:\s*(\S+)/)
      if (m && m[1] && m[1] !== 'NONE' && fs.existsSync(m[1])) return m[1]
    }

    // Fallback: the run's own file (identified by token) inside <repo>/brag-output.
    // If the run ignored the naming contract, take the newest video written after
    // the session started â€” correct for the common single-run case.
    const outDir = path.join(repoPath, OUTPUT_SUBDIR)
    if (!fs.existsSync(outDir)) return null

    const pickNewest = (requireToken) => {
      let best = null
      for (const f of walkVideos(outDir)) {
        const fp = path.join(outDir, f)
        let stat
        try { stat = fs.statSync(fp) } catch { continue }
        if (sinceMs && stat.mtimeMs < sinceMs - 2000) continue
        if (requireToken && token && !f.includes(token)) continue
        if (!best || stat.mtimeMs > best.mtimeMs) best = { path: fp, mtimeMs: stat.mtimeMs }
      }
      return best ? best.path : null
    }

    return pickNewest(true) || pickNewest(false)
  }

  function walkVideos(dir, out = [], depth = 0) {
    if (depth > 4) return out
    let entries = []
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return out }
    for (const e of entries) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) walkVideos(p, out, depth + 1)
      else if (/\.(mp4|mov|webm)$/i.test(e.name)) out.push(path.relative(dir, p))
    }
    return out
  }

  function lastOutput(sessionId) {
    const evs = db.prepare(`SELECT data FROM events WHERE session_id = ? AND kind IN ('ai','result','sys') ORDER BY id DESC LIMIT 60`).all(sessionId)
    for (const ev of evs) {
      const t = String(ev.data || '').replace(/\s+/g, ' ').trim()
      if (!t || /RENDER_PATH:/i.test(t)) continue
      return t.slice(0, 240)
    }
    return ''
  }

  // Copy the finished video into the app's renders folder so the gallery and the
  // on-screen player can read it (the copy inside the repo stays put).
  function stageRender(srcPath, id) {
    try {
      if (!srcPath || !fs.existsSync(srcPath)) return null
      fs.mkdirSync(RENDERS_DIR, { recursive: true })
      const ext = path.extname(srcPath) || '.mp4'
      const dest = path.join(RENDERS_DIR, `repo-${id}-${Date.now().toString(36)}${ext}`)
      fs.copyFileSync(srcPath, dest)
      return dest
    } catch { return null }
  }
  function cleanStaged(p) {
    try {
      if (p && String(p).startsWith(RENDERS_DIR) && fs.existsSync(p)) fs.rmSync(p, { force: true })
    } catch {}
  }

  function trackGenerate(id, sessionId, repoPath) {
    const started = Date.now()
    running.set(sessionId, true)
    const rec = { tries: 0, timer: null }
    rec.timer = setInterval(() => {
      rec.tries++
      const row = db.prepare(`SELECT status, started_at FROM sessions WHERE id = ?`).get(sessionId)
      if (row && row.status === 'running' && rec.tries < 480) return   // 40 min ceiling
      clearInterval(rec.timer)
      running.delete(sessionId)
      if (!getItem(id)) return

      const sinceMs = row && row.started_at ? new Date(row.started_at).getTime() : started
      const rendered = (row && row.status === 'ended')
        ? findRenderPath(sessionId, sinceMs, id, repoPath)
        : null

      if (rendered) {
        const staged = stageRender(rendered, id)
        updateItem(id, { status: 'ready', renderPath: staged || rendered, sourcePath: rendered, error: '' })
        try { activity('repo', `Repo Launch render ready â†’ \`${staged || rendered}\``) } catch {}
      } else {
        const err = lastOutput(sessionId) || 'run finished without a verifiable video'
        updateItem(id, { status: 'failed', error: err })
        try { activity('repo', `Repo Launch failed (session ${sessionId})`) } catch {}
      }
    }, 5000)
  }

  function discard(args = {}) {
    const id = args.id
    const item = getItem(id)
    if (!item) return { ok: false, error: 'item not found' }
    cleanStaged(item.renderPath)
    putItems(readItems().filter((it) => it.id !== id))
    emit('repo:changed', {})
    return { ok: true }
  }

  return {
    ensureProject, info, list, inspectPath, addRepo, removeRepo,
    generate, discard, SLUG, RENDERS_DIR,
  }
}

module.exports = { createRepoLaunch }
