# Marketing OS

Desktop **control tower for AI video & meme pipelines**. Scrape the web, pool ideas, send them to projects, then drive **Claude Code / Codex / OpenCode** from one Electron app — live terminal or one-click autopilot — with brand assets injected automatically and every output catalogued.

Built for a Bangla/English social-media publishing workflow: it can autonomously **find clips, make memes/videos, and post them to Facebook Pages on a schedule**, all through skill-driven Claude sessions.

---

## What it does

| Piece | Description |
|---|---|
| **Projects** | One workspace per channel/brand: `workspaces/<slug>/` with agent files, briefs, sessions, outputs. |
| **Live terminal** | Real PTY (node-pty + xterm.js) running `claude` / `codex` / `opencode` in a project folder, with a **model** picker for the session. |
| **Autopilot** | One-click headless run (`claude -p` stream-json, `codex exec`, `opencode run`) with brief + brand assets + your instructions; approvals and AskUserQuestion handled in-app. |
| **`/` skill picker** | In run/chat prompt boxes, type `/` to attach any installed skill (scanned from `~/.claude/skills`, `~/.agents/skills`, `~/.config/opencode/skills`, Claude Code **plugin** installs under `~/.claude/plugins/cache/*/*/*/skills`, + the bundled `skills/`). The skill's SKILL.md is injected into that session. |
| **Meme Studio** | Scheduled Claude session: search YouTube (yt-dlp), download a movie-clip beat (Manna / Dipjol / Bapparaz / Akshay / Govinda & co — **never old Hindi classics**), burn Bangla captions, render, and **auto-post** to the chosen Facebook Page. |
| **Video Studio** | Same engine for **our own videos**: pick a skill (general-video, product-launch-video, …), an **animation style preset** (UI Animation Explainer 01–04), a **Google Drive Asset folder** (public, folder named `Asset` with brand subfolders), prompt, schedule — run produces ONE verified video and posts it. |
| **Schedulers** | Per-bot: every 2/4/6/12/24h or **Daily at HH:MM**, save / ▶ run now / stop / open session, live status (sidebar badge shows both bots), full run history with post permalinks. Meme bot rotates actors and never reuses clips from the last 14 days; download-from-YouTube and auto-post are mandatory rules in every run. |
| **Idea Pool** | Scrape any URL/RSS into a searchable pool, send ideas to projects as briefs. |
| **Brand assets** | Drop md/images into `assets/` (brand bible, product bible) — injected into every agent run. |
| **Outputs** | Watches every project folder; videos/images/docs/audio appear in a gallery automatically. |
| **Facebook publishing** | Page credentials stored **AES-256-GCM encrypted** locally (never logged, never shown); the app injects `FB_PAGE_ID`/`FB_PAGE_TOKEN` into the bot session's env, and scripts post via the Graph API `/videos` endpoint. |
| **Content registry** | Every generated/published asset is recorded in **PostgreSQL** with an exact hash + perceptual hash + source info, so the same video/static/meme is never produced or lightly re-edited twice. Agents check it before generating. |
| **Custom content** | In **Meme / Video / Static**, hand the bot a specific asset: **upload an image or video** (copied into the studio workspace) or set a **source** URL / local path. It's injected into the run so the piece is built around it — the pipeline (dedup → record → QC → gate) still applies. |
| **Repo Launch** | Add a **project folder that already exists on this machine** and generate a launch video for it. Claude Code runs *inside that repo* so the `brag` skill reads the real code; the run is read-only apart from `<repo>/brag-output/`. Voiceover + music come from **OpenMontage** (`scripts/free_av.py`, ElevenLabs → edge-tts fallback). The finished mp4 is copied into `workspaces/repo-launch/renders/` and **plays on screen** — no upload or publish step. |
| **Registry tab** | Dashboard over the Postgres registry: assets, published, **duplicates blocked**, QC pass rate, checks run, feedback — with page/studio/search filters. |
| **Feedback tab** | Anyone can leave **manual feedback** (rating / sentiment / comment) about a static, video or meme; stored in Postgres and summarised in the Registry tab. |
| **Performance store** | Every published post's Facebook metrics (reach, impressions, likes, comments, shares, views, engagement) are polled on a schedule and stored as **time-series snapshots** in Postgres. A digest is fed into the generation loop, and a **Performance** tab shows it in the app. |

