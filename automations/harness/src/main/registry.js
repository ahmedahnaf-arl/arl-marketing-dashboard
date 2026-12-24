'use strict'

// Marketing OS — content registry (PostgreSQL).
//
// Records every generated/published asset and answers "have we done this
// before?" for the agents. Designed to fail soft: if the database is
// unreachable the app keeps working and every call returns { ok:false }.

const fs = require('node:fs')
const path = require('node:path')
const { ragStatus, embedText, cosine } = require('./embed')

function loadConfig(rootDir) {
  const envRaw = process.env.MARKETING_OS_REGISTRY
  if (envRaw) {
    try { return JSON.parse(envRaw) } catch {}
  }
  const file = path.join(rootDir, 'data', 'registry.json')
  try {
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {}
  return null
}

function createRegistry({ rootDir, log = () => {} }) {
  const cfg = loadConfig(rootDir)
  const windowDays = Number(cfg?.windowDays) || 14
  const phashThreshold = Number(cfg?.phashThreshold) || 10

  let pool = null
  let ready = false
  let lastError = null
  let lastRagError = null
  let warned = false

  function enabled() {
    return Boolean(cfg && cfg.host && cfg.database && cfg.user)
  }

  function connect() {
    if (!enabled() || pool) return
    let pg
    try { pg = require('pg') } catch (e) { lastError = 'pg module missing'; return }
    pool = new pg.Pool({
      host: cfg.host,
      port: Number(cfg.port) || 5432,
      database: cfg.database,
      user: cfg.user,
      password: cfg.password,
      ssl: cfg.ssl ? { rejectUnauthorized: false } : false,
      max: 4,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 8000,
    })
    pool.on('error', (e) => {
      lastError = String(e.message || e)
      ready = false
      if (!warned) { warned = true; log('[registry] pool error: ' + lastError) }
    })
  }

  async function ensureSchema() {
    if (!enabled()) return { ok: false, error: 'registry not configured' }
    connect()
    if (!pool) return { ok: false, error: lastError || 'no pool' }
    const sqlPath = path.join(rootDir, 'config', 'registry.schema.sql')
    const ddl = fs.existsSync(sqlPath) ? fs.readFileSync(sqlPath, 'utf8') : MINIMAL_SCHEMA
    let client = null
    try {
      client = await pool.connect()
      // Serialize DDL across instances — concurrent ALTERs deadlock otherwise.
      await client.query('BEGIN')
      await client.query('SELECT pg_advisory_xact_lock(918273645)')
      await client.query(ddl)
      await ensureRagSchema(client)
      await client.query('COMMIT')
      ready = true
      lastError = null
      return { ok: true }
    } catch (e) {
      if (client) { try { await client.query('ROLLBACK') } catch {} }
      lastError = String(e.message || e)
      if (!warned) { warned = true; log('[registry] schema init failed: ' + lastError) }
      return { ok: false, error: lastError }
    } finally {
      if (client) { try { client.release() } catch {} }
    }
  }

  // Embeddings are stored as a plain REAL[] — no pgvector / superuser needed.
  // Similarity is computed in-process (fine at registry scale).
  async function ensureRagSchema(client) {
    const rag = ragStatus(rootDir)
    if (!rag.configured) return
    try {
      await client.query(`CREATE TABLE IF NOT EXISTS asset_embeddings (
        registry_id BIGINT PRIMARY KEY,
        model TEXT,
        dim INTEGER,
        embedding REAL[],
        created_at TIMESTAMPTZ NOT NULL DEFAULT now())`)
      lastRagError = null
    } catch (e) {
      lastRagError = String(e.message || e)
      lastError = 'rag schema: ' + lastRagError
    }
  }

  // Compute + store the embedding for one asset (best effort).
  async function embedAndStore(registryId, entry) {
    const rag = ragStatus(rootDir)
    if (!rag.enabled) return
    const text = [entry.topic, entry.title, entry.caption, entry.cta].filter(Boolean).join(' \n ')
    if (!text.trim()) return
    const e = await embedText(rootDir, text)
    if (!e.ok) return
    try {
      await q(`INSERT INTO asset_embeddings (registry_id, model, dim, embedding)
               VALUES ($1,$2,$3,$4)
               ON CONFLICT (registry_id) DO UPDATE SET model=excluded.model, dim=excluded.dim,
                 embedding=excluded.embedding, created_at=now()`,
        [registryId, e.model, e.dims, e.vector])
    } catch {}
  }

  // Run DDL under a session advisory lock so concurrent instances can't deadlock.
  async function runDdl(sql) {
    if (!enabled()) return { ok: false, error: 'registry not configured' }
    connect()
    if (!pool) return { ok: false, error: lastError || 'no pool' }
    let client = null
    try {
      client = await pool.connect()
      await client.query('BEGIN')
      await client.query('SELECT pg_advisory_xact_lock(918273645)')
      await client.query(sql)
      await client.query('COMMIT')
      return { ok: true }
    } catch (e) {
      if (client) { try { await client.query('ROLLBACK') } catch {} }
      return { ok: false, error: String(e.message || e) }
    } finally {
      if (client) { try { client.release() } catch {} }
    }
  }

  async function q(text, params) {
    if (!enabled()) return { ok: false, error: 'registry not configured' }
    connect()
    if (!pool) return { ok: false, error: lastError || 'no pool' }
    if (!ready) {
      const s = await ensureSchema()
      if (!s.ok) return { ok: false, error: s.error }
    }
    try {
      const r = await pool.query(text, params)
      return { ok: true, rows: r.rows, rowCount: r.rowCount }
    } catch (e) {
      lastError = String(e.message || e)
      return { ok: false, error: lastError }
    }
  }

  // Pre-generation: what has this page already done that resembles the candidate?
  async function check({
    pageId = null,
    studio = null,
    sha256 = null,
    phash = null,
    sourceUrl = null,
    sourceTitle = null,
    text = null,
    days = windowDays,
    threshold = phashThreshold,
  } = {}) {
    const sql = `
      SELECT id, page_id, page_name, brand, studio, content_type, style,
             topic, title, caption, cta,
             source_url, source_title, source_actor,
             file_path, sha256, phash::text AS phash,
             (sha256 IS NOT NULL AND sha256 = $2) AS exact_match,
             (source_url IS NOT NULL AND source_url = $4) AS same_source,
             CASE WHEN phash IS NULL OR $3::text IS NULL THEN NULL
                  ELSE bit_count(phash # $3::bit(64)) END AS phash_distance,
             generated_at, posted_at, permalink, status, qc_verdict
      FROM content_registry
      WHERE generated_at > now() - ($5::int * interval '1 day')
        AND ($1::text IS NULL OR page_id = $1)
        AND (
              ($2::text IS NOT NULL AND sha256 = $2)
           OR ($3::text IS NOT NULL AND phash IS NOT NULL AND bit_count(phash # $3::bit(64)) <= $6::int)
           OR ($4::text IS NOT NULL AND source_url = $4)
           OR ($7::text IS NOT NULL AND source_title IS NOT NULL AND source_title ILIKE '%' || $7 || '%')
        )
      ORDER BY exact_match DESC NULLS LAST, same_source DESC NULLS LAST,
               phash_distance ASC NULLS LAST, generated_at DESC
      LIMIT 50`
    const r = await q(sql, [pageId, sha256, phash, sourceUrl, days, threshold, sourceTitle])
    if (!r.ok) return r
    const rows = r.rows.map((row) => ({
      ...row,
      verdict: row.exact_match ? 'exact-duplicate'
        : (row.phash_distance != null && row.phash_distance <= threshold) ? 'near-duplicate'
          : row.same_source ? 'same-source'
            : 'similar',
    }))
    const top = rows[0] || null
    logCheck({
      pageId, studio, sha256, phash,
      verdict: top ? top.verdict : 'unique',
      matchedId: top ? top.id : null,
      days,
    })
    // RAG: semantic near-duplicates ("same idea, reworded") — computed in-process.
    let similar = []
    const rag = ragStatus(rootDir)
    if (rag.enabled && text) {
      const e = await embedText(rootDir, text)
      if (e.ok) {
        const cand = await q(`
          SELECT r.id, r.page_id, r.studio, r.topic, r.title, r.caption,
                 r.post_id, r.permalink, r.generated_at, ae.embedding
          FROM asset_embeddings ae
          JOIN content_registry r ON r.id = ae.registry_id
          WHERE r.generated_at > now() - ($2::int * interval '1 day')
            AND ($1::text IS NULL OR r.page_id = $1)`, [pageId, days])
        if (cand.ok) {
          similar = cand.rows
            .map((row) => ({ row, sim: cosine(e.vector, row.embedding) }))
            .filter((x) => x.sim >= rag.semanticThreshold)
            .sort((a, b) => b.sim - a.sim)
            .slice(0, 10)
            .map((x) => ({
              id: x.row.id, page_id: x.row.page_id, studio: x.row.studio,
              topic: x.row.topic, title: x.row.title, caption: x.row.caption,
              post_id: x.row.post_id, permalink: x.row.permalink,
              generated_at: x.row.generated_at,
              similarity: Number(x.sim.toFixed(4)),
              verdict: 'semantic-duplicate',
            }))
        }
      }
    }
    return {
      ok: true, duplicates: rows, similar,
      rag: { enabled: rag.enabled, model: rag.model, threshold: rag.semanticThreshold },
      windowDays: days, phashThreshold: threshold,
    }
  }

  // Best-effort audit log of every duplicate check (feeds the "duplicates blocked" stat).
  async function logCheck({ pageId, studio, sha256, phash, verdict, matchedId, days }) {
    try {
      await q(
        `INSERT INTO registry_checks (page_id, studio, sha256, phash, verdict, matched_id, window_days)
         VALUES ($1,$2,$3,$4::bit(64),$5,$6,$7)`,
        [pageId, studio, sha256, phash, verdict, matchedId, days])
    } catch {}
  }

  // Dashboard numbers for the Registry tab.
  async function stats({ days = 30 } = {}) {
    const totals = await q(`
      SELECT
        (SELECT count(*)::int FROM content_registry) AS total_assets,
        (SELECT count(*)::int FROM content_registry WHERE generated_at > now() - ($1::int * interval '1 day')) AS recent_assets,
        (SELECT count(*)::int FROM content_registry WHERE generated_at > now() - ($1::int * interval '1 day') AND status = 'published') AS published,
        (SELECT count(*)::int FROM content_registry WHERE generated_at > now() - ($1::int * interval '1 day') AND status = 'generated') AS generated,
        (SELECT count(*)::int FROM content_registry WHERE generated_at > now() - ($1::int * interval '1 day') AND qc_verdict = 'pass') AS qc_pass,
        (SELECT count(*)::int FROM content_registry WHERE generated_at > now() - ($1::int * interval '1 day') AND qc_verdict = 'fail') AS qc_fail,
        (SELECT count(*)::int FROM content_registry WHERE generated_at > now() - ($1::int * interval '1 day') AND qc_verdict IS NULL) AS qc_pending,
        (SELECT count(*)::int FROM registry_checks WHERE created_at > now() - ($1::int * interval '1 day')) AS checks_run,
        (SELECT count(*)::int FROM registry_checks WHERE created_at > now() - ($1::int * interval '1 day') AND verdict IN ('exact-duplicate','near-duplicate','same-source')) AS duplicates_blocked,
        (SELECT count(*)::int FROM content_feedback WHERE created_at > now() - ($1::int * interval '1 day')) AS feedback_count,
        (SELECT round(avg(rating)::numeric, 2) FROM content_feedback WHERE created_at > now() - ($1::int * interval '1 day')) AS feedback_avg
    `, [days])
    if (!totals.ok) return totals
    const byStudio = await q(`
      SELECT studio, count(*)::int AS n
      FROM content_registry
      WHERE generated_at > now() - ($1::int * interval '1 day')
      GROUP BY studio ORDER BY n DESC`, [days])
    return { ok: true, days, totals: totals.rows[0], byStudio: byStudio.ok ? byStudio.rows : [] }
  }

  async function listAssets({ pageId = null, studio = null, search = null, limit = 200, offset = 0 } = {}) {
    const sql = `
      SELECT id, page_id, page_name, studio, content_type, topic, title, caption,
             source_url, source_title, file_path, sha256, status, qc_verdict, qc_score,
             generated_at, posted_at, permalink
      FROM content_registry
      WHERE ($1::text IS NULL OR page_id = $1)
        AND ($2::text IS NULL OR studio = $2)
        AND ($3::text IS NULL OR topic ILIKE '%'||$3||'%' OR title ILIKE '%'||$3||'%' OR caption ILIKE '%'||$3||'%')
      ORDER BY generated_at DESC
      LIMIT $4 OFFSET $5`
    return q(sql, [pageId, studio, search, limit, offset])
  }

  // Published posts that can be polled for performance metrics.
  async function listPublished({ pageId = null, days = 30, limit = 300 } = {}) {
    const sql = `
      SELECT id, page_id, studio, topic, title, content_type, post_id, permalink, posted_at
      FROM content_registry
      WHERE post_id IS NOT NULL
        AND posted_at > now() - ($2::int * interval '1 day')
        AND ($1::text IS NULL OR page_id = $1)
      ORDER BY posted_at DESC
      LIMIT $3`
    return q(sql, [pageId, days, limit])
  }

  // Manual feedback from a human about any asset (static / video / meme).
  async function addFeedback(entry = {}) {
    const sql = `
      INSERT INTO content_feedback
        (registry_id, page_id, page_name, studio, asset_ref, rating, sentiment, comment, reviewer, tags)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      RETURNING id`
    return q(sql, [
      entry.registryId ?? null, entry.pageId ?? null, entry.pageName ?? null,
      entry.studio ?? null, entry.assetRef ?? null, entry.rating ?? null,
      entry.sentiment ?? null, entry.comment ?? null, entry.reviewer ?? null,
      entry.tags ?? null,
    ])
  }

  async function listFeedback({ pageId = null, studio = null, limit = 200 } = {}) {
    const sql = `
      SELECT f.*, r.topic AS asset_topic, r.title AS asset_title, r.permalink AS asset_permalink
      FROM content_feedback f
      LEFT JOIN content_registry r ON r.id = f.registry_id
      WHERE ($1::text IS NULL OR f.page_id = $1)
        AND ($2::text IS NULL OR f.studio = $2)
      ORDER BY f.created_at DESC
      LIMIT $3`
    return q(sql, [pageId, studio, limit])
  }

  // Recent history for a page (what the agent reads before generating).
  async function history({ pageId = null, days = windowDays, limit = 100 } = {}) {
    const sql = `
      SELECT id, page_id, page_name, brand, studio, content_type, style,
             topic, title, caption, cta, source_url, source_title, source_actor,
             status, qc_verdict, generated_at, posted_at, permalink
      FROM content_registry
      WHERE generated_at > now() - ($2::int * interval '1 day')
        AND ($1::text IS NULL OR page_id = $1)
      ORDER BY generated_at DESC
      LIMIT $3`
    return q(sql, [pageId, days, limit])
  }

  async function record(entry = {}) {
    const sql = `
      INSERT INTO content_registry
        (page_id, page_name, brand, studio, content_type, style,
         topic, title, prompt, caption, cta,
         source_url, source_title, source_scene, source_actor,
         file_path, format, size_bytes, duration_sec, width, height,
         sha256, phash, phash_frames,
         status, qc_verdict, qc_score, qc_reasons, qc_fixes,
         posted_at, post_id, permalink, run_id, meta)
      VALUES
        ($1,$2,$3,$4,$5,$6,
         $7,$8,$9,$10,$11,
         $12,$13,$14,$15,
         $16,$17,$18,$19,$20,$21,
         $22,$23::bit(64),$24::jsonb,$25,
         $26,$27,$28,$29,$30,
         $31,$32,$33,$34::jsonb)
      RETURNING id`
    const p = [
      entry.pageId ?? null, entry.pageName ?? null, entry.brand ?? null,
      entry.studio ?? 'video', entry.contentType ?? null, entry.style ?? null,
      entry.topic ?? null, entry.title ?? null, entry.prompt ?? null,
      entry.caption ?? null, entry.cta ?? null,
      entry.sourceUrl ?? null, entry.sourceTitle ?? null,
      entry.sourceScene ?? null, entry.sourceActor ?? null,
      entry.filePath ?? null, entry.format ?? null,
      entry.sizeBytes ?? null, entry.durationSec ?? null,
      entry.width ?? null, entry.height ?? null,
      entry.sha256 ?? null, entry.phash ?? null,
      entry.phashFrames ? JSON.stringify(entry.phashFrames) : null,
      entry.status ?? 'generated', entry.qcVerdict ?? null,
      entry.qcScore ?? null, entry.qcReasons ?? null, entry.qcFixes ?? null,
      entry.postedAt ?? null, entry.postId ?? null, entry.permalink ?? null,
      entry.runId ?? null, entry.meta ? JSON.stringify(entry.meta) : null,
    ]
    const r = await q(sql, p)
    if (!r.ok) return r
    const id = r.rows[0].id
    await embedAndStore(id, entry)
    return { ok: true, id }
  }

  async function setQc({ id = null, sha256 = null, verdict, score = null, reasons = null, fixes = null } = {}) {
    const sql = `
      UPDATE content_registry
         SET qc_verdict = $3, qc_score = $4, qc_reasons = $5, qc_fixes = $6
       WHERE ($1::bigint IS NOT NULL AND id = $1)
          OR ($2::text IS NOT NULL AND sha256 = $2)
       RETURNING id`
    return q(sql, [id, sha256, verdict ?? null, score, reasons, fixes])
  }

  async function markPublished({ id = null, sha256 = null, postId = null, permalink = null, postedAt = null } = {}) {
    const sql = `
      UPDATE content_registry
         SET status = 'published', post_id = $3, permalink = $4,
             posted_at = COALESCE($5::timestamptz, now())
       WHERE ($1::bigint IS NOT NULL AND id = $1)
          OR ($2::text IS NOT NULL AND sha256 = $2)
       RETURNING id`
    return q(sql, [id, sha256, postId, permalink, postedAt])
  }

  async function close() {
    if (pool) { try { await pool.end() } catch {} ; pool = null; ready = false }
  }

  return {
    enabled, ensureSchema, check, history, record, setQc, markPublished, close, q, runDdl,
    stats, listAssets, listPublished, addFeedback, listFeedback,
    ragStatus: () => ({ ...ragStatus(rootDir), error: lastRagError }),
    config: () => ({ enabled: enabled(), windowDays, phashThreshold, host: cfg?.host, database: cfg?.database }),
    status: () => ({ enabled: enabled(), ready, lastError }),
  }
}

const MINIMAL_SCHEMA = `
CREATE TABLE IF NOT EXISTS content_registry (
  id BIGSERIAL PRIMARY KEY, page_id TEXT, page_name TEXT, brand TEXT,
  studio TEXT NOT NULL, content_type TEXT, style TEXT, topic TEXT, title TEXT,
  prompt TEXT, caption TEXT, cta TEXT, source_url TEXT, source_title TEXT,
  source_scene TEXT, source_actor TEXT, file_path TEXT, format TEXT,
  size_bytes BIGINT, duration_sec REAL, width INTEGER, height INTEGER,
  sha256 TEXT, phash BIT(64), phash_frames JSONB,
  status TEXT NOT NULL DEFAULT 'generated', qc_verdict TEXT, qc_score REAL,
  qc_reasons TEXT, qc_fixes TEXT, generated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  posted_at TIMESTAMPTZ, post_id TEXT, permalink TEXT, run_id TEXT, meta JSONB);
CREATE INDEX IF NOT EXISTS idx_cr_page_posted ON content_registry (page_id, posted_at DESC);
CREATE INDEX IF NOT EXISTS idx_cr_generated ON content_registry (generated_at DESC);
CREATE INDEX IF NOT EXISTS idx_cr_sha256 ON content_registry (sha256);
CREATE TABLE IF NOT EXISTS content_feedback (
  id BIGSERIAL PRIMARY KEY, registry_id BIGINT, page_id TEXT, page_name TEXT,
  studio TEXT, asset_ref TEXT, rating INTEGER, sentiment TEXT, comment TEXT,
  reviewer TEXT, tags TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS idx_cf_page ON content_feedback (page_id, created_at DESC);
CREATE TABLE IF NOT EXISTS registry_checks (
  id BIGSERIAL PRIMARY KEY, page_id TEXT, studio TEXT, sha256 TEXT, phash BIT(64),
  verdict TEXT, matched_id BIGINT, window_days INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS idx_rc_created ON registry_checks (created_at DESC);
`

module.exports = { createRegistry }
