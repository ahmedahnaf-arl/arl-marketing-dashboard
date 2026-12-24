# Learn English with BOSS — Auto-Reels Custom Harness

Architecture for a zero-cost content machine that generates and publishes English-learning Reels to the "Learn English with BOSS" Facebook page, using the custom-harness pattern:

> **LLM (intelligence) + Traditional tools + Guardrails = massive verified output**

---

## 1. Concept

| Element | Decision |
|---|---|
| Brand | Learn English with BOSS — persona "BOSS" = a boss who teaches you English in 30 seconds |
| Format | Vertical reels, 30–60s, 720x1280 (start 1080x1920 when hardware allows) |
| Cadence | 3–5 reels/day, queued and auto-published |
| Cost | ~$0 (free LLM tiers, free TTS, FFmpeg, local workers) |
| Human | Optional approval gate before publish (recommended for first 30 days) |

## 2. System Overview

```
                    ┌────────────────────────── ORCHESTRATOR (scheduler) ──────────────────────────┐
                    │                                                                              │
   Idea Pool  ──►  P1 SCRIPT WRITER ──► P2 VALIDATOR (guardrail) ──► P3 TTS ──► P4 RENDER ──► P5 REVIEW/PUBLISH
 (topic queue)      (LLM gen)           (LLM cross-check + rules)    (EdgeTTS) (FFmpeg)     (human gate / auto)
                    │      ▲                    │  ▲                                        │
                    │      └──── fix & retry ◄──┘  └──────── fail → dead-letter queue       │
                    │                                                                       ▼
                    │                                              Facebook Graph API (auto-post reel)
                    │                                                                       │
                    └────────── P6 ANALYTICS ◄──────────── insights (views, reach, follows)─┘
```

One job = one reel. Each stage is a separate process; a message queue (SQLite-backed, or Redis) carries the job between stages. Any stage can crash without killing the pipeline.

---

## 3. Components

### A. Idea Engine (P0)
- Topic pool built from: English-learning niches (idioms, phrasal verbs, common mistakes, pronunciation, slang, business English, daily phrases).
- Rotation rules: no topic repeats within 14 days; seasonal/trending boost.
- Produces: `{topic, hook, target_length, format}`.

### B. Script Writer (P1) — the LLM layer
- Prompt template producing strict JSON: hook (0–3s), 3–5 teaching points, example sentence, CTA, hashtags.
- Constraints baked in: ≤ 60 words spoken, A2/B1 level, 1 concept per reel, no rambling.
- Model: see §6 (free tier rotation).

### C. Validator — Guardrail Layer (P2) ★ the core of the harness
Never trust the LLM output blindly. Checks run in order; each failure triggers a targeted fix-and-retry (max 3), then dead-letter:

| Check | Tool | Gate |
|---|---|---|
| Grammar/spelling | LanguageTool (free API/local) + 2nd LLM cross-check | hard |
| Fact correctness (e.g., idiom meaning) | 2nd LLM with different model | hard |
| Brand rules (no profanity, no politics, BOSS persona consistent) | keyword lists + LLM policy check | hard |
| Format valid JSON, fields present, length limits | code validation | hard |
| Word count ≤ 60, reading level A2–B1 | scripted metrics | hard |
| Hook strength score | LLM 0–10 rubric | soft (≥ 6 else rewrite hook) |
| Originality (vs last 30 scripts) | embedding similarity (free: sentence-transformers or hash n-gram) | soft (≥ 0.85 similarity → regenerate) |

Output: `script_v2.json` + `validation_report.json` (stored for every reel, for debugging).

### D. TTS Engine (P3)
- Edge-TTS (Microsoft neural voices, free, unlimited) — voice: `en-US-ChristopherNeural` or `en-US-AriaNeural`; "BOSS" persona = deeper male voice.
- Outputs: `voice.mp3` + **word-level timestamps** (Edge-TTS returns word boundary data) → feeds captions.

### E. Visual & Render Engine (P4)
- Template system: 3 rotating visual templates (bold caption cards, word-highlight screens, question/reveal screens) rendered as HTML/CSS frames → screenshots via headless browser, or drawn directly with FFmpeg/Pillow.
- Optional free image gen: Pollinations.ai (no key) for background art.
- FFmpeg assembles: background + audio + burned-in captions + progress bar → final MP4 (H.264, 720x1280, 30fps).
- Caption sync uses P3 word timestamps — no transcription needed.

### F. Publisher (P5)
- Facebook Graph API (Page access token — free): `POST /{page-id}/video_reels` uploads + publishes the reel.
- Retry with backoff; logs post ID + URL.