---

## Quick start

```bash
npm install
npm approve-scripts   # allow node-pty / better-sqlite3 / electron install scripts
npx electron-rebuild -f -o better-sqlite3,node-pty
npm start
```

Requirements on PATH:

- `claude` / `codex` / `opencode` (the ones you use)
- `yt-dlp`, `ffmpeg`, `ffprobe`
- Python + Pillow for caption rendering (`scripts/caption.py`)

---

## Layout

```
assets/            brand library (md/images) — watched, injected into prompts
config/            ui-animation-presets.json · registry.schema.sql (Postgres schema)
data/              harness.db (SQLite) · registry.json (Postgres creds — LOCAL, gitignored) · secrets.key
scripts/           ytclip.py · memepipeline.py · fbpost.py · caption.py · fingerprint.py · registry.py
skills/            bundled skills (youtube-meme-pipeline …)
src/main/          Electron main: db, sessions(pty), runner(autopilot), schedulers, fb, scrapers, ipc
src/renderer/      UI (app.js, index.html, styles.css)
workspaces/        one folder per project (generated — not in git)
```

## Custom content (Meme / Video / Static)

Each studio page has a **Custom content** row:

- **Add file(s)…** — **multi-select** images or videos; each is copied into the studio
  workspace (`workspaces/<studio>/custom/`) and listed. Remove any with *remove*.
- **Source (URL / path)** — or paste a URL / local path instead.
- **Set source** / **Clear all**.

When set, the run prompt gets a `CUSTOM CONTENT (use these exact assets)` block listing every
file (with size, verified on disk) and telling the agent to build the piece around them. The
normal pipeline still runs: duplicate check → record → QC → publish gate.

## Repo Launch (local project → launch video)

Sidebar → **Repo Launch**. Point it at a project folder that already exists on this device
(**Add repo…** or paste a path), pick a skill (default `brag`), set length / voice / tone,
then **Generate launch video**.

- Claude Code runs with `cwd` set to the repo, so the skill reads the real code, README and
  manifests instead of a workspace folder.
- The repo is **read-only**: a hard write-policy block confines every artifact to
  `<repo>/brag-output/`. No source edits, no lockfile changes, no git state changes.
- **Voiceover + music use OpenMontage** — `scripts/free_av.py` run with
  `%OPENMONTAGE_ROOT%\.venv\Scripts\python.exe` (override with `OPENMONTAGE_PYTHON`). The
  skill's own TTS is explicitly disabled; a silent video counts as a failed run.
- **VO language** is selectable. **English** goes through `free_av.py`. **বাংলা** goes through
  `scripts/bangla_vo.py`: `bn-BD-PradeepNeural` (male) or `bn-BD-NabanitaNeural` (female) at
  +8%, with the narration translated into natural Dhaka-register Bangla. Each line is
  synthesised in up to 4 spellings, scored by Whisper twice (an English pass that must
  recognise every English term, and a Bangla pass that compares word-level similarity), and
  the best take wins — lines over their slot budget are retried up to 3×. Lines are timed by a
  `start_sec | max_sec | text` scene script.
- The finished mp4 is copied into `workspaces/repo-launch/renders/` and **plays on the Repo
  Launch screen** (a player at the top of the page). This studio has no publishing step —
  nothing is recorded to the registry, QC'd or posted.

