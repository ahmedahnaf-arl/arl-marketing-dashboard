'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { app } = require('electron')
const { initDb } = require('./db')
const { openWindow } = require('./window')
const { register } = require('./ipc')
const { createSessions } = require('./sessions')
const { createRunner } = require('./runner')
const { createScraper } = require('./scrapers/service')
const { createAssets } = require('./assets')
const { createOutputs } = require('./outputs')
const { createMemes } = require('./memes')
const { createFbAccounts } = require('./fb')
const { createRegistry } = require('./registry')
const { createPerformance } = require('./performance')
const { fingerprintFile } = require('./fingerprint')
const { createBotScheduler, MEME_ACTOR_POOL, MEME_RULE, VIDEO_RULE, STATIC_RULE, STATIC_MEME_RULE, MEME_SKILL_FILE } = require('./memeScheduler')
const { createCreateStudio } = require('./createStudio')
const { createRepoLaunch } = require('./repoLaunch')
const { createJobServer } = require('./jobServer')
const { createKb } = require('./kb')
const { recoverAgentIds } = require('./recover')
const { ROOT, DATA_DIR, ASSETS_DIR, WORKSPACES_DIR, slugify, nowIso } = require('./util')

const settings = {
  get(key) {
    const row = db.prepare(`SELECT value FROM settings WHERE key = ?`).get(key)
    return row ? row.value : null
  },
  put(key, value) {
    db.prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, String(value))
  },
}

let db

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const w = require('electron').BrowserWindow.getAllWindows()[0]
    if (w) {
      if (w.isMinimized()) w.restore()
      w.focus()
    }
  })
}

