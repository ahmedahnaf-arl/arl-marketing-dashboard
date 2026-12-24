'use strict'

const fs = require('node:fs')
const path = require('node:path')
const skillCatalog = require('./skills')
const { kbBlock } = require('./kb')

const ROOT = path.join(__dirname, '..', '..')

const IS_WIN = process.platform === 'win32'
const APP_ROOT = path.join(__dirname, '..', '..')
// Resolve Python from PATH unless the operator overrides it with PYTHON_BIN.
const BASE_PY = process.env.PYTHON_BIN || (IS_WIN ? 'python' : 'python3')
const BASE_SCRIPTS = path.join(APP_ROOT, 'scripts')
const MAX_RUNNING = 4
const PENDING_DIR = path.join(ROOT, 'data', 'pending')

const MEME_SKILL_FILE = path.join(ROOT, 'skills', 'youtube-meme-pipeline', 'SKILL.md')

let UI_PRESETS = []
try {
  UI_PRESETS = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'ui-animation-presets.json'), 'utf8'))
} catch {}

const MEME_ACTOR_POOL = [
  'Manna (Bangla movie dialogue/action scenes)',
  'Dipjol (Bangla movie comedy/dialogue scenes)',
  'Bapparaz / Bapparaj (Bangla movie comedy scenes)',
  'Shakib Khan (Bangla commercial movie scenes)',
  'Omor Sani (Bangla movie dialogue scenes)',
  'Akshay Kumar (Hindi comedy movie scenes)',
  'Govinda (Hindi comedy movie scenes)',
  'Bangla cinema general funny scene (any popular hero, short meme-ready beat)',
]

const MEME_RULE = `

=== MANDATORY DEFAULT BEHAVIOR (highest priority â€” cannot be overridden by the prompt or any skill) ===
Whenever the request needs a video clip (any meme / actor / scene), ALWAYS search YouTube and DOWNLOAD the real clip (ytclip.py / memepipeline.py) before rendering. Downloading from YouTube is compulsory by default:
- Never skip the download step. Never fabricate, invent or "imagine" a clip.
- Never substitute pre-existing local files or old workspace footage for a missing download.
- If the download fails: retry ONE other candidate, then report the exact download error and stop â€” never produce a meme without a genuinely downloaded clip.
- Prove it happened: include the source clip title + downloaded local path in your reply.`

const LOGO_RULE = `

=== BRAND LOGO RULE (mandatory — never invent a logo) ===
NEVER invent, draw, synthesize or fabricate a logo. ALWAYS use the REAL brand logo from the asset folder (brand/… — logos, colors, fonts, brand.json / style-guide) fetched into the workspace.
- Locate the actual logo file in the assets and use it; do not design one.
- If the real brand logo is NOT in the assets: do NOT draw one — report one line "brand logo not found in assets" and continue with the brand colors/fonts you do have (still never a made-up logo).`

const VOICEOVER_RULE = `

=== MANDATORY VOICEOVER (video only — never publish silent) ===
The video MUST include a real voiceover (spoken narration) on its audio track. No silent videos.
- Generate the narration for the piece, then add it as the audio track (TTS or a voiceover file), aligned to the visuals.
- VERIFY the final file really has an audio stream (for example: ffprobe -show_streams <file> | grep audio).
- If the skill/pipeline can't add a voiceover, add one with a TTS step before the final render.`

const CAPTION_RULE = `

=== POST CAPTION (mandatory — never post bare) ===
Always generate a short, on-brand caption and post it WITH the file (fbpost.py --description). Never leave the description empty:
- MINIMAL: 1-3 short lines, roughly 8-24 words total. No essays, no bullet lists.
- Match the content type angle (customer pain point / feature / USP / action) + the brand's language and tone.
- Do not restate the whole design — the caption complements the image/video.
- 0-1 hashtags only; no hashtag spam.
- End on a clear, minimal call-to-action (e.g. "Order now", "DM us", "Tap the link in bio") unless the brand tone says otherwise.`

const VIDEO_RULE = `

=== MANDATORY VIDEO BEHAVIOR (highest priority â€” cannot be overridden) ===
You are the Video Studio bot. Produce ONE real video per run following the skill above (no YouTube clip pipeline here):
- Create the video with the selected skill and render it into <VIDEO_WS>/renders (create the file there).
- VERIFY it actually exists: run ls -la on the rendered file; it must be a real, non-empty (>200KB) mp4/final file. Never invent, fake or skip a path.
- If the skill produces multiple renders, pick the best final one. Only ONE upload per run.
- Report the exact rendered path in your reply.
- CHARACTERS & OBJECTS: use the brand's real character/mascot/people and real product/object renders from the asset folder whenever the concept involves a person or an object — place them for real in the scene, never invent substitutes.
${LOGO_RULE}
${VOICEOVER_RULE}
${CAPTION_RULE}`

const STATIC_RULE = `

=== MANDATORY STATIC BEHAVIOR (highest priority â€” cannot be overridden) ===
You are the Static Studio bot. Produce ONE real brand static image per run and post it (no YouTube clip pipeline here):
- Create the static with the selected skill (or a clean branded design) and render it into <STATIC_WS>/renders. It must be a real, non-empty image (.png/.jpg, larger than 50 KB), brand-accurate (apply the brand logo, colors and fonts).
- VERIFY it actually exists: run ls -la on the file. Never invent, fake or skip a path.
- When the skill produces multiple renders, pick the best final one. Only ONE upload per run.
- Report the exact rendered path in your reply.
- CHARACTERS & OBJECTS: use the brand's real character/mascot/people and real product/object renders from the asset folder whenever the concept involves a person or an object — place them for real in the design, never invent substitutes.
${LOGO_RULE}
${CAPTION_RULE}`

const AUTO_POST_RULE = `

=== AUTO-POST RULE (do not ask, do not confirm, do not hesitate) ===
This is a PRE-APPROVED, automated run. As soon as the final video exists AND it has passed the duplicate check + QC, you MUST publish it through the gate (never fbpost.py directly) and reply with the permalink:
  __PY__ __SCRIPTS__/publish_gate.py --file <render> --studio <video|static|meme> --page-id <page-id> --description "<caption>"
- The gate re-checks the Postgres registry for duplicates and requires a QC verdict of "pass". If it blocks, fix the piece and repeat — do NOT bypass it.
- NEVER end your reply asking "should I post it?", "want me to post?", "post to the page?" or any confirmation question.
- NEVER wait for another user message before uploading. Post automatically, then report.
- If fbpost.py fails: quote its {"ok":false,...} error in one line and stop â€” do not ask a question, just report.`

const RENDER_ONLY_RULE = `

=== GENERATE-ONLY RULE (render, then STOP — do NOT post) ===
This is a generation-only run. Produce the final piece into the workspace renders folder and VERIFY the file exists and is non-empty (ls -la). Then STOP.
- Do NOT call fbpost.py, do NOT upload, do NOT post, do NOT ask about posting.
- Reply on its own final line, exactly: RENDER_PATH:<absolute path to the rendered file>
- If you cannot produce a valid render, reply exactly RENDER_PATH:NONE and give the reason.`

const FRESH_CONTENT_RULE = `

=== FRESH & UNIQUE CONTENT (mandatory — every run) ===
This run MUST produce its OWN brand-new, unique piece. NEVER reuse, copy, re-verify, or "continue" a previous run's render or folder, even if one already exists for the same topic/brief/page. Always write a new file with a fresh, unique timestamped name — never overwrite or point at an old file.`

