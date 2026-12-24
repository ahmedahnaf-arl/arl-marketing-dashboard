-- Marketing OS — content registry (PostgreSQL)
-- Anti-duplication + tracking for every generated/published asset
-- across all studios (video, static, meme).
--
-- Apply with:  psql "$DSN" -f config/registry.schema.sql
-- or automatically on first connect (harness + scripts/registry.py).

CREATE TABLE IF NOT EXISTS content_registry (
  id            BIGSERIAL PRIMARY KEY,

  -- identity ------------------------------------------------------------
  page_id       TEXT,                 -- Facebook Page id (fb_page_id)
  page_name     TEXT,
  brand         TEXT,
  studio        TEXT NOT NULL,        -- video | static | meme
  content_type  TEXT,                 -- usp | feature | pain | ...
  style         TEXT,

  -- content -------------------------------------------------------------
  topic         TEXT,
  title         TEXT,
  prompt        TEXT,
  caption       TEXT,
  cta           TEXT,

  -- source (clip / scene / actor reuse tracking) -----------------------
  source_url    TEXT,
  source_title  TEXT,
  source_scene  TEXT,
  source_actor  TEXT,

  -- file ----------------------------------------------------------------
  file_path     TEXT,
  format        TEXT,
  size_bytes    BIGINT,
  duration_sec  REAL,
  width         INTEGER,
  height        INTEGER,

  -- fingerprints --------------------------------------------------------
  sha256        TEXT,                 -- exact duplicate
  phash         BIT(64),              -- perceptual hash, primary frame (near duplicate)
  phash_frames  JSONB,                -- ["0101..","1010.."] keyframe hashes

  -- lifecycle -----------------------------------------------------------
  status        TEXT NOT NULL DEFAULT 'generated',  -- generated | published | failed | rejected
  qc_verdict    TEXT,                 -- pass | fail | pending
  qc_score      REAL,
  qc_reasons    TEXT,
  qc_fixes      TEXT,
  generated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  posted_at     TIMESTAMPTZ,
  post_id       TEXT,
  permalink     TEXT,
  run_id        TEXT,
  meta          JSONB
);

CREATE INDEX IF NOT EXISTS idx_cr_page_posted  ON content_registry (page_id, posted_at DESC);
CREATE INDEX IF NOT EXISTS idx_cr_generated    ON content_registry (generated_at DESC);
CREATE INDEX IF NOT EXISTS idx_cr_sha256       ON content_registry (sha256);
CREATE INDEX IF NOT EXISTS idx_cr_phash        ON content_registry (phash);
CREATE INDEX IF NOT EXISTS idx_cr_source_url   ON content_registry (source_url);
CREATE INDEX IF NOT EXISTS idx_cr_studio       ON content_registry (studio);

-- Manual human feedback about any asset (static / video / meme) ------------
CREATE TABLE IF NOT EXISTS content_feedback (
  id            BIGSERIAL PRIMARY KEY,
  registry_id   BIGINT,                 -- optional link to content_registry.id
  page_id       TEXT,
  page_name     TEXT,
  studio        TEXT,                   -- video | static | meme
  asset_ref     TEXT,                   -- permalink / post id / file path
  rating        INTEGER,                -- 1..5 (nullable)
  sentiment     TEXT,                   -- positive | neutral | negative
  comment       TEXT,
  reviewer      TEXT,
  tags          TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cf_page    ON content_feedback (page_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cf_studio  ON content_feedback (studio, created_at DESC);

-- Audit log of duplicate checks (feeds "duplicates blocked") ----------------
CREATE TABLE IF NOT EXISTS registry_checks (
  id            BIGSERIAL PRIMARY KEY,
  page_id       TEXT,
  studio        TEXT,
  sha256        TEXT,
  phash         BIT(64),
  verdict       TEXT,                   -- unique | exact-duplicate | near-duplicate | same-source | similar
  matched_id    BIGINT,
  window_days   INTEGER,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_rc_created ON registry_checks (created_at DESC);

-- Post performance snapshots (reach / likes / comments / views over time) ----
-- Multiple rows per post: one per poll, so growth is visible over time.
CREATE TABLE IF NOT EXISTS post_performance (
  id                  BIGSERIAL PRIMARY KEY,
  registry_id         BIGINT,
  post_id             TEXT,
  page_id             TEXT,
  studio              TEXT,
  captured_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  reach               BIGINT,
  impressions         BIGINT,
  likes               BIGINT,
  comments            BIGINT,
  shares              BIGINT,
  reactions           BIGINT,
  clicks              BIGINT,
  video_views         BIGINT,
  video_views_unique  BIGINT,
  avg_watch_time      REAL,
  engagement_rate     REAL,
  raw                 JSONB,
  error               TEXT
);
CREATE INDEX IF NOT EXISTS idx_pp_post ON post_performance (post_id, captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_pp_page ON post_performance (page_id, captured_at DESC);
ALTER TABLE post_performance ADD COLUMN IF NOT EXISTS source TEXT DEFAULT 'api';

-- Page-level daily metrics (engagement / views / follows) --------------------
CREATE TABLE IF NOT EXISTS page_performance (
  id                BIGSERIAL PRIMARY KEY,
  page_id           TEXT NOT NULL,
  day               DATE NOT NULL,
  post_engagements  BIGINT,
  video_views       BIGINT,
  video_views_unique BIGINT,
  video_view_time_ms BIGINT,
  media_views       BIGINT,
  page_views        BIGINT,
  follows           BIGINT,
  raw               JSONB,
  captured_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (page_id, day)
);
ALTER TABLE page_performance ADD COLUMN IF NOT EXISTS viewers BIGINT;
CREATE INDEX IF NOT EXISTS idx_pgperf_page ON page_performance (page_id, day DESC);