app.whenReady().then(() => {
  db = initDb(DATA_DIR)
  const win = openWindow()
  const emit = (channel, payload) => {
    if (!win.isDestroyed()) win.webContents.send(channel, payload)
  }
  const sessions = createSessions({ db, emit })
  const runner = createRunner({ db, emit })
  const scraper = createScraper({ db, emit })
  const assets = createAssets({ db, emit, assetsDir: ASSETS_DIR })
  const outputs = createOutputs({ db, emit, workspacesDir: WORKSPACES_DIR })
  const registry = createRegistry({ rootDir: ROOT, log: (m) => console.log(m) })
  registry.ensureSchema().then((r) => {
    if (r.ok) console.log('[registry] connected → ' + JSON.stringify(registry.config()))
    else console.log('[registry] inactive: ' + r.error)
  })
  async function recordAsset(entry) {
    if (!registry.enabled()) return { ok: false, error: 'registry not configured' }
    const payload = { ...entry }
    if (entry.filePath) {
      const fp = await fingerprintFile(ROOT, entry.filePath)
      if (fp.ok) {
        payload.sha256 = fp.sha256
        payload.phash = fp.phash
        payload.phashFrames = fp.phash_frames
        payload.sizeBytes = fp.size
        payload.durationSec = fp.duration
        payload.width = fp.width
        payload.height = fp.height
      }
    }
    return registry.record(payload)
  }
  const fb = createFbAccounts({ db, emit, dataDir: DATA_DIR, recordAsset })
  const memes = createMemes({ db, emit, fb, recordAsset })
  const performance = createPerformance({ db, fb, registry, rootDir: ROOT, log: (m) => console.log(m) })
  for (const p of db.prepare(`SELECT * FROM projects`).all()) {
    outputs.scanProject(p)
    outputs.watch(p)
  }
  assets.cleanAll()
  const createActivity = (kind, message, meta) => {
    db.prepare(`INSERT INTO activities (ts, kind, message, meta) VALUES (?,?,?,?)`).run(nowIso(), kind, message, meta ? JSON.stringify(meta) : null)
    emit('activities', { ts: nowIso(), kind, message, meta })
  }
  const createStudio = createCreateStudio({ db, runner, fb, settings, emit, activity: createActivity })
  createStudio.ensureProject()
  // Repo Launch: generate a launch video from a project repo already on this machine.
  const repoLaunch = createRepoLaunch({ db, runner, settings, emit, activity: createActivity })
  repoLaunch.ensureProject()
  {
    // Created after the boot scan above — register its (small) workspace so
    // staged renders show up in the Projects gallery like other studios.
    const rlProject = db.prepare(`SELECT * FROM projects WHERE slug = 'repo-launch'`).get()
    if (rlProject) { outputs.scanProject(rlProject); outputs.watch(rlProject) }
  }
  // Localhost job server: lets competitor-radar (or any local process) start a
  // Create Studio generation over HTTP. Bound to 127.0.0.1 and token-gated.
  const jobServer = createJobServer({ db, settings, createStudio, fb, activity: createActivity, log: (m) => console.log(m) })
  jobServer.start()
  const kb = createKb({ log: (m) => console.log(m) })
  kb.refresh().catch((e) => console.log('[kb] ' + e.message))
  const kbTimer = setInterval(() => kb.refresh().catch(() => {}), 6 * 3600 * 1000)
  if (kbTimer.unref) kbTimer.unref()
  const api = register({ db, win, sessions, runner, scraper, assets, outputs, memes, fb, settings, registry, performance, createStudio, repoLaunch })

  const MEME_PROMPT = `Make a meme from POPULAR Bangla and Hindi movie clips.

Actors / films to pick from:
- Bangla: Manna, Dipjol, Bapparaz (Bapparaj) and other popular Bangla movie icons (Shakib Khan, Omor Sani, etc.)
- Hindi: Akshay Kumar, Govinda and similar comedy/action stars in popular meme-ready movie scenes

Rules:
1. Pick a short expressive reaction/beat (~5-20s is ideal) from a popular Bangla or Hindi movie upload.
2. NEVER use old black-and-white Hindi classics or 1950s-1980s Hindi films. Modern Hindi and Bangla commercial cinema only.
3. Write Bangla top + bottom captions (each max ~50 chars) that land the corporate-office joke.
4. If a clip fails to download or the source is low quality, quickly move to the next candidate — no long licence archaeology, no copyright lectures for short clip memes on this Page.
5. Render the meme, then publish it through scripts/publish_gate.py to the selected Facebook Page (the gate re-checks duplicates + QC) and reply with the permalink.`

  const VIDEO_PROMPT = `Produce ONE finished video with the selected skill.

The video is for {{brand}} and must be produced from scratch using approved assets only. Do not use YouTube clips, downloaded footage, or unapproved third-party content.

Aim: Create a polished, exactly 20-second short video with professional voiceover, subtitles, real background music, sound effects, branding, outro, and final logo animation.

Rules:

1. Follow the selected skill's workflow precisely. The selected skill is authoritative for the production pipeline, editing process, specifications, and rendering method.

2. Recursively inspect the provided asset folder before editing. Select only the logo, model, outro, logo animation, screenshots, footage, and other assets whose folder or filename clearly matches https://drive.google.com/drive/folders/1n-h7weaiX4tizdMDLS68EahHFBTLwiQ3?usp=drive_link. Never use another brand's asset or recreate an existing branded asset.

3. Display the official static brand logo from the asset folder in the upper-right corner throughout the main video. Preserve its original colors, transparency, and exact aspect ratio. Do not animate, stretch, crop, recolor, outline, or place it inside a background box. Keep it approximately 8–12% of the frame width with proper safe margins.

4. Integrate the model naturally into each relevant scene. The model must support the script through an appropriate pose, expression, action, wardrobe, environment, and interaction with the product or surrounding objects. Do not show the model as a random standalone image, floating cutout, framed portrait, or unrelated decoration.

MODEL PLACEMENT & NATURAL PERFORMANCE — mandatory. Use the brand-relevant model image from the asset folder and integrate the model naturally into the scene; never leave them standing like a stiff robot or place them as a floating static cutout. Add subtle, realistic motion where appropriate — natural posture shifts, breathing, small body movements, purposeful hand gestures, and gentle head movement. The model's gaze, facial expression, pose, clothing, and interaction must match the script, product, and emotional context of each scene. Do not make the model stare blankly, randomly look around, repeat the same gesture, or move continuously without purpose. Keep movements restrained and professional, with realistic anatomy, stable facial identity, natural hands, and smooth transitions. When relevant, make the model point to, demonstrate, present, or react to the product/dashboard so the person and product feel like one intentional composition — not two separate visual elements.

5. Use only one primary text system at a time. When subtitles are visible, do not display separate headline copy at the top of the same frame. Highlight important power words within the subtitle instead of repeating them elsewhere. A standalone opening hook may appear only before the regular subtitle sequence begins.

6. Place subtitles within the lower-third safe zone, approximately 68–78% down the frame height. Keep them to a maximum of two lines and use large, mobile-readable typography. Highlight only essential words through brand color, semibold or bold weight, scale, or subtle animation.

7. Keep the full video exactly 20 seconds. The required ending order is: main video → brand outro → final logo animation. The outro must play first, followed by the separate logo animation as the final visual. Remove the upper-right watermark before the outro begins and transition naturally between all three sections.

8. AUDIO IS MANDATORY. Use the OpenMontage audio helper at:
   C:\\Users\\user\\OpenMontage\\.venv\\Scripts\\python.exe C:\\Project\\harness\\scripts\\free_av.py
   (Every command below is run with that venv Python.)

A. Voiceover
- Use ElevenLabs as the primary engine. The helper automatically falls back to edge-tts if the API key is missing, invalid, errors, or the ElevenLabs character quota is exhausted.
- Write the complete voiceover into one file at 03-script/VO_LINES.txt.
- Synthesise the entire voiceover in one pass. Never generate the voiceover separately per scene.
- Default voice: george (warm British male). Other approved voices: daniel, adam, eric, chris, brian, bella, matilda, alice, sarah, laura, river, charlie, callum, liam, harry, will, jessica, lily, and bill.
- Select another male or female voice only when it fits the brand, audience, and emotional direction better.
- Keep the delivery corporate, clear, confident, and natural. Use a softer, empathetic delivery for lines involving pain, concern, care, or reassurance.
- Do not expose, print, or copy the API key from C:\\Users\\user\\OpenMontage\\.env.
Run:
  free_av.py voice --text-file 03-script/VO_LINES.txt --out assets/voice/vo.wav --voice george
The helper handles the fallback automatically. Optional explicit controls:
  free_av.py voice --text-file 03-script/VO_LINES.txt --out assets/voice/vo.wav --engine elevenlabs --voice george
  free_av.py voice --text-file 03-script/VO_LINES.txt --out assets/voice/vo.wav --engine edge --voice en-US-AndrewMultilingualNeural

B. Background music
- Use a real royalty-free CC0 track from the helper's approved local music library. The music must require no attribution.
- Choose a track that matches the brand, pace, and emotional tone.
- Use a unique seed for every run so consecutive videos do not reuse the same track.
- BGM must play continuously for the entire 20 seconds. It is ducked under the voiceover and returns to full level after the voiceover ends, through the logo and outro.
- Do not synthesise a music bed. Never use numpy make_bed. Never use an unlicensed or unverified track.
Run:
  free_av.py bgm --out assets/audio/bgm.wav --duration 20 --query "calm modern corporate technology" --seed {{unique_run_seed}}

C. Mix (voiceover + music)
- Mix the voiceover and music into ONE bed exactly 20 seconds long: voiceover at full level, music ducked underneath it, and the music back at full level once the voiceover ends.
Run:
  free_av.py mix --vo assets/voice/vo.wav --music assets/audio/bgm.wav --out assets/audio/mix.wav --duration 20
Or one shot (produces vo.wav, bgm.wav and audio-mix.wav):
  free_av.py full --text-file 03-script/VO_LINES.txt --out-dir assets/audio --duration 20 --voice george --query "calm modern corporate technology" --seed {{unique_run_seed}}

D. Mux the final audio onto the render (keep video, replace audio):
  ffmpeg -y -i render.mp4 -i assets/audio/mix.wav -map 0:v -map 1:a -c:v copy -c:a aac -shortest final.mp4

E. Verify: voiceover clear; music present the whole time and clearly louder once the voiceover stops; audio present; no clipping; video exactly 20.00 seconds.`

  const STATIC_PROMPT = `Produce ONE finished branded static image for {{brand}} using the selected skill and the available files inside {{asset_folder}}. This must be a professionally designed photo post, not a video or YouTube-based asset. Use the explicitly requested ratio; if none is provided, use 1080×1350 px (4:5).

Rules:

1. Read the selected skill fully before designing. Extract only the verified brand guidelines, colors, fonts, website, target audience, product facts, strongest customer benefit, and CTA. The skill is authoritative for brand and product information.

2. Recursively inspect the entire {{asset_folder}} before ideation. Build an internal inventory of all available logos, models, product screenshots, dashboard screens, devices, product images, icons, backgrounds, and supporting visual elements.

3. Treat {{asset_folder}} as the mandatory single source for all logos, models, people, screenshots, dashboards, product visuals, icons, and branded assets. Do not generate, redraw, recreate, download, or substitute any of these assets. AI may only create a neutral environmental background, lighting, shadows, or non-branded supporting scenery. If a required core asset is missing, stop and report it instead of inventing one.

4. Internally develop three visual concepts using only the available assets and select the concept that communicates the headline most clearly. Do not automatically repeat the same model-and-dashboard composition. Choose the most relevant model, screenshot, device, props, and layout based on the copy. Render only one final concept.

5. Keep the visible copy minimal: one headline of no more than 6–8 words, one CTA of 2–4 words, and the official URL. Do not add paragraphs, feature lists, captions, badges, or secondary copy unless explicitly provided.

6. Art-direct the typography based on meaning. Make the most important word or phrase approximately 130–160% larger than the supporting words. Use regular, semibold, bold, or italic styles purposefully. When relevant, emphasize one key word with a brand-colored pill, rounded outline, circle, underline, or contrasting color. Use no more than two emphasis treatments.

7. When using a model, select the most contextually relevant model file from {{asset_folder}}. Preserve the model’s real face, identity, body, clothing, pose, and hands. Do not generate a replacement model or alter the person. Build the scene around the selected pose and use cropping, scale, lighting, color correction, and shadows to integrate the model naturally.

8. When showing the product, use the exact screenshot or dashboard file from {{asset_folder}}. Preserve its original UI and content. Place it naturally inside an appropriate monitor, laptop, phone, tablet, browser frame, or clean product panel only when the headline requires it. Do not fabricate UI, replace screenshot content, or use a dashboard when another available asset communicates the idea better.

9. Place the official logo from {{asset_folder}} in a dedicated clear zone in the top-right corner. Set its target width to approximately 28% of the canvas and never below 280 px on a 1080 px-wide canvas. Preserve its aspect ratio and colors, maintain approximately 4% safe margin, and ensure strong contrast. Place the official URL in the bottom-left and one high-contrast CTA button in the bottom-right.

10. Render the final PNG or JPG into the workspace renders folder. Verify that it exists, exceeds 50KB, and passes QA for correct asset usage, logo visibility, typography, spelling, natural integration, screenshot accuracy, clipping, and mobile readability. Then publish only the verified final image to the selected Facebook Page; this run is pre-approved. Confirm that the correct post is live and return the real permalink and final filename. Never claim success if rendering or publishing fails.`

  const STATIC_MEME_PROMPT = `Make a CORPORATE STATIC meme from a popular Bangla/Hindi movie clip.

Actors / films to pick from:
- Bangla: Manna, Dipjol, Bapparaz, Shakib Khan, Omor Sani and other popular Bangla movie icons
- Hindi: Akshay Kumar, Govinda and similar comedy/action stars in popular meme-ready movie scenes

Rules:
1. Pick a short expressive beat (~3-20s is ideal) from a popular Bangla or Hindi movie upload.
2. NEVER use old black-and-white Hindi classics or 1950s-1980s Hindi films. Modern commercial cinema only.
3. Write Bangla top + bottom captions (each max ~50 chars) that land the corporate-office joke.
4. Render ONE square 1080x1080 static meme IMAGE (.png) — a single movie still with the captions burned in (memepipeline.py --still).
5. If a clip fails to download or the source is low quality, quickly move to the next candidate.
6. Then publish it through scripts/publish_gate.py (studio meme) to the selected Facebook Page and reply with the permalink.`

  const memeScheduler = createBotScheduler({
    db, runner, fb, settings, activity: api.activity, registry, performance,
    prefix: 'meme_sched_', slug: 'meme-studio',
    actorPool: MEME_ACTOR_POOL, useUsed: true,
    baseSkillFile: MEME_SKILL_FILE, defaultSkill: 'youtube-meme-pipeline',
    defaultPrompt: MEME_PROMPT, rule: MEME_RULE,
    multiTimes: ['08:50', '17:50', '20:50', '22:50'],
    qc: false,
  })
  if (!settings.get('meme_sched_prompt')) {
    settings.put('meme_sched_prompt', memeScheduler.DEFAULT_PROMPT)
  }
  // Default meme schedule: run 4x daily at the set times.
  if (!settings.get('meme_sched_every_h')) {
    settings.put('meme_sched_every_h', 'multi')
    settings.put('meme_sched_enabled', '1')
    settings.put('meme_sched_post_mode', 'after')
    settings.put('meme_sched_next_run', '')
  }
  memeScheduler.check()

  const videoScheduler = createBotScheduler({
    db, runner, fb, settings, activity: api.activity, registry, performance,
    prefix: 'video_sched_', slug: 'video-studio',
    actorPool: null, useUsed: false,
    baseSkillFile: null, defaultSkill: 'general-video',
    defaultPrompt: VIDEO_PROMPT, rule: VIDEO_RULE,
    allowCommentCta: true, research: true,
  })
  if (!settings.get('video_sched_prompt')) {
    settings.put('video_sched_prompt', videoScheduler.DEFAULT_PROMPT)
  }
  videoScheduler.check()

  const staticScheduler = createBotScheduler({
    db, runner, fb, settings, activity: api.activity, registry, performance,
    prefix: 'static_sched_', slug: 'static-studio',
    actorPool: null, useUsed: false,
    baseSkillFile: null, defaultSkill: 'general-static',
    defaultPrompt: STATIC_PROMPT, rule: STATIC_RULE,
    allowCommentCta: true, research: true,
  })
  if (!settings.get('static_sched_prompt')) {
    settings.put('static_sched_prompt', staticScheduler.DEFAULT_PROMPT)
  }
  staticScheduler.check()

  // Static Memes — corporate movie-still memes (image), QC-exempt like the video memes.
  const staticMemeScheduler = createBotScheduler({
    db, runner, fb, settings, activity: api.activity, registry, performance,
    prefix: 'memestatic_sched_', slug: 'meme-static-studio',
    actorPool: MEME_ACTOR_POOL, useUsed: true,
    baseSkillFile: null, defaultSkill: 'youtube-meme-pipeline',
    defaultPrompt: STATIC_MEME_PROMPT, rule: STATIC_MEME_RULE,
    multiTimes: ['09:20', '18:20', '21:20'],
    qc: false,
  })
  if (!settings.get('memestatic_sched_prompt')) {
    settings.put('memestatic_sched_prompt', staticMemeScheduler.DEFAULT_PROMPT)
  }
  if (!settings.get('memestatic_sched_every_h')) {
    settings.put('memestatic_sched_every_h', 'multi')
    settings.put('memestatic_sched_enabled', '1')
    settings.put('memestatic_sched_post_mode', 'after')
    settings.put('memestatic_sched_next_run', '')
  }
  staticMemeScheduler.check()

  // Performance poller: first pass ~25s after boot, then every 6 hours.
  const pollPerf = () => performance.poll({ days: 30 }).then((r) => {
    if (r && r.ok) console.log(`[performance] ${r.stored}/${r.posts} snapshot(s) stored`)
    else if (r && r.error) console.log('[performance] ' + r.error)
  }).catch((e) => console.log('[performance] ' + e.message))
  setTimeout(pollPerf, 25000)
  const perfTimer = setInterval(pollPerf, 6 * 3600 * 1000)
  if (perfTimer.unref) perfTimer.unref()

  const orphaned = runner.sweepRunningRows()
  if (orphaned > 0) {
    console.log(`[harness] swept ${orphaned} orphaned session(s) from previous runs`)
  }
  const recovered = recoverAgentIds(db)
  if (recovered > 0) {
    console.log(`[harness] recovered ${recovered} Claude conversation id(s) → 💬 Continue available`)
  }
  let studio = db.prepare(`SELECT * FROM projects WHERE slug = 'meme-studio'`).get()
  if (!studio) {
    const dir = path.join(WORKSPACES_DIR, 'meme-studio')
    fs.mkdirSync(dir, { recursive: true })
    db.prepare(`INSERT INTO projects (name, slug, workspace_dir, tool, created_at) VALUES (?,?,?,?,?)`)
      .run('Meme Studio', 'meme-studio', dir, 'claude', nowIso())
    studio = db.prepare(`SELECT * FROM projects WHERE slug = 'meme-studio'`).get()
  }
  fs.mkdirSync(path.join(studio.workspace_dir, 'renders'), { recursive: true })

  let vstudio = db.prepare(`SELECT * FROM projects WHERE slug = 'video-studio'`).get()
  if (!vstudio) {
    const dir = path.join(WORKSPACES_DIR, 'video-studio')
    fs.mkdirSync(dir, { recursive: true })
    db.prepare(`INSERT INTO projects (name, slug, workspace_dir, tool, created_at) VALUES (?,?,?,?,?)`)
      .run('Video Studio', 'video-studio', dir, 'claude', nowIso())
    vstudio = db.prepare(`SELECT * FROM projects WHERE slug = 'video-studio'`).get()
  }
  fs.mkdirSync(path.join(vstudio.workspace_dir, 'renders'), { recursive: true })

  let sstudio = db.prepare(`SELECT * FROM projects WHERE slug = 'static-studio'`).get()
  if (!sstudio) {
    const dir = path.join(WORKSPACES_DIR, 'static-studio')
    fs.mkdirSync(dir, { recursive: true })
    db.prepare(`INSERT INTO projects (name, slug, workspace_dir, tool, created_at) VALUES (?,?,?,?,?)`)
      .run('Static Studio', 'static-studio', dir, 'claude', nowIso())
    sstudio = db.prepare(`SELECT * FROM projects WHERE slug = 'static-studio'`).get()
  }
  fs.mkdirSync(path.join(sstudio.workspace_dir, 'renders'), { recursive: true })

  let mstudio = db.prepare(`SELECT * FROM projects WHERE slug = 'meme-static-studio'`).get()
  if (!mstudio) {
    const dir = path.join(WORKSPACES_DIR, 'meme-static-studio')
    fs.mkdirSync(dir, { recursive: true })
    db.prepare(`INSERT INTO projects (name, slug, workspace_dir, tool, created_at) VALUES (?,?,?,?,?)`)
      .run('Static Memes', 'meme-static-studio', dir, 'claude', nowIso())
    mstudio = db.prepare(`SELECT * FROM projects WHERE slug = 'meme-static-studio'`).get()
  }
  fs.mkdirSync(path.join(mstudio.workspace_dir, 'renders'), { recursive: true })
  if (process.argv.includes('--smoke')) {    setTimeout(async () => {
      try {
        const raw = JSON.stringify([{ question: 'Which city?', header: 'City', options: [{ label: 'Dhaka', description: 'The capital of Bangladesh.' }, { label: 'Chittagong', description: 'The port city of Bangladesh.' }], multiSelect: false }])
        const res = await win.webContents.executeJavaScript(`(() => {
          window.__vh.clearPending()
          const payload = ${JSON.stringify('{"tool_name":"Bash","input":{"command":"cd videos && npx hyperframes || true","description":"run build"}}')}
          window.__vh.setPending({ requestId: 'ask-test-1', sessionId: 777, tool: 'Bash', askType: 'permission', input: payload, options: [] })
          const evReq = { kind: 'request', data: JSON.stringify({ requestId: 'ask-test-1', sessionId: 777, tool: 'Bash', input: payload, askType: 'permission' }) }
          const evTool = { kind: 'tool', data: '→ Bash — cd videos && npx hyperframes || true' }
          const html = window.__vh.sessLogHtml([evTool, evReq], true)
          const cardCount = (html.match(/px-card/g) || []).length
          const allowBtn = html.includes('Allow') && html.includes('Always allow') && html.includes('Deny')
          const inlineAfterTool = html.indexOf('px-card') > html.indexOf('Bash — cd videos')
          return { cardCount, allowBtn, inlineAfterTool, requestIdOnCard: html.includes('ask-test-1'), noRawJson: !html.includes('"tool_name"') && !html.includes('"input"') }
        })()`)
        console.log('PROBE ' + JSON.stringify(res))
      } catch (e) {
        console.log('PROBE ERROR ' + e.message)
      }
      console.log('SMOKE OK')
      setTimeout(() => {
        app.exit(0)
        process.exit(0)
      }, 100)
    }, 4000)
  }
})

app.on('window-all-closed', () => app.quit())