### G. Analytics & Feedback Loop (P6)
- Pull post insights (views, reach, shares, follows) every 6h.
- Engagement scoring feeds back into Idea Engine (topics that perform get more variants; losers get retired).

### H. Human Review Gate (optional, default ON first 30 days)
- Before publish: draft is shown (script + rendered video) in a simple review list (Telegram bot or a local HTML page). Approve → publish; Reject → dead-letter. After 30 days of clean stats, switch to auto-publish with 10% random manual sampling.

---

## 4. Multi-Process Design

```
scheduler (cron)
├─ worker-script  ×2   (LLM writer; parallel so one slow call doesn't block)
├─ worker-validate ×1  (guardrail; serializes on shared SQLite)
├─ worker-tts     ×2   (Edge-TTS is fast; 2 for overlap)
├─ worker-render  ×2   (FFmpeg jobs)
├─ worker-publish ×1   (API rate limits)
└─ worker-analytics ×1 (hourly)
```

- Queue: SQLite table `jobs(status, stage, payload, attempts, locked_by, locked_at)` — zero infra cost. Swap to Redis + Celery if scaling to 50+/day.
- Supervisor (macOS launchd or `supervisord`) restarts any dead worker.

## 5. Free Tech Stack ("top free")

| Layer | Choice | Why |
|---|---|---|
| LLM | Gemini 2.x Flash free tier (15 RPM) → Groq free tier (Llama 3.3) → OpenRouter free models → local Ollama (Qwen 2.5) | Rotate on rate-limit; validator uses a *different* model than writer |
| TTS | Edge-TTS | Free, unlimited, natural, word timestamps |
| Captions | Edge-TTS word boundaries (no whisper needed) | Free + exact sync |
| Video | FFmpeg (installed) | Assembly, burn-in, encode |
| Grammar | LanguageTool | Free, catches LLM slips |
| Similarity | sentence-transformers (local) or n-gram simhash | Dup detection |
| Images | Pollinations.ai / CSS-drawn cards | Free backgrounds |
| Music/SFX | Pixabay audio / generated jingles (optional; most reels need only voice) | Free licenses |
| Queue/DB | SQLite + Python stdlib (asyncio + aiosqlite) | Zero infra |
| Publishing | Facebook Graph API page token | Free |
| Language | Python 3 | Fastest path, libs for everything above |

## 6. Data Model (SQLite)

```
ideas(id, topic, format, status, score, last_used)
scripts(id, idea_id, json, validation_report, status, attempts)
reels(id, script_id, tts_file, video_file, captions_json, status)
posts(id, reel_id, fb_post_id, url, published_at)
insights(post_id, fetched_at, views, reach, shares, follows)
dead_letters(id, stage, payload, reason, time)
```

## 7. Pipeline (one reel, end to end)

1. Scheduler picks next idea → creates job.
2. Writer LLM generates script JSON (with persona prompt "You are BOSS...").
3. Validator runs the guardrail table; fails → sends fix instructions back to writer (max 3) → else dead-letter.
4. TTS renders voice + word timestamps.
5. Renderer builds 3 template screens, FFmpeg assembles reel + burned captions.
6. Quality spot-check: ffprobe (duration, resolution, audio present) — final guardrail.
7. Review gate (human or auto) → Graph API publish.
8. Analytics pulls insights later; scores update the idea pool.

## 8. Deployment

- Phase 1 (now): run on this Mac — `launchd` keeps 8 workers alive; cron triggers batches.
- Phase 2 (if volume grows): any $5 VPS or free-tier Oracle ARM VM; same code, same SQLite.
- Config: one `.env` (Gemini key, Groq key, FB page token, page ID).

## 9. KPIs (90 days)

| Metric | Target |
|---|---|
| Reels published | 3/day → ~270 |
| Avg views/reel | 5K+ |
| Page followers | 0 → 10K+ |
| Dead-letter rate | < 2% |
| Human edits per reel | trending to 0 |

## 10. Risks & Mitigations

| Risk | Mitigation |
|---|---|
| Free LLM rate limits | Model rotation (Gemini→Groq→OpenRouter→Ollama), queue backoff |
| Facebook API approval / reel API restrictions | Fallback: manual upload queue via mobile app; keep Page access token long-lived |
| Wrong English published | Guardrail gate is mandatory; validator uses a different model than writer |
| Content sameness | Embedding similarity check + template rotation + topic rotation |
| Voice/format monotony | 3 template families, 2 voice styles, randomize hook patterns |

---

### Build order (when you're ready to code)
1. Script writer + validator (core harness) → run 100 generations, measure pass rate
2. TTS + captions
3. Render engine (1 template)
4. Publish + analytics
5. Templates 2–3, human gate, launchd