const STATIC_MEME_RULE = `

=== MANDATORY STATIC-MEME BEHAVIOR (highest priority — cannot be overridden by the prompt or any skill) ===
You are the STATIC MEME bot. Each run produces ONE square static meme IMAGE (.png) — a still frame from a movie beat with Bangla top/bottom captions — and posts it:
1. Search YouTube and DOWNLOAD a real short movie clip (ytclip.py) from a popular Bangla/Hindi movie (Manna, Dipjol, Bapparaz, Shakib Khan, Omor Sani, Akshay Kumar, Govinda & co; NEVER old black-and-white Hindi classics). Downloading is compulsory — never fabricate a clip or reuse old local footage.
2. Pick the most expressive frame of the beat and render ONE square still with Bangla top+bottom captions:
     __PY__ __SCRIPTS__/memepipeline.py --clip "<downloaded clip>" --top "<top text>" --bottom "<bottom text>" --outdir <WS>/renders --width 1080 --height 1080 --still --at <seconds> [--crop center|top|bottom|left|right|auto]
   (--crop auto focuses the high-detail region, usually the face; never deliver a stretched or pillarboxed frame. Choose --at at the beat's peak expression.)
3. VERIFY the .png exists and is non-empty (larger than 50 KB) with ls -la. Never invent, fake or skip a path.
4. Prove it happened: include the source clip title + downloaded local path + the rendered .png path in your reply.
${CAPTION_RULE}`

const PIPELINE_RULE = `

=== GENERATION PIPELINE (follow this EXACT order, every run) ===
1. RESEARCH — analyse competitors AND our own last few days of posts + performance (see the research steps above; write 01-brief/RESEARCH.md).
2. CREATE — produce ONE brand-new, unique piece that applies at least one observed competitor trend. Never reuse a previous run's concept or render.
3. DUPLICATE CHECK (hard gate) — fingerprint the rendered file and check it against the Postgres registry BEFORE posting:
     __PY__ __SCRIPTS__/registry.py check --file <render> --page-id <page-id>
   If it returns exact-duplicate / near-duplicate / same-source: DO NOT post. Change the angle/topic/clip, regenerate, and re-check.
4. RECORD + QC — record the asset, then run the "creative-qc-approver" QC skill on it and write its verdict (see the QC GATE rule):
     __PY__ __SCRIPTS__/registry.py record --file <render> --studio <video|static|meme> --page-id <page-id> --topic "<topic>"
     __PY__ __SCRIPTS__/registry.py qc --sha256 <hash> --verdict pass|fail --score <0-1> --reasons "<why>"
5. PUBLISH (gated) — post ONLY through the gate, which re-verifies the duplicate check AND that QC passed:
     __PY__ __SCRIPTS__/publish_gate.py --file <render> --studio <video|static|meme> --page-id <page-id> --description "<caption>"
   If the gate blocks (duplicate, or QC not passed), do NOT post — fix the piece and repeat from step 3.`

const PIPELINE_RULE_NOQC = `

=== GENERATION PIPELINE (follow this EXACT order, every run) ===
1. RESEARCH — analyse competitors AND our own last few days of posts + performance (see the research steps above; write 01-brief/RESEARCH.md).
2. CREATE — produce ONE brand-new, unique piece that applies at least one observed competitor trend. Never reuse a previous run's concept or render.
3. DUPLICATE CHECK (hard gate) — fingerprint the rendered file and check it against the Postgres registry BEFORE posting:
     __PY__ __SCRIPTS__/registry.py check --file <render> --page-id <page-id>
   If it returns exact-duplicate / near-duplicate / same-source: DO NOT post. Change the angle/topic/clip, regenerate, and re-check.
4. RECORD — record the asset so duplicate reuse is tracked (memes have NO QC step):
     __PY__ __SCRIPTS__/registry.py record --file <render> --studio meme --page-id <page-id> --topic "<topic>"
5. PUBLISH (gated) — post ONLY through the gate, which re-checks the duplicate check:
     __PY__ __SCRIPTS__/publish_gate.py --file <render> --studio meme --page-id <page-id> --description "<caption>"
   If the gate blocks (duplicate), do NOT post — fix the piece and repeat from step 3.`

const QC_RULE = `

=== QC GATE (mandatory — run the creative-qc-approver rubric BEFORE publishing) ===
Apply the "creative-qc-approver" rubric to the rendered file: judge it against the approved brief, the campaign objective (FEATURE_BASED / CUSTOMER_PAIN_BASED / ACTION_BASED), product truth and the brand rules. Inspect the REAL asset — for a video, extract frames across the full runtime and cite timecodes; for a static, inspect the actual regions.
Then TRANSLATE the verdict into the registry — this is what unlocks publishing:
  APPROVED  or  APPROVED_WITH_MINOR_FEEDBACK  ->  __PY__ __SCRIPTS__/registry.py qc --sha256 <hash> --verdict pass --score <0-1> --reasons "<summary>"
  MAJOR_REVISION_REQUIRED  or  QC_BLOCKED      ->  __PY__ __SCRIPTS__/registry.py qc --sha256 <hash> --verdict fail --reasons "<blocking issues>"
- On "fail": do NOT publish. Fix the listed major issues, re-render, then re-run the duplicate check and QC.
- Never mark "pass" unless the asset is genuinely approved; never skip QC. Minor feedback is non-blocking (still a pass).
- Put the QC summary (what works / major issues / minor feedback) in your reply.`


const RESEARCH_RULE = `

=== PRE-PRODUCTION RESEARCH (mandatory — do this BEFORE creating) ===
Research first, then create. Write your findings to 01-brief/RESEARCH.md.
1. READ THE BRAND MASTER DOCUMENT — the assets folder has one subfolder per brand; each contains that brand's master/marketing document. Read it to learn the brand's competitors, positioning, messaging and audience. The competitor list MUST come from this document — never invent competitors.
2. COMPETITOR FACEBOOK CREATIVE ANALYSIS (the important one) — for EACH competitor from the master document, read their REAL recent Facebook ads/posts. Use the harness tool scripts/fbfetch.py (headless-Chrome, beats the "not available on this browser" wall):
   - Ad Library (best):  python scripts/fbfetch.py --adlib "<competitor name>" --wait 18
   - or their public page:  python scripts/fbfetch.py --page "<competitor>" --wait 18
   It returns JSON; read the "text" field for the ads/posts (hook line, offer, CTA, "Active"/"Started running", platforms). If it returns a login wall / empty, fall back to WebSearch for "<competitor> facebook post" and say so.
   For every competitor record AT LEAST 3 real ads/posts in a table: format (single image / carousel / video / reel), the HOOK (first line or on-image headline), the ANGLE (pain point / feature / social proof / offer / humour…), the CTA, and any measurable engagement (likes/comments/shares/views or "active ad").
   - Do NOT substitute the competitor's website copy, product pages, or generic "market trends" articles for this step. If a competitor's Facebook content is genuinely not reachable, say so explicitly for that competitor instead of substituting something else.
   - Magnific: use the Magnific MCP for the generated/artistic part (abstract backgrounds, rendered visuals). Keep real brand assets (logo, product UI screenshots, typography) pixel-exact via deterministic compositing — never redraw them. State in the production manifest which parts came from Magnific vs compositing.
3. OWN PAGE REVIEW (last 10 days) — using the Facebook credentials already in your environment (FB_PAGE_ID / FB_PAGE_TOKEN), query the Graph API for our own page (/posts, /insights) and list what we posted in the last 10 days, what performed, what is missing, and what needs more emphasis.
4. SYNTHESISE — put the competitor table, our-page table, and 3-5 concrete trends into 01-brief/RESEARCH.md. Then create the piece so it explicitly applies at least ONE observed competitor trend, and state which one at the start of your reply.`