Requires `OPENMONTAGE_ROOT` (default `C:\Users\<you>\OpenMontage`), Node 22+, FFmpeg and the
`brag` skill installed (`claude plugin install brag@brag`, or `npx skills add … -g`). The page
shows an *OpenMontage voiceover ready* badge when the helper and interpreter are found.
**Bangla additionally needs `whisper-cli` + a ggml model** (`ggml-small.bin`, 466 MB) — set
`WHISPER_CLI` / `WHISPER_MODEL`, pass `--whisper-cli` / `--model`, or install to
`C:\Tools\whisper.cpp` (binary in `Release\`, model at the root — the lookup checks both).
Without them Bangla runs stop at verification rather than shipping unverified audio.

On a **mixed line**, whisper sometimes hallucinates (`<spreadsheet.dashboard.exe>`) or drops
the Bangla words. That take is reported as `bangla_inconclusive` instead of being failed —
the English pass still has to be perfect, and the line is flagged when nothing meaningful
could be verified.

## Bot pipeline scripts
```bash
ytclip.py        # search/candidate list, download exact clip with a MEME-SIZED duration (--duration 3-30s), anti-bot retry
memepipeline.py  # burn top/bottom captions (--clip, --duration, --crop center|top|bottom|left|right|auto), ffmpeg 1080²/9:16, JSON out
fbpost.py        # upload video to the Page in env (FB_PAGE_ID/FB_PAGE_TOKEN) via /videos; --delete POST_ID for cleanup
```

## Content registry (PostgreSQL)

Anti-duplication + tracking across **all** studios (video, static, meme). One Postgres
database holds every asset; the harness writes to it on publish and feeds recent
history into scheduled prompts, and the Claude skills query it before generating.

- Config: `data/registry.json` (gitignored — holds the connection string).
- Schema: `config/registry.schema.sql` (auto-applied on first connect).
- Three duplicate layers: **sha256** (exact file), **pHash** (near — trimmed/re-encoded/
  re-captioned), and **source_url/source_title** (same clip/scene/actor within a rolling
  window, default 14 days).

From a Claude skill (or shell):

```bash
python scripts/registry.py check  --file renders/x.mp4 --page-id <page-id>
python scripts/registry.py record --file renders/x.mp4 --studio video --page-id <page-id> --topic "…"
python scripts/registry.py history --page-id <page-id> --days 14
```

`check` returns `{"ok":true,"duplicates":[{…,"verdict":"exact-duplicate|near-duplicate|same-source|similar"}],…}`.

## QC verdict contract

The QC skill **`creative-qc-approver`** (in `~/.claude/skills`) reviews the rendered
asset against the brief, objective, product truth and brand rules. The harness injects
its rubric into every run, and the agent translates its verdict into the registry:

| `creative-qc-approver` verdict | Registry `qc_verdict` |
|---|---|
| `APPROVED` | `pass` |
| `APPROVED_WITH_MINOR_FEEDBACK` (non-blocking) | `pass` |
| `MAJOR_REVISION_REQUIRED` | `fail` |
| `QC_BLOCKED` | `fail` |

```bash
python scripts/registry.py qc --sha256 <hash> --verdict pass|fail --score 0.9 \
  --reasons "USP delivered, logo correct" --fixes ""
```

Columns: `qc_verdict`, `qc_score`, `qc_reasons`, `qc_fixes`. Only a `pass` unlocks
`publish_gate.py`; on `fail` the agent fixes, re-renders and re-runs the duplicate check + QC.

### Tabs

- **Registry** — assets, published, duplicates blocked, QC pass rate, checks run, feedback
  (last 30 days) with page / studio / search filters.
- **Feedback** — a form for manual human feedback (studio + optional asset ref + rating +
  sentiment + comment + reviewer). Stored in `content_feedback`; summarised in the Registry tab.

### Tables

`content_registry` (assets) · `content_feedback` (manual feedback) ·
`registry_checks` (audit log of duplicate checks → powers "duplicates blocked").

## Generation pipeline (every scheduled run)

1. **Research** — competitors + our own last few days of posts & performance → `01-brief/RESEARCH.md`.
2. **Create** — one brand-new, unique piece that applies an observed trend.
3. **Duplicate check** — `registry.py check` against Postgres; if exact / near / same-source, change the angle and regenerate.
4. **Record + QC** — `registry.py record`, then the QC skill writes its verdict with `registry.py qc --verdict pass|fail`.
5. **Publish (gated)** — `scripts/publish_gate.py` re-verifies the duplicate check **and** a `pass` QC verdict, then posts via `fbpost.py` and marks the asset published. It refuses otherwise.

`scripts/publish_gate.py` is the single chokepoint — nothing reaches Facebook without
passing the registry dedup check, and (for **video/static**) a QC `pass`. Memes are
exempt from QC because `creative-qc-approver` has no meme rubric; dedup still applies.
Duplicates mean *previously published* content (a freshly-recorded asset never blocks
itself).

Config in `data/registry.json`: `requireQc` (default `true`) — set `false` to allow
posting before the QC skill exists; `windowDays`; `phashThreshold`. `--allow-unchecked`
and `--dry-run` are per-call overrides.

## Post performance (PostgreSQL)

Every published post is polled from the Facebook Graph API and stored as **snapshots
over time** in `post_performance` (reach, impressions, likes, comments, shares,
reactions, clicks, video views, avg watch time, engagement rate). Multiple rows per
post show growth; the app reads the latest per post.

- Poller: first pass ~25s after boot, then every 6 hours (`src/main/performance.js`).
- Each metric is fetched independently, so one unsupported field can't wipe the rest.
- The generation loop gets a compact **POST PERFORMANCE** digest (totals + best posts),
  so Claude favours what actually worked.
- **Performance** tab: stat cards + per-post table, with a *Poll now* button.

### Per-post Viewers (CSV import)

Facebook's **Insights dashboard shows per-post Viewers/Impressions, but the Graph API does
not serve them for Reels** (only page-level `page_video_views_unique` is available). To get
per-post values, use **Import insights CSV** in the Performance tab:

1. Facebook → Professional dashboard → Content Library → **Export data**.
2. Performance tab → *Import insights CSV* → pick the file.

The importer maps whatever columns exist (Views, Viewers, Impressions, Comments, Average
watch time) and matches rows to posts by **post ID, permalink, or title**. CSV-sourced
values are carried forward across later API polls, so they aren't overwritten.

**Metric note:** `read_insights` + `pages_read_engagement` are granted. For **Reels**,
Facebook exposes `blue_reels_play_count` (→ views), `post_video_view_time` and
`post_video_avg_time_watched` — **reach/impressions are not exposed for Reels**, so those
columns stay empty. Likes and comments come from the post edges; `shares`/`reactions`
are not available on these post types. The poller records the reason per post instead of
failing.

## RAG (optional — toggle in the Registry tab)

Two modes, switchable at runtime from the **Registry** tab:

- **OFF** (default) — exact (sha256) + perceptual (pHash) + source-window dedup only.
- **ON** — adds **semantic duplicate detection** ("same idea, reworded") and
  **topic-aware retrieval** (a `SIMILAR PAST POSTS (RAG)` block in the generation loop,
  showing the closest past posts to this run's theme **and how they performed**).

Config lives under `rag` in `data/registry.json`:

```json
"rag": { "enabled": false, "provider": "openai", "model": "text-embedding-3-small",
         "apiKey": "", "apiKeyEnv": "OPENAI_API_KEY", "dims": 1536, "semanticThreshold": 0.9 }
```

- Providers: `openai`, `gemini`, `cohere`, and **`mock`** (local, no key — for testing).
- Embeddings are stored in the `asset_embeddings` table as a plain **`REAL[]`** — **no
  pgvector and no superuser needed**. Cosine similarity is computed in-process, which is
  milliseconds at registry scale. Embeddings are computed once per asset at record time;
  only the query is embedded per generation.
- `registry.check` gains a `similar[]` array with `verdict: "semantic-duplicate"`.

No prerequisite: the table is created automatically when RAG is first enabled.

## Security notes

- `data/secrets.key` is the AES-GCM key that decrypts stored Facebook tokens. It is **excluded from git by design** — never push it. The encrypted `data/harness.db` is included so the repo is self-describing, but the tokens inside are only readable with your local key.
- `data/registry.json` holds the Postgres connection string (user/password) for the content registry. `data/` is gitignored — never commit it. Override with the `MARKETING_OS_REGISTRY` env var (a JSON string) for other machines.
- Tokens are never printed, logged, or written to files by the app.
- If this repo is ever public, treat the encrypted DB contents as confidential and keep your local `secrets.key` safe (or rotate tokens if the key ever leaks).

## License

Internal tooling — see the repo owners for access terms.