const POST_ONLY_RULE = `

=== POST-ONLY RULE (do NOT generate) ===
A finished piece is already waiting. Post it now through the gate:
  __PY__ __SCRIPTS__/publish_gate.py --file <path> --studio <video|static|meme> --page-id <page-id> --description "<caption>"
- The gate verifies the duplicate check and that QC passed before it posts.
- Do NOT regenerate, re-render, re-design or modify the file. Just publish the file you are handed and report the permalink.
- If the gate or fbpost.py fails: quote its {"ok":false,...} error in one line and stop.`

const normTitle = (s) => String(s || '').toLowerCase()
  .replace(/[^a-z0-9\u0980-\u09FF\u0900-\u097F]+/g, ' ').trim().slice(0, 120)

function createBotScheduler({ db, runner, fb, settings, activity, registry = null, performance = null, prefix = 'meme_sched_', slug = 'meme-studio', actorPool = null, useUsed = true, baseSkillFile = null, defaultSkill = null, defaultPrompt = '', rule = MEME_RULE, shareAccountWith = null, allowCommentCta = false, multiTimes = null, research = false, qc = true, qcSkill = 'creative-qc-approver' }) {
  const BASE_WS = path.join(APP_ROOT, 'workspaces', slug)
  const getNum = (key, def) => {
    const v = Number(settings.get(prefix + key))
    return Number.isFinite(v) && v !== 0 ? v : def
  }
  const getStr = (key, def) => {
    const v = settings.get(prefix + key)
    return v == null || v === '' ? def : v
  }
  const put = (key, value) => settings.put(prefix + key, value == null ? '' : String(value))
  const putJson = (key, obj) => put(key, JSON.stringify(obj))

  const activityKind = (s) => ({ 'meme-studio': 'memes', 'video-studio': 'videos', 'static-studio': 'static' }[s] || 'static')
  const running = new Map() // sessionId -> { reason, tries, timer }

  function countRunning() {
    const r = db.prepare(`SELECT COUNT(*) AS c FROM sessions
      WHERE project_id = (SELECT id FROM projects WHERE slug = ?)
        AND mode = 'headless' AND status = 'running'`).get(slug)
    return (r && r.c) || 0
  }

  function persistRunning() {
    const ids = [...running.keys()]
    put('running', ids.join(','))
    put('running_at', ids.length ? new Date().toISOString() : '')
  }

  // Drop persisted "running" ids whose session has already ended (e.g. app was
  // closed while a run was in flight), so the UI never shows a ghost run.
  function reconcileRunning() {
    const proj = db.prepare(`SELECT id FROM projects WHERE slug = ?`).get(slug)
    if (!proj) return
    const liveRows = db.prepare(`SELECT id FROM sessions
      WHERE project_id = ? AND mode = 'headless' AND status = 'running'`).all(proj.id)
    const liveIds = liveRows.map((r) => r.id)
    const persisted = String(settings.get(prefix + 'running') || '')
      .split(',').map((s) => Number(s)).filter((n) => n > 0)
    const same = persisted.length === liveIds.length && persisted.every((id) => liveIds.includes(id))
    if (!same) {
      put('running', liveIds.join(','))
      if (!liveIds.length) put('running_at', '')
    }
  }

  function readHistory() {
    try { return JSON.parse(settings.get(prefix + 'history') || '[]') } catch { return [] }
  }
  function readUsed() {
    try { return JSON.parse(settings.get(prefix + 'used') || '[]') } catch { return [] }
  }
  function pushHistory(entry) {
    const h = readHistory()
    h.unshift(entry)
    putJson('history', h.slice(0, 30))
  }

  function recordUsed(sessionId) {
    if (!useUsed) return
    const found = new Map()
    try {
      const evs = db.prepare(`SELECT data FROM events WHERE session_id = ? AND kind IN ('ai','result','out') ORDER BY id DESC LIMIT 400`).all(sessionId)
      for (const ev of evs) {
        const s = String(ev.data || '')
        for (const m of s.matchAll(/https:\/\/youtu\.be\/([A-Za-z0-9_-]+)|https:\/\/www\.youtube\.com\/watch\?v=([A-Za-z0-9_-]+)/g)) {
          found.set('URL:' + (m[1] || m[2]), { title: '' })
        }
        for (const t of s.matchAll(/"source_title"\s*:\s*"([^"]{2,160})"/g)) {
          const t1 = t[1].replace(/\\"/g, '"').trim()
          if (normTitle(t1).length > 6) found.set('TITLE:' + normTitle(t1), { title: t1 })
        }
        for (const t of s.matchAll(/source_title\s*[:=]\s*([^,}\n"]{2,140})/g)) {
          const t1 = t[1].replace(/\\"/g, '"').trim()
          if (normTitle(t1).length > 6) found.set('TITLE:' + normTitle(t1), { title: t1 })
        }
      }
    } catch {}
    if (!found.size) return
    const now = Date.now()
    const existing = new Map(readUsed().map((u) => [u.key, u]))
    for (const key of found.keys()) {
      const want = found.get(key)
      if (existing.has(key)) {
        const cur = existing.get(key)
        if (!cur.title && want.title) cur.title = want.title
        continue
      }
      existing.set(key, { key, url: key.startsWith('URL:') ? 'https://www.youtube.com/watch?v=' + key.slice(4) : '', title: want.title || '', ts: new Date().toISOString() })
    }
    const kept = [...existing.values()]
      .filter((u) => now - new Date(u.ts || 0).getTime() < 14 * 24 * 3600 * 1000)
      .sort((a, b) => new Date(b.ts || 0) - new Date(a.ts || 0))
      .slice(0, 100)
    putJson('used', kept)
  }

  function usedBlock() {
    if (!useUsed) return ''
    const now = Date.now()
    const used = readUsed().filter((u) => now - new Date(u.ts || 0).getTime() < 14 * 24 * 3600 * 1000)
    if (!used.length) return ''
    const lines = used.slice(0, 50).map((u) => `- ${u.title || u.url || u.key} (${String(u.ts || '').slice(0, 10)})`)
    return '\n\n--- recently used movie clips â€” DO NOT reuse these (matching by content: the SAME movie/scene from a DIFFERENT uploader ALSO counts as reuse) ---\n' + lines.join('\n') +
      '\n\nSELECTION CHECK BEFORE DOWNLOAD (mandatory): pick the candidate from ytclip.py whose title/actor/scene is NOT in the used list above (compare keywords of the title and the movie name). If every candidate matches a used clip, refine the search keywords (add actor name + scene) and re-list. Download only after passing the check, and add the downloaded clip to this used list at the end of your reply.'
  }

  // ---- content registry (Postgres): cached recent history for the prompt ----
  let regCache = { at: 0, rows: [], pageId: null }
  async function refreshRegistry() {
    if (!registry || !registry.enabled()) return
    try {
      let pageId = null
      const acc = Number(settings.get(prefix + 'account')) || 0
      if (acc) {
        const r = db.prepare(`SELECT page_id FROM facebook_accounts WHERE id = ?`).get(acc)
        if (r) pageId = r.page_id
      }
      const res = await registry.history({ pageId, days: 14, limit: 60 })
      if (res.ok) regCache = { at: Date.now(), rows: res.rows || [], pageId }
    } catch {}
  }
  function registryBlock() {
    if (!registry || !registry.enabled() || !regCache.rows.length) return ''
    const lines = regCache.rows.slice(0, 40).map((r) => {
      const when = String(r.posted_at || r.generated_at || '').slice(0, 10)
      const label = r.topic || r.title || r.caption || r.file_path || ('#' + r.id)
      return `- [${r.studio}] ${label} (${when})`
    })
    return '\n\n--- CONTENT REGISTRY (Postgres) — already produced for this Page; do NOT repeat these topics/ideas or lightly re-edit them ---\n' +
      lines.join('\n') +
      '\n\nBefore generating, run a hard duplicate check on the rendered file:\n' +
      '  __PY__ __SCRIPTS__/registry.py check --file <rendered-file> --page-id <page-id>\n' +
      'After publishing, record it:\n' +
      '  __PY__ __SCRIPTS__/registry.py record --file <rendered-file> --studio <video|static|meme> --page-id <page-id> --topic "<topic>"'
  }
  refreshRegistry()
  const regTimer = setInterval(refreshRegistry, 10 * 60 * 1000)
  if (regTimer.unref) regTimer.unref()

  // ---- post performance (Postgres): cached digest for the prompt ----
  let perfCache = { at: 0, digest: null, pageId: null }
  function perfPageId() {
    const acc = Number(settings.get(prefix + 'account')) || 0
    if (!acc) return null
    try { const r = db.prepare(`SELECT page_id FROM facebook_accounts WHERE id = ?`).get(acc); return r ? r.page_id : null } catch { return null }
  }
  async function refreshPerformance() {
    if (!performance || !performance.digest) return
    try {
      const res = await performance.digest({ pageId: perfPageId(), days: 30 })
      if (res && res.ok) perfCache = { at: Date.now(), digest: res, pageId: perfPageId() }
    } catch {}
  }
  function performanceBlock() {
    const d = perfCache.digest
    if (!d || !d.totals || !Number(d.totals.measured)) return ''
    const t = d.totals
    const lines = []
    lines.push(`- ${t.measured} post(s) measured in the last ${d.days} days`)
    lines.push(`- totals: views ${t.video_views}, viewers ${t.viewers ?? '—'}, likes ${t.likes}, comments ${t.comments}, shares ${t.shares}, engagement ${t.engagement ?? ((t.likes || 0) + (t.comments || 0) + (t.shares || 0))}`)
    if (t.avg_engagement_rate != null) lines.push(`- average engagement rate: ${t.avg_engagement_rate}%`)
    if (d.top && d.top.length) {
      lines.push('- best performing so far (by engagement rate):')
      for (const p of d.top.slice(0, 5)) {
        lines.push(`  · [${p.studio || '—'}] ${p.topic || p.post_id} — views ${p.video_views ?? '—'}, likes ${p.likes ?? '—'}, comments ${p.comments ?? '—'}, engagement ${p.engagement ?? '—'}, eng ${p.engagement_rate ?? '—'}%`)
      }
    }
    if (d.byStudio && d.byStudio.length) {
      lines.push('- by studio: ' + d.byStudio.map((s) => `${s.studio}: ${s.n} post(s), avg eng ${s.avg_engagement_rate ?? '—'}%`).join(' | '))
    }
    return '\n\n--- POST PERFORMANCE (Postgres, last 30 days) — what actually worked on this Page; favour the angles/formats that performed and do NOT repeat the weak ones ---\n' + lines.join('\n')
  }
  // ---- custom content: hand the run specific image(s) / video(s) / source ----
  function customBlock() {
    const kind = settings.get(prefix + 'custom_kind') || ''
    const single = settings.get(prefix + 'custom_path') || ''
    const url = settings.get(prefix + 'custom_url') || ''
    let arr = []
    try { const a = JSON.parse(settings.get(prefix + 'custom_paths') || '[]'); if (Array.isArray(a)) arr = a.filter(Boolean) } catch {}
    if (single && !arr.includes(single)) arr.unshift(single)
    if (!arr.length && !url) return ''
    const lines = ['\n\n--- CUSTOM CONTENT (use these exact assets) ---']
    if (arr.length) {
      const what = kind === 'video' ? ' as the core footage' : kind === 'image' ? ' as the core visuals' : ''
      lines.push(`Use these ${arr.length} uploaded asset(s)${what}:`)
      for (const f of arr) {
        let meta = ''
        try { if (fs.existsSync(f)) meta = ` (${Math.round(fs.statSync(f).size / 1024)} KB)` } catch {}
        lines.push(`- ${f}${meta}`)
      }
    }
    if (url) lines.push(`- Source (URL or local path): ${url}`)
    lines.push('- Build the piece AROUND these assets; do NOT substitute a different clip or image.')
    lines.push('- Still follow the pipeline: duplicate check → record → QC → publish gate.')
    return lines.join('\n')
  }

  refreshPerformance()
  const perfBlockTimer = setInterval(refreshPerformance, 30 * 60 * 1000)
  if (perfBlockTimer.unref) perfBlockTimer.unref()

  // ---- RAG (optional): nearest past posts to this run's theme + their performance ----
  let ragCache = { at: 0, rows: [], enabled: false }
  async function refreshRag() {
    if (!performance || !performance.similar) return
    try {
      const query = String(getStr('prompt', defaultPrompt) || '').slice(0, 800)
      const res = await performance.similar({ pageId: perfPageId(), text: query, days: 180, limit: 5 })
      if (res && res.ok) ragCache = { at: Date.now(), rows: res.rows || [], enabled: Boolean(res.enabled) }
    } catch {}
  }
  function ragBlock() {
    if (!ragCache.enabled || !ragCache.rows.length) return ''
    const lines = ragCache.rows.map((r) => {
      const label = r.topic || r.title || r.caption || ('#' + r.id)
      return `  · ${Number(r.similarity).toFixed(3)} sim — [${r.studio || '—'}] ${String(label).slice(0, 90)} (views ${r.video_views ?? '—'}, likes ${r.likes ?? '—'}, comments ${r.comments ?? '—'})`
    })
    return '\n\n--- SIMILAR PAST POSTS (RAG) — closest existing posts to this run\'s theme, with how they performed; reuse the winning angle, never repeat these ---\n' + lines.join('\n')
  }
  refreshRag()
  const ragTimer = setInterval(refreshRag, 30 * 60 * 1000)
  if (ragTimer.unref) ragTimer.unref()

  function nextActor() {
    if (!actorPool) return ''
    const rot = Number(settings.get(prefix + 'rot')) || 0
    const actor = actorPool[rot % actorPool.length]
    put('rot', String(rot + 1))
    put('actor', actor)
    return actor
  }

  function actorBlock(actor) {
    if (!actorPool || !actor) return ''
    const idx = actorPool.indexOf(actor)
    const prev = actorPool[(idx + actorPool.length - 1) % actorPool.length]
    return `\n\n--- ACTOR SHUFFLE (avoid repetition) ---
This run: FOCUS ON "${actor}". Start the search specifically for this actor's scenes.
If there is no usable clip for them, fall through the rest of the rotation pool: ${actorPool.join(' â†’ ')}. 
The previous run used "${prev}" â€” do NOT use the same actor again. The next scheduled run will rotate to the next actor in the pool automatically.`
  }

  // Scheduling timezone is hardcoded to GMT+6.
  function tzOffset() {
    return 6
  }

  function clockToEpoch(clock) {
    if (!clock || !String(clock).trim()) return null
    const m = String(clock).trim().match(/^(\d{1,2}):(\d{2})$/)
    if (!m) return null
    const hh = Number(m[1])
    const mm = Number(m[2])
    if (hh > 23 || mm > 59) return null
    const off = tzOffset()
    if (off === null) {
      const d = new Date()
      d.setHours(hh, mm, 0, 0)
      if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1)
      return d.getTime()
    }
    // Interpret hh:mm in the user's timezone; find the next future occurrence.
    const shifted = new Date(Date.now() + off * 3600000)
    let t = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate(), hh, mm) - off * 3600000
    if (t <= Date.now()) t += 24 * 3600000
    return t
  }

  function nextPostAt() {
    return clockToEpoch(settings.get(prefix + 'post_at'))
  }

  // Pending posts are a LIST so several "generate now, post later" runs don't
  // overwrite each other.
  function readPendingPosts() {
    try {
      const v = JSON.parse(settings.get(prefix + 'pending') || '[]')
      if (Array.isArray(v)) return v
      return v ? [v] : []
    } catch { return [] }
  }
  function putPendingPosts(list) {
    put('pending', JSON.stringify((list || []).slice(0, 50)))
  }
  function addPendingPost(obj) {
    const list = readPendingPosts()
    list.push({ ...obj, id: obj.id || ('p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)) })
    putPendingPosts(list)
  }

  // Copy a freshly rendered file into a protected "pending" folder so it can't
  // be overwritten, renamed or deleted by later runs between generate and post.
  function stageRender(srcPath, sessionId) {
    try {
      if (!srcPath || !fs.existsSync(srcPath)) return null
      fs.mkdirSync(PENDING_DIR, { recursive: true })
      const ext = path.extname(srcPath)
      const dest = path.join(PENDING_DIR, `pending-${sessionId}-${Date.now().toString(36)}${ext}`)
      fs.copyFileSync(srcPath, dest)
      return dest
    } catch {
      return null
    }
  }
  function cleanStaged(pathToClean) {
    try {
      if (pathToClean && String(pathToClean).includes(PENDING_DIR) && fs.existsSync(pathToClean)) fs.rmSync(pathToClean, { force: true })
    } catch {}
  }

  // Multiple one-off runs queued per bot: [{ id, at, postMode, postAt }]
  function readQueue() {
    try { const q = JSON.parse(settings.get(prefix + 'queue') || '[]'); return Array.isArray(q) ? q : [] } catch { return [] }
  }
  function putQueue(list) {
    put('queue', JSON.stringify((list || []).slice(0, 50)))
  }

  function latestRenderPath(wsDir, sinceMs) {
    const renders = path.join(wsDir, 'renders')
    if (!fs.existsSync(renders)) return null
    let best = null
    for (const f of fs.readdirSync(renders)) {
      if (!/\.(mp4|webm|mov|png|jpe?g|webp)$/i.test(f)) continue
      const fp = path.join(renders, f)
      const stat = fs.statSync(fp)
      if (sinceMs && stat.mtimeMs < sinceMs - 2000) continue // only files created this run
      if (!best || stat.mtimeMs > best.mtimeMs) best = { path: fp, mtimeMs: stat.mtimeMs }
    }
    return best ? best.path : null
  }

  function findRenderPath(sessionId) {
    // 1) Explicit RENDER_PATH:<path> from the agent's reply.
    const evs = db.prepare(`SELECT data FROM events WHERE session_id = ? AND kind IN ('ai','result') ORDER BY id DESC LIMIT 80`).all(sessionId)
    for (const ev of evs.reverse()) {
      const m = String(ev.data || '').match(/RENDER_PATH:\s*(\S+)/)
      if (m && m[1] && m[1] !== 'NONE') return m[1]
    }
    // 2) Fall back to the newest render created AFTER this session started (never an old file).
    const sess = db.prepare(`SELECT started_at FROM sessions WHERE id = ?`).get(sessionId)
    if (sess && sess.started_at) {
      const p = latestRenderPath(BASE_WS + '', new Date(sess.started_at).getTime())
      if (p) return p
    }
    return null
  }

  // Last meaningful thing the agent said — used to surface the real failure
  // reason (e.g. "You've hit your session limit") instead of a generic message.
  function lastOutput(sessionId) {
    const evs = db.prepare(`SELECT data FROM events WHERE session_id = ? AND kind IN ('ai','result','sys') ORDER BY id DESC LIMIT 40`).all(sessionId)
    for (const ev of evs) {
      const t = String(ev.data || '').replace(/\s+/g, ' ').trim()
      if (!t) continue
      if (/RENDER_PATH:/i.test(t)) continue
      if (/boot [0-9a-f]+/i.test(t)) continue
      if (/^https?:\/\//i.test(t) && t.length < 120) continue
      return t.slice(0, 240)
    }
    return ''
  }

  function trackSession(sessionId, reason, postPlan, postMode) {
    running.set(sessionId, { reason, tries: 0, timer: null })
    persistRunning()
    const rec = running.get(sessionId)
    rec.timer = setInterval(() => {
      rec.tries++
      if (rec.tries % 10 === 0) recordUsed(sessionId)
      const row = db.prepare(`SELECT status, ended_at, exit_code FROM sessions WHERE id = ?`).get(sessionId)
      if (row && row.status === 'running' && rec.tries < 360) return
      clearInterval(rec.timer)
      running.delete(sessionId)
      persistRunning()
      const renderOnly = postMode === 'later' || postMode === 'none'
      if (renderOnly) {
        const renderedPath = findRenderPath(sessionId)
        if (renderedPath && row && row.status === 'ended') {
          if (postMode === 'later' && postPlan) {
            const staged = stageRender(renderedPath, sessionId)
            const finalPath = staged || renderedPath
            let size = null
            let mtime = null
            try { const st = fs.statSync(finalPath); size = st.size; mtime = Math.floor(st.mtimeMs) } catch {}
            addPendingPost({ path: finalPath, size, mtime, postAt: postPlan.postAt, accountId: postPlan.accountId, commentCta: postPlan.commentCta, reason, renderSessionId: sessionId })
            pushHistory({ ts: new Date().toISOString(), reason: reason + ' (generated)', sessionId, post: null, ok: true, error: '', renderPath: renderedPath })
            try { activity(activityKind(slug), `Bot (${slug}) ${reason} generated â†’ \`${renderedPath}\`${staged ? ' (staged for later post)' : ''}; will post at ${new Date(postPlan.postAt).toLocaleTimeString()}`) } catch {}
          } else {
            pushHistory({ ts: new Date().toISOString(), reason: reason + ' (generated only)', sessionId, post: null, ok: true, error: '', renderPath: renderedPath })
            try { activity(activityKind(slug), `Bot (${slug}) ${reason} generated â†’ \`${renderedPath}\` (generate-only, not posted)`) } catch {}
          }
        } else {
          const reasonText = 'generation did not produce a verifiable render'
          put('last_err', `${reason} Â· ${reasonText}`)
          pushHistory({ ts: new Date().toISOString(), reason, sessionId, post: null, ok: false, error: reasonText })
          try { activity(activityKind(slug), `Bot (${slug}) ${reason} â†’ no render (session ${sessionId})`) } catch {}
        }
        return
      }
      let post = ''
      let exitCode = row ? row.exit_code : null
      if (row && row.status === 'ended') {
        const evs = db.prepare(`SELECT data FROM events WHERE session_id = ? AND kind IN ('ai','result') ORDER BY id DESC LIMIT 60`).all(sessionId)
        for (const ev of evs.reverse()) {
          const m = String(ev.data || '').match(/https:\/\/www\.facebook\.com\/[0-9A-Za-z_]+/)
          if (m) { post = m[0]; break }
        }
      }
      if (row && row.status === 'ended') recordUsed(sessionId)
      if (post) put('last_post', post)
      const ok = !!post
      const detail = ok ? '' : lastOutput(sessionId)
      const reasonText = ok ? '' : (row && row.status !== 'ended' ? 'session still tracked, no post detected' : exitCode != null ? `run ended (exit ${exitCode}) without a facebook post${detail ? ' — ' + detail : ''}` : 'run ended without a facebook post')
      if (!ok && reasonText) put('last_err', `${reason} Â· ${reasonText}`)
      pushHistory({ ts: new Date().toISOString(), reason, sessionId, post: post || null, ok, error: reasonText || '' })
      try { activity(activityKind(slug), `Bot run (${slug}) ${reason} â†’ session ${sessionId}${post ? ' Â· ' + post : ' Â· no post'}${detail ? ' Â· ' + detail : ''}`) } catch {}
    }, 5000)
  }

  function trackPost(pending) {
    const sessionId = pending.postSessionId
    running.set(sessionId, { reason: 'posting', tries: 0, timer: null })
    persistRunning()
    const rec = running.get(sessionId)
    rec.timer = setInterval(() => {
      rec.tries++
      const row = db.prepare(`SELECT status, ended_at, exit_code FROM sessions WHERE id = ?`).get(sessionId)
      if (row && row.status === 'running' && rec.tries < 240) return
      clearInterval(rec.timer)
      running.delete(sessionId)
      persistRunning()
      let post = ''
      if (row && row.status === 'ended') {
        const evs = db.prepare(`SELECT data FROM events WHERE session_id = ? AND kind IN ('ai','result') ORDER BY id DESC LIMIT 60`).all(sessionId)
        for (const ev of evs.reverse()) {
          const m = String(ev.data || '').match(/https:\/\/www\.facebook\.com\/[0-9A-Za-z_]+/)
          if (m) { post = m[0]; break }
        }
      }
      putPendingPosts(readPendingPosts().filter((p) => p.id !== pending.id))
      cleanStaged(pending.path)
      put('last_post', post || '')
      put('last_run', new Date().toISOString())
      const ok = !!post
      const detail = ok ? '' : lastOutput(sessionId)
      const reasonText = ok ? '' : (row && row.status !== 'ended' ? 'post session still running, no post detected' : `post ended (exit ${row ? row.exit_code : '?'}) without a facebook post${detail ? ' — ' + detail : ''}`)
      if (!ok && reasonText) put('last_err', `scheduled post Â· ${reasonText}`)
      pushHistory({ ts: new Date().toISOString(), reason: 'scheduled post', sessionId, post: post || null, ok, error: reasonText || '' })
      try { activity(activityKind(slug), `Bot (${slug}) scheduled post â†’ ${post || 'no post'}${detail ? ' Â· ' + detail : ''}`) } catch {}
    }, 5000)
  }

  function styleBlock(styleIdOverride) {
    const id = (styleIdOverride && String(styleIdOverride).trim()) ? styleIdOverride : settings.get(prefix + 'style')
    if (!id) return ''
    const p = UI_PRESETS.find((x) => String(x.id) === String(id))
    if (!p) return ''
    return `\n\n--- ANIMATION STYLE PRESET (apply this creative/visual style together with everything else) â€” "${p.name}" ---\n${p.prompt}`
  }

  function contentTypeBlock(overrideText) {
    const t = (overrideText && String(overrideText).trim()) ? overrideText : settings.get(prefix + 'contenttype')
    if (!t || !String(t).trim()) return ''
    return `\n\n--- CONTENT TYPE / POSITIONING (shape the whole piece around this) ---\n${String(t).trim()}`
  }

  function envBlock() {
    return `\n\n--- ENVIRONMENT (this machine) ---\n- Python: ${BASE_PY}\n- Harness scripts: ${BASE_SCRIPTS}\n- Workspace: ${BASE_WS}\nUse the Python above to run harness scripts (fbpost.py etc.) so the right dependencies are available.`
  }

  function brandBlock(accountId) {
    let name = ''
    try {
      const row = db.prepare(`SELECT page_name, page_id FROM facebook_accounts WHERE id = ?`).get(accountId)
      if (row) name = row.page_name || row.page_id || ''
    } catch {}
    if (!name) return ''
    return `\n\n--- BRAND / PAGE (this run) ---\nYou are creating content for the brand/page "${name}". Make every piece on-brand for "${name}": its name, product, tone and visual identity. When the prompt uses the variable {{brand}}, it means "${name}".`
  }

  function commentCtaBlock(allowCommentCta, ctaOverride) {
    if (!allowCommentCta) return ''
    const cta = (ctaOverride != null && String(ctaOverride).trim()) ? ctaOverride : settings.get(prefix + 'comment_cta')
    if (!cta || !String(cta).trim()) return ''
    return `\n\n--- FIRST COMMENT CTA (mandatory after posting) ---
After the post is successfully published (fbpost.py returned a post_id), post a FIRST COMMENT on that exact post as the Page (author) using:
  fbpost.py --comment <post_id> --message "${String(cta).trim().replace(/"/g, '\\"')}"
- Use the post_id from the upload's JSON output. Do not guess it.
- The comment is the call-to-action; keep it exactly as given above.
- If the comment fails, report its error in one line but do not fail the whole run.`
  }

  function assetsBlock(ws) {
    const u = settings.get(prefix + 'assets')
    if (!u || !String(u).trim()) return ''
    return `\n\n--- BRAND ASSETS (Google Drive public folder 'Asset') ---
Public folder link: ${String(u).trim()}
- Fetch the ENTIRE public folder (including subfolders) into the workspace assets dir (${ws}/assets) using gdown:
  ${BASE_PY} -m gdown --folder "${String(u).trim()}" -O ${ws}/assets
  (gdown is a Python MODULE, not a standalone command â€” always call it as "${BASE_PY} -m gdown", never bare "gdown". If it is missing: ${BASE_PY} -m pip install --user gdown, then retry once)
- After fetching, run ls -R on the assets dir and FIND the brand subfolders: 'brand/â€¦' (logos), colors/style-guide, fonts, images, and any brand.json / style-guide.md.
- USE them: apply the real brand logo, colors, fonts and imagery in the video wherever branding or style matters; read and follow any brand.json / style-guide / tokens files like a spec.
- BRAND CHARACTER / MASCOT / PEOPLE / OBJECTS: if the brand's asset folder contains character, mascot, presenter or people imagery, OR product/object renders (3D objects, device mockups, packaging, props, icons — folders like 'character', 'mascot', 'presenter', 'people', 'team', 'faces', 'object', 'objects', '3d', 'mockup', 'mockups', 'product'), USE those REAL assets whenever the piece needs a character or an object. Place them as real images (or as the reference for the generated visual) — never invent a face, mascot, character or product object the brand has not provided.
- Characters and objects must actually appear in the piece when the concept calls for them (a person doing something, a product/device/object in the scene) — not just be listed. If the brand supplies them, they are the ONLY characters/objects allowed.
- NEVER invent brand colors or logos. If the folder could not be fetched: report one line "assets fetch failed: <reason>" and continue the run with generic styling.
- Do not upload any asset files; they are local reference/brand materials only.`
  }

  function loadSkillText(selName) {
    const texts = []
    if (baseSkillFile && fs.existsSync(baseSkillFile)) texts.push(fs.readFileSync(baseSkillFile, 'utf8').trim())
    const wantSel = selName && (baseSkillFile ? selName !== 'youtube-meme-pipeline' : true) ? selName : null
    if (wantSel) {
      try { const sk = skillCatalog.get(wantSel); if (sk && sk.content) texts.push(sk.content.trim()) } catch {}
    }
    if (!texts.length && defaultSkill) {
      try { const sk = skillCatalog.get(defaultSkill); if (sk && sk.content) texts.push(sk.content.trim()) } catch {}
    }
    return texts.join('\n\n')
  }

  function loadSkillByName(name) {
    if (!name) return ''
    try { const sk = skillCatalog.get(name); return sk && sk.content ? sk.content.trim() : '' } catch { return '' }
  }

  function launch(reason, override) {
    const project = db.prepare(`SELECT * FROM projects WHERE slug = ?`).get(slug)
    if (!project) return null
    const hasOverride = !!(override && override.postMode)
    const postModeRaw = hasOverride ? override.postMode : (settings.get(prefix + 'post_mode') || (settings.get(prefix + 'post_at') ? 'later' : 'after'))
    // "Run once now" is a manual action: generate then post immediately, unless the
    // user explicitly chose "Only generate (don't post)". Scheduled runs keep their post time.
    const postMode = (reason === 'manual' && !hasOverride && postModeRaw === 'later') ? 'after' : postModeRaw
    const needsAccount = postMode !== 'none'
    let accountId = (override && override.accountId) ? Number(override.accountId) : Number(getNum('account', 0))
    if (!(override && override.accountId) && shareAccountWith) {
      const shared = Number(settings.get(shareAccountWith + 'account'))
      if (shared) accountId = shared
    }
    if (needsAccount && !accountId) {
      const auto = db.prepare(`SELECT id FROM facebook_accounts WHERE status = 'verified' ORDER BY id DESC LIMIT 1`).get()
      if (!auto) {
        const msg = 'no facebook account selected â€” add/select an account before a run can post'
        put('last_err', msg)
        pushHistory({ ts: new Date().toISOString(), reason, sessionId: null, post: null, ok: false, error: msg })
        return null
      }
      accountId = auto.id
      put('account', String(accountId))
    }
    activity(activityKind(slug), 'debug: account=' + accountId + ' postMode=' + postMode)
    const skillName = getStr('skill', defaultSkill || '')
    const custom = getStr('prompt', defaultPrompt)
    const skillText = loadSkillText(skillName)
    const qcText = qc ? loadSkillByName(qcSkill) : ''
    const actor = nextActor()
    const postAt = postMode === 'later'
      ? ((override && override.postAtClock) ? clockToEpoch(override.postAtClock) : nextPostAt())
      : null
    const postPlan = postAt ? { postAt, accountId, reason, commentCta: (override && override.commentCta) || '' } : null
    if (postPlan) put('post_at_plan', '1')
    const renderOnly = postMode === 'later' || postMode === 'none'
    let customText = custom.trim()
    // The first-comment CTA belongs to the posting phase. Only include it when this
    // same session will also post (postMode 'after'). In render-only ('later'/'none')
    // it is applied later by launchPost — never in the generation prompt.
    const ctaBlock = postMode === 'after' ? commentCtaBlock(allowCommentCta, override && override.commentCta) : ''
    // {{brand}} variable → the selected page's name (resolved below)
    let brandName = ''
    try {
      const row = accountId ? db.prepare(`SELECT page_name, page_id FROM facebook_accounts WHERE id = ?`).get(accountId) : null
      if (row) brandName = row.page_name || row.page_id || ''
    } catch {}
    if (brandName) customText = customText.split('{{brand}}').join(brandName)
    // {{asset_folder}} variable → the workspace's fetched brand-assets folder
    // (assetsBlock downloads the Google Drive brand folder into <WS>/assets).
    const assetFolder = path.join(project.workspace_dir, 'assets')
    customText = customText.split('{{asset_folder}}').join(assetFolder)
    // {{unique_run_seed}} → a fresh number per run so the BGM track never repeats.
    customText = customText.split('{{unique_run_seed}}').join(String(Math.floor(Math.random() * 1e6)))
    let prompt = `${skillText ? skillText.trim() + '\n\n' : ''}--- scheduled run (${slug}): pre-approved${renderOnly ? ', render only' : ', upload automatically'} ---\n${customText}${customBlock()}${actorBlock(actor)}${usedBlock()}${registryBlock()}${performanceBlock()}${ragBlock()}${brandBlock(accountId)}${assetsBlock(project.workspace_dir)}${kbBlock()}${styleBlock(override && override.style)}${contentTypeBlock(override && override.contentType)}${envBlock()}${rule}${research ? RESEARCH_RULE : ''}${FRESH_CONTENT_RULE}${qc ? PIPELINE_RULE : PIPELINE_RULE_NOQC}${qcText ? '\n\n' + qcText : ''}${qc ? QC_RULE : ''}${renderOnly ? RENDER_ONLY_RULE : AUTO_POST_RULE}${ctaBlock}`
    prompt = prompt
      .split('__PY__').join(BASE_PY)
      .split('__SCRIPTS__').join(BASE_SCRIPTS)
      .split('C:/Project/harness/scripts').join(BASE_SCRIPTS)
      .split('C:/Project/harness/workspaces/meme-studio').join(BASE_WS)
      .split('C:/Project/harness/workspaces/video-studio').join(BASE_WS)
      .replace(/\\/g, '/')
    let envExtra = null
    if (needsAccount) {
      try {
        const cred = fb.tokenFor(accountId)
        if (cred) envExtra = { FB_PAGE_ID: cred.pageId, FB_PAGE_TOKEN: cred.token, FB_API_VERSION: cred.apiVersion }
      } catch {}
      if (!envExtra) {
        const msg = 'facebook token unreadable â€” re-verify the account in the Publish tab'
        put('last_err', msg)
        pushHistory({ ts: new Date().toISOString(), reason, sessionId: null, post: null, ok: false, error: msg })
        return null
      }
    }
    activity(activityKind(slug), 'debug: starting claude in ' + slug + ' bin=' + (global.__whichTest || 'check Settings'))
    const r = runner.start({ project, tool: 'claude', prompt, skipPerms: true, envExtra })
    if (!r || !r.sessionId) {
      activity(activityKind(slug), 'debug: runner.start returned nothing â€” see Report/error. which(claude)=' + require('./util').which('claude'))
      put('last_err', 'could not start claude session')
      pushHistory({ ts: new Date().toISOString(), reason, sessionId: null, post: null, ok: false, error: 'could not start claude session' })
      return null
    }
    put('last_run', new Date().toISOString())
    put('last_err', '')
    put('last_session', String(r.sessionId))
    try { activity(activityKind(slug), `Bot run (${slug}) ${reason} started â†’ session ${r.sessionId}`) } catch {}
    trackSession(r.sessionId, reason, postPlan, postMode)
    if (reason === 'schedule') scheduleNext()
    return r.sessionId
  }

  function launchPost(pending) {
    const project = db.prepare(`SELECT * FROM projects WHERE slug = ?`).get(slug)
    if (!project) return null
    let envExtra = null
    try {
      const cred = fb.tokenFor(pending.accountId)
      if (cred) envExtra = { FB_PAGE_ID: cred.pageId, FB_PAGE_TOKEN: cred.token, FB_API_VERSION: cred.apiVersion }
    } catch {}
    // Integrity check: the staged file must still exist (and ideally be unchanged).
    let intact = false
    if (pending.path && fs.existsSync(pending.path)) {
      intact = true
      if (pending.size != null) {
        try { intact = fs.statSync(pending.path).size === pending.size } catch { intact = false }
      }
    }
    if (!envExtra || !pending.path || !intact) {
      putPendingPosts(readPendingPosts().filter((p) => p.id !== pending.id))
      cleanStaged(pending.path)
      const msg = intact ? 'facebook token unreadable' : 'rendered file missing or changed since generation'
      put('last_err', `scheduled post failed: ${msg}`)
      pushHistory({ ts: new Date().toISOString(), reason: 'scheduled post', sessionId: null, post: null, ok: false, error: msg })
      return null
    }
    const filePath = pending.path.replace(/\\/g, '/')
    const cta = commentCtaBlock(allowCommentCta, pending.commentCta)
    const p = `--- scheduled post (${slug}): upload the already-rendered file ---\nFile to post: ${filePath}\n${brandBlock(pending.accountId)}${POST_ONLY_RULE}${envBlock()}${cta}`
    const r = runner.start({ project, tool: 'claude', prompt: p, skipPerms: true, envExtra })
    if (!r || !r.sessionId) {
      putPendingPosts(readPendingPosts().filter((p) => p.id !== pending.id))
      put('last_err', 'scheduled post failed: could not start post session')
      pushHistory({ ts: new Date().toISOString(), reason: 'scheduled post', sessionId: null, post: null, ok: false, error: 'could not start post session' })
      return null
    }
    const withSession = { ...pending, postSessionId: r.sessionId }
    putPendingPosts(readPendingPosts().map((p) => p.id === pending.id ? withSession : p))
    try { activity(activityKind(slug), `Bot (${slug}) posting scheduled render â†’ session ${r.sessionId}`) } catch {}
    trackPost(withSession)
    return r.sessionId
  }

  function scheduleNext() {
    const raw = settings.get(prefix + 'every_h')
    if (raw === 'multi') {
      const times = multiTimes && multiTimes.length ? multiTimes : ['08:50', '17:50', '20:50', '22:50']
      const off = tzOffset() !== null ? tzOffset() : 0
      const shifted = new Date(Date.now() + off * 3600000)
      let best = null
      for (const t of times) {
        const m = String(t).match(/^(\d{1,2}):(\d{2})$/)
        if (!m) continue
        let cand = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate(), Number(m[1]), Number(m[2])) - off * 3600000
        if (cand <= Date.now()) cand += 24 * 3600000
        if (!best || cand < best) best = cand
      }
      if (best) put('next_run', new Date(best).toISOString())
      return
    }
    if (raw === 'once') {
      const o = settings.get(prefix + 'once_at')
      const t = new Date(o)
      if (o && !isNaN(t.getTime())) {
        if (t.getTime() <= Date.now()) { put('enabled', '0'); put('next_run', ''); return }
        put('next_run', t.toISOString())
        return
      }
      put('enabled', '0')
      put('next_run', '')
      return
    }
    if (raw === 'days') {
      const days = String(settings.get(prefix + 'days') || '')
        .split(',').map((n) => Number(n)).filter((n) => n >= 0 && n <= 6)
      const list = days.length ? days : [0, 1, 2, 3, 4, 5, 6]
      const m = getStr('at', '09:00').match(/^(\d{1,2}):(\d{2})$/)
      const hh = m ? Number(m[1]) : 9
      const mm = m ? Number(m[2]) : 0
      const off = tzOffset()
      if (off === null) {
        const d = new Date()
        d.setHours(hh, mm, 0, 0)
        let guard = 0
        while (!list.includes(d.getDay()) || d.getTime() <= Date.now()) {
          d.setDate(d.getDate() + 1)
          d.setHours(hh, mm, 0, 0)
          if (++guard > 400) break
        }
        put('next_run', d.toISOString())
        return
      }
      const nowShifted = new Date(Date.now() + off * 3600000)
      let t = Date.UTC(nowShifted.getUTCFullYear(), nowShifted.getUTCMonth(), nowShifted.getUTCDate(), hh, mm) - off * 3600000
      let guard = 0
      while (guard < 400) {
        const shifted = new Date(t + off * 3600000)
        if (t > Date.now() && list.includes(shifted.getUTCDay())) break
        t += 24 * 3600000
        guard++
      }
      put('next_run', new Date(t).toISOString())
      return
    }
    if (raw === 'custom') {
      const m = getStr('at', '09:00').match(/^(\d{1,2}):(\d{2})$/)
      const hh = m ? Number(m[1]) : 9
      const mm = m ? Number(m[2]) : 0
      const off = tzOffset()
      if (off === null) {
        const d = new Date()
        d.setHours(hh, mm, 0, 0)
        if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1)
        put('next_run', d.toISOString())
        return
      }
      const shifted = new Date(Date.now() + off * 3600000)
      let t = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate(), hh, mm) - off * 3600000
      if (t <= Date.now()) t += 24 * 3600000
      put('next_run', new Date(t).toISOString())
      return
    }
    const every = getNum('every_h', 6)
    put('next_run', new Date(Date.now() + every * 3600 * 1000).toISOString())
  }

  function check() {
    reconcileRunning()
    if (settings.get(prefix + 'runnow') === '1') {
      if (countRunning() >= MAX_RUNNING) return
      put('runnow', '0')
      activity(activityKind(slug), 'debug: runnow consumed, launching ' + slug)
      launch('manual')
      if (settings.get(prefix + 'enabled') === '1') scheduleNext()
      return
    }
    // Fire every pending "post later" that is due (they are independent).
    const now = Date.now()
    for (const pending of readPendingPosts()) {
      if (!pending || !pending.path || !pending.postAt || pending.postSessionId) continue
      if (now >= new Date(pending.postAt).getTime()) {
        if (countRunning() >= MAX_RUNNING) break
        launchPost(pending)
      }
    }
    // Fire every queued one-off run that is due (up to the concurrency cap).
    const queue = readQueue()
    if (queue.length) {
      const due = queue
        .filter((q) => q && (q.atMs || q.at) && (q.atMs ? q.atMs : new Date(q.at).getTime()) <= now)
        .sort((a, b) => (a.atMs || new Date(a.at)) - (b.atMs || new Date(b.at)))
      for (const entry of due) {
        if (countRunning() >= MAX_RUNNING) break
        activity(activityKind(slug), `Bot (${slug}) queued run firing (was set for ${new Date(entry.at).toLocaleString()})`)
        const r = launch('schedule', { postMode: entry.postMode, postAtClock: entry.postAt, accountId: entry.accountId, commentCta: entry.commentCta, contentType: entry.contentType, style: entry.style })
        if (r) {
          putQueue(readQueue().filter((q) => q.id !== entry.id))
        } else {
          activity(activityKind(slug), `Bot (${slug}) queued run could NOT start — keeping it queued (check account/prompt)`)
          break
        }
      }
    }
    if (settings.get(prefix + 'enabled') !== '1') return
    if (countRunning() >= MAX_RUNNING) return
    const next = settings.get(prefix + 'next_run')
    if (!next) { scheduleNext(); return }
    if (Date.now() >= new Date(next).getTime()) launch('schedule')
  }

  setInterval(check, 30000)

  return { check, launch, launchPost, nextPostAt, readPendingPosts, readHistory, readUsed, DEFAULT_PROMPT: defaultPrompt, ACTOR_POOL: actorPool || [] }
}

module.exports = { createBotScheduler, MEME_ACTOR_POOL, MEME_RULE, VIDEO_RULE, STATIC_RULE, STATIC_MEME_RULE, MEME_SKILL_FILE, RENDER_ONLY_RULE, POST_ONLY_RULE }
