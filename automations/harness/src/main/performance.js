'use strict'

// Marketing OS — post performance store + poller.
//
// Pulls reach / likes / comments / shares / views for every published post
// from the Facebook Graph API and stores time-series snapshots in Postgres
// (table post_performance). Fails soft: a metric that is unavailable (missing
// permission, renamed by Facebook, wrong post type) is simply left null and the
// raw Graph response is kept for later inspection.

const GRAPH = 'https://graph.facebook.com'
const { ragStatus, embedText, cosine } = require('./embed')

// Resolve a date window: explicit from/to (YYYY-MM-DD) win, else last `days`.
function dateRange({ days = 30, from = null, to = null } = {}) {
  const toD = to || new Date().toISOString().slice(0, 10)
  const fromD = from || new Date(Date.now() - Number(days) * 86400000).toISOString().slice(0, 10)
  return { from: fromD, to: toD }
}

// Metrics are requested in batched calls (one per edge) to keep the poller fast.
const POST_METRICS = [
  'post_impressions',
  'post_impressions_unique', // reach
  'post_clicks',
  'post_reactions_by_type_total',
]
const VIDEO_METRICS_REEL = [
  'blue_reels_play_count',        // Reels: plays (= views)
  'post_video_view_time',         // Reels: total view time (ms)
  'post_video_avg_time_watched',  // Reels: avg watch time (ms)
]
const VIDEO_METRICS_STD = [
  'total_video_views',            // regular Page videos
  'total_video_views_unique',
  'total_video_avg_time_watched',
]
const POLL_CONCURRENCY = 5

// Minimal RFC-4180 CSV parser (handles quotes, commas, CRLF, BOM).
function parseCsv(text) {
  const s = String(text || '').replace(/^\uFEFF/, '')
  const rows = []
  let row = [], field = '', inQ = false
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (inQ) {
      if (c === '"') { if (s[i + 1] === '"') { field += '"'; i++ } else inQ = false }
      else field += c
    } else if (c === '"') inQ = true
    else if (c === ',') { row.push(field); field = '' }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = '' }
    else if (c !== '\r') field += c
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row) }
  return rows
}
const normHeader = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '')
const normText = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

// Page-level metrics (period=day). Reach/impressions are NOT available for Pages any
// more; page_media_view is the closest proxy.
const PAGE_METRICS = [
  'page_post_engagements',
  'page_video_views',
  'page_video_views_unique',   // unique video viewers (page level)
  'page_video_view_time',
  'page_media_view',
  'page_views_total',
  'page_daily_follows_unique',
]

function createPerformance({ db, fb, registry, rootDir, log = () => {} }) {
  const tokenCache = new Map()

  function accountForPage(pageId) {
    try {
      const row = db.prepare(`SELECT id FROM facebook_accounts WHERE page_id = ? ORDER BY id DESC LIMIT 1`).get(String(pageId))
      return row ? row.id : null
    } catch { return null }
  }

  function credForPage(pageId) {
    if (tokenCache.has(pageId)) return tokenCache.get(pageId)
    let cred = null
    const accId = accountForPage(pageId)
    if (accId) {
      try { cred = fb.tokenFor(accId) } catch { cred = null }
    }
    tokenCache.set(pageId, cred)
    return cred
  }

  async function gget(path, token) {
    const url = `${GRAPH}/${path}${path.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(token)}`
    const res = await fetch(url)
    const j = await res.json().catch(() => ({}))
    if (!res.ok || j.error) throw new Error(String((j.error && j.error.message) || ('HTTP ' + res.status)))
    return j
  }

  async function metricValue(id, edge, metric, token) {
    try {
      const j = await gget(`${id}/${edge}?metric=${encodeURIComponent(metric)}`, token)
      const d = (j.data || [])[0]
      const v = d && (d.values || [])[0]
      if (!v) return null
      let val = v.value
      if (val && typeof val === 'object') val = Object.values(val).reduce((a, b) => a + (Number(b) || 0), 0)
      return Number.isFinite(Number(val)) ? Number(val) : null
    } catch { return null }
  }

  async function capturePost({ registryId, postId, pageId, studio }) {
    const cred = credForPage(pageId)
    const row = {
      registryId, postId, pageId, studio,
      reach: null, impressions: null, likes: null, comments: null, shares: null,
      reactions: null, clicks: null, videoViews: null, videoViewsUnique: null,
      avgWatchTime: null, engagementRate: null, raw: { fields: {}, insights: {} }, error: null,
    }
    if (!cred || !cred.token) {
      row.error = 'no facebook credential for page ' + pageId
      return row
    }
    const token = cred.token

    // Batched: 1 call for likes+comments, 1 for shares, 2 for insights edges.
    try {
      const j = await gget(`${postId}?fields=likes.summary(true).limit(0),comments.summary(true).limit(0)`, token)
      row.likes = j.likes && j.likes.summary ? j.likes.summary.total_count : null
      row.comments = j.comments && j.comments.summary ? j.comments.summary.total_count : null
      row.raw.fields.likesComments = 'ok'
    } catch (e) {
      row.raw.fields.likesComments = e.message
      // fall back to the individual edges
      try { const j = await gget(`${postId}/likes?summary=true&limit=0`, token); row.likes = j.summary ? j.summary.total_count : null } catch {}
      try { const j = await gget(`${postId}/comments?summary=true&limit=0`, token); row.comments = j.summary ? j.summary.total_count : null } catch {}
    }
    try {
      const j = await gget(`${postId}?fields=shares`, token)
      row.shares = j.shares && typeof j.shares.count === 'number' ? j.shares.count : null
      row.raw.fields.shares = 'ok'
    } catch (e) { row.raw.fields.shares = e.message }

    async function batch(edge, metrics) {
      try {
        const j = await gget(`${postId}/${edge}?metric=${metrics.join(',')}`, token)
        for (const d of (j.data || [])) {
          const v = (d.values || [])[0]
          if (v && v.value != null) row.raw.insights[d.name] = v.value
        }
        row.raw.fields[edge] = 'ok'
      } catch (e) { row.raw.fields[edge] = e.message }
    }
    await batch('video_insights', VIDEO_METRICS_REEL)
    await batch('video_insights', VIDEO_METRICS_STD)
    await batch('insights', POST_METRICS)

    const ins = row.raw.insights
    row.impressions = ins.post_impressions ?? null
    row.reach = ins.post_impressions_unique ?? null
    row.clicks = ins.post_clicks ?? null
    row.reactions = ins.post_reactions_by_type_total ?? null
    // Reels report plays instead of views; regular videos report total_video_views.
    row.videoViews = ins.blue_reels_play_count ?? ins.total_video_views ?? null
    row.videoViewsUnique = ins.total_video_views_unique ?? null
    const watchMs = ins.post_video_avg_time_watched ?? ins.total_video_avg_time_watched ?? null
    row.avgWatchTime = watchMs != null ? Number((watchMs / 1000).toFixed(3)) : null

    const engagement = (row.likes || 0) + (row.comments || 0) + (row.shares || 0)
    const denom = row.reach || row.impressions || 0
    row.engagementRate = denom > 0 ? Number(((engagement / denom) * 100).toFixed(3)) : null

    const anyMetric = row.likes != null || row.comments != null || row.shares != null ||
      row.reactions != null || Object.keys(ins).length > 0
    if (!anyMetric) row.error = 'no metrics available for this post (unsupported post type, or missing permission)'
    return row
  }

  async function store(row) {
    // Carry forward CSV-sourced metrics the Graph API can't provide (Reels:
    // viewers/impressions), so a later API poll doesn't wipe them.
    if (row.postId) {
      const prev = await registry.q(
        `SELECT video_views_unique, impressions FROM post_performance WHERE post_id = $1 ORDER BY captured_at DESC LIMIT 1`,
        [String(row.postId)])
      if (prev.ok && prev.rows.length) {
        const p = prev.rows[0]
        if (row.videoViewsUnique == null && p.video_views_unique != null) row.videoViewsUnique = Number(p.video_views_unique)
        if (row.impressions == null && p.impressions != null) row.impressions = Number(p.impressions)
      }
    }
    const sql = `
      INSERT INTO post_performance
        (registry_id, post_id, page_id, studio, reach, impressions, likes, comments,
         shares, reactions, clicks, video_views, video_views_unique, avg_watch_time,
         engagement_rate, raw, error, source)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17,'api')
      RETURNING id`
    const params = [
      row.registryId ?? null, row.postId, row.pageId, row.studio ?? null,
      row.reach, row.impressions, row.likes, row.comments, row.shares, row.reactions,
      row.clicks, row.videoViews, row.videoViewsUnique, row.avgWatchTime,
      row.engagementRate, JSON.stringify(row.raw || {}), row.error,
    ]
    return registry.q(sql, params)
  }

  // Page-level daily metrics (engagement / views / follows).
  async function capturePage(pageId) {
    const cred = credForPage(pageId)
    if (!cred || !cred.token) return { ok: false, error: 'no credential' }
    const byDay = new Map()
    for (const m of PAGE_METRICS) {
      try {
        const j = await gget(`${pageId}/insights?metric=${m}&period=day`, cred.token)
        const d = (j.data || [])[0]
        for (const v of (d && d.values) || []) {
          const day = String(v.end_time || '').slice(0, 10)
          if (!day) continue
          if (!byDay.has(day)) byDay.set(day, {})
          byDay.get(day)[m] = v.value && typeof v.value === 'object' ? JSON.stringify(v.value) : v.value
        }
      } catch { /* metric unavailable — skip */ }
    }
    let n = 0
    for (const [day, vals] of byDay) {
      const r = await registry.q(`
        INSERT INTO page_performance
          (page_id, day, post_engagements, video_views, viewers, video_view_time_ms, media_views, page_views, follows, raw)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)
        ON CONFLICT (page_id, day) DO UPDATE SET
          post_engagements = excluded.post_engagements, video_views = excluded.video_views,
          viewers = excluded.viewers,
          video_view_time_ms = excluded.video_view_time_ms, media_views = excluded.media_views,
          page_views = excluded.page_views, follows = excluded.follows, raw = excluded.raw,
          captured_at = now()`,
        [pageId, day,
         vals.page_post_engagements ?? null, vals.page_video_views ?? null,
         vals.page_video_views_unique ?? null,
         vals.page_video_view_time ?? null, vals.page_media_view ?? null,
         vals.page_views_total ?? null, vals.page_daily_follows_unique ?? null,
         JSON.stringify(vals)])
      if (r.ok) n++
    }
    return { ok: true, days: n }
  }

  async function pollPages({ pageIds = null } = {}) {
    if (!registry || !registry.enabled()) return { ok: false, error: 'registry unavailable' }
    let ids = pageIds
    if (!ids) {
      try {
        ids = db.prepare(`SELECT DISTINCT page_id FROM facebook_accounts WHERE page_id IS NOT NULL`).all().map((r) => r.page_id)
      } catch { ids = [] }
    }
    let captured = 0
    for (const pid of ids) {
      const r = await capturePage(pid)
      if (r.ok) captured += r.days
      await new Promise((res) => setTimeout(res, 150))
    }
    log(`[performance] page metrics captured for ${ids.length} page(s), ${captured} day-row(s)`)
    return { ok: true, pages: ids.length, days: captured }
  }

  // Pull a page's existing post history into the registry so it can be polled.
  async function backfill({ pageId = null, days = 90, limit = 100 } = {}) {
    if (!registry || !registry.enabled()) return { ok: false, error: 'registry unavailable' }
    let ids = pageId ? [pageId] : null
    if (!ids) {
      try {
        ids = db.prepare(`SELECT DISTINCT page_id FROM facebook_accounts WHERE page_id IS NOT NULL`).all().map((r) => r.page_id)
      } catch { ids = [] }
    }
    const since = Math.floor((Date.now() - Number(days) * 86400000) / 1000)
    let added = 0
    for (const pid of ids) {
      const cred = credForPage(pid)
      if (!cred || !cred.token) continue
      const items = []
      try {
        const v = await gget(`${pid}/videos?fields=id,created_time,description,permalink_url&limit=${limit}&since=${since}`, cred.token)
        for (const x of (v.data || [])) items.push({ postId: x.id, created: x.created_time, text: x.description || '', url: x.permalink_url || '', studio: 'video' })
      } catch { /* no videos edge */ }
      try {
        const p = await gget(`${pid}/posts?fields=id,created_time,message,permalink_url,status_type&limit=${limit}&since=${since}`, cred.token)
        for (const x of (p.data || [])) {
          if (x.status_type === 'added_video') continue // already covered by /videos
          items.push({ postId: x.id, created: x.created_time, text: x.message || '', url: x.permalink_url || '', studio: 'static' })
        }
      } catch { /* no posts edge */ }
      for (const it of items) {
        const exists = await registry.q(`SELECT 1 FROM content_registry WHERE post_id = $1 LIMIT 1`, [it.postId])
        if (exists.ok && exists.rows.length) continue
        const postedAt = it.created ? new Date(it.created).toISOString() : null
        const r = await registry.q(`
          INSERT INTO content_registry (page_id, studio, topic, caption, status, post_id, permalink, posted_at, meta)
          VALUES ($1,$2,$3,$4,'published',$5,$6,$7,$8::jsonb)`,
          [pid, it.studio, String(it.text).slice(0, 120) || null, it.text || null,
           it.postId, it.url, postedAt, JSON.stringify({ backfilled: true })])
        if (r.ok) added++
      }
      await new Promise((res) => setTimeout(res, 150))
    }
    log(`[performance] backfilled ${added} post(s)`)
    return { ok: true, added }
  }

  async function pageLatest({ pageId = null, days = 14, from = null, to = null } = {}) {
    const range = dateRange({ days, from, to })
    return registry.q(`
      SELECT page_id, day, post_engagements, video_views, viewers, video_view_time_ms, media_views, page_views, follows
      FROM page_performance
      WHERE day >= $2::date AND day <= $3::date
        AND ($1::text IS NULL OR page_id = $1)
      ORDER BY day DESC, page_id
      LIMIT 500`, [pageId, range.from, range.to])
  }

  // Poll every published post (optionally one page) and store a snapshot each.
  async function poll({ pageId = null, days = 30 } = {}) {
    if (!registry || !registry.enabled()) return { ok: false, error: 'registry unavailable' }
    const r = await registry.listPublished({ pageId, days, limit: 2000 })
    if (!r.ok) return r
    const posts = r.rows || []
    let stored = 0
    const errors = []
    let idx = 0
    async function worker() {
      while (idx < posts.length) {
        const p = posts[idx++]
        const row = await capturePost({ registryId: p.id, postId: p.post_id, pageId: p.page_id, studio: p.studio })
        const ins = await store(row)
        if (ins.ok) stored++
        else errors.push({ post_id: p.post_id, error: ins.error })
        if (row.error) errors.push({ post_id: p.post_id, error: row.error })
      }
    }
    await Promise.all(Array.from({ length: Math.max(1, Math.min(POLL_CONCURRENCY, posts.length)) }, worker))
    log(`[performance] polled ${posts.length} post(s), stored ${stored} snapshot(s)`)
    const pages = await pollPages({ pageIds: pageId ? [pageId] : null })
    return { ok: true, posts: posts.length, stored, pages: pages.pages || 0, pageDays: pages.days || 0, errors: errors.slice(0, 10) }
  }

  // Latest snapshot per post for posts PUBLISHED in the window.
  async function latest({ pageId = null, studio = null, days = 30, from = null, to = null, limit = 200 } = {}) {
    const range = dateRange({ days, from, to })
    const sql = `
      WITH l AS (
        SELECT DISTINCT ON (post_id) *
        FROM post_performance
        ORDER BY post_id, captured_at DESC
      )
      SELECT l.id, l.post_id, l.page_id, l.studio, l.captured_at,
             l.reach, l.impressions, l.likes, l.comments, l.shares, l.reactions,
             l.clicks, l.video_views, l.video_views_unique, l.avg_watch_time,
             l.engagement_rate, l.error,
             r.topic, r.title, r.content_type, r.permalink, r.posted_at
      FROM l JOIN content_registry r ON r.id = l.registry_id
      WHERE ($1::text IS NULL OR l.page_id = $1)
        AND ($2::text IS NULL OR l.studio = $2)
        AND r.posted_at >= $3::date AND r.posted_at < ($4::date + interval '1 day')
      ORDER BY coalesce(l.video_views,0) DESC,
               (coalesce(l.likes,0)+coalesce(l.comments,0)) DESC,
               l.captured_at DESC
      LIMIT $5`
    const res = await registry.q(sql, [pageId, studio, range.from, range.to, limit])
    return { ...res, range }
  }

  // Aggregate digest for the generation loop (posts PUBLISHED in the window).
  async function digest({ pageId = null, days = 30, from = null, to = null } = {}) {
    const range = dateRange({ days, from, to })
    const base = await registry.q(`
      WITH l AS (
        SELECT DISTINCT ON (post_id) *
        FROM post_performance
        ORDER BY post_id, captured_at DESC
      )
      SELECT
        count(*)::int AS measured,
        coalesce(sum(l.reach),0)::bigint AS reach,
        coalesce(sum(l.impressions),0)::bigint AS impressions,
        coalesce(sum(l.likes),0)::bigint AS likes,
        coalesce(sum(l.comments),0)::bigint AS comments,
        coalesce(sum(l.shares),0)::bigint AS shares,
        coalesce(sum(l.video_views),0)::bigint AS video_views,
        coalesce(sum(l.video_views_unique),0)::bigint AS viewers,
        (coalesce(sum(l.likes),0)+coalesce(sum(l.comments),0)+coalesce(sum(l.shares),0))::bigint AS engagement,
        round(avg(l.engagement_rate)::numeric, 2) AS avg_engagement_rate
      FROM l JOIN content_registry r ON r.id = l.registry_id
      WHERE ($1::text IS NULL OR l.page_id = $1)
        AND r.posted_at >= $2::date AND r.posted_at < ($3::date + interval '1 day')`, [pageId, range.from, range.to])
    if (!base.ok) return base
    const top = await registry.q(`
      WITH l AS (
        SELECT DISTINCT ON (post_id) *
        FROM post_performance
        ORDER BY post_id, captured_at DESC
      )
      SELECT l.post_id, l.studio, l.reach, l.likes, l.comments, l.shares, l.video_views,
             l.video_views_unique, l.engagement_rate,
             (coalesce(l.likes,0)+coalesce(l.comments,0)+coalesce(l.shares,0))::int AS engagement,
             coalesce(r.topic, r.title) AS topic
      FROM l JOIN content_registry r ON r.id = l.registry_id
      WHERE ($1::text IS NULL OR l.page_id = $1)
        AND r.posted_at >= $2::date AND r.posted_at < ($3::date + interval '1 day')
        AND (l.reach IS NOT NULL OR l.engagement_rate IS NOT NULL OR l.likes IS NOT NULL OR l.comments IS NOT NULL OR l.video_views IS NOT NULL)
      ORDER BY coalesce(l.engagement_rate,0) DESC, l.video_views DESC NULLS LAST, engagement DESC
      LIMIT 5`, [pageId, range.from, range.to])
    const byStudio = await registry.q(`
      WITH l AS (
        SELECT DISTINCT ON (post_id) *
        FROM post_performance
        ORDER BY post_id, captured_at DESC
      )
      SELECT coalesce(l.studio,'—') AS studio, count(*)::int AS n,
             coalesce(sum(l.reach),0)::bigint AS reach,
             coalesce(sum(l.video_views),0)::bigint AS video_views,
             coalesce(sum(l.video_views_unique),0)::bigint AS viewers,
             (coalesce(sum(l.likes),0)+coalesce(sum(l.comments),0)+coalesce(sum(l.shares),0))::bigint AS engagement,
             round(avg(l.engagement_rate)::numeric,2) AS avg_engagement_rate
      FROM l JOIN content_registry r ON r.id = l.registry_id
      WHERE ($1::text IS NULL OR l.page_id = $1)
        AND r.posted_at >= $2::date AND r.posted_at < ($3::date + interval '1 day')
      GROUP BY 1 ORDER BY n DESC`, [pageId, range.from, range.to])
    return {
      ok: true, days, range,
      totals: base.rows[0],
      top: top.ok ? top.rows : [],
      byStudio: byStudio.ok ? byStudio.rows : [],
    }
  }

  // RAG: nearest past assets to a piece of text, with their latest performance.
  // Similarity is computed in-process over REAL[] embeddings (no pgvector needed).
  async function similar({ pageId = null, text = null, days = 180, limit = 5 } = {}) {
    const rag = ragStatus(rootDir)
    if (!rag.enabled) return { ok: true, enabled: false, rows: [] }
    if (!text || !String(text).trim()) return { ok: true, enabled: true, rows: [] }
    const e = await embedText(rootDir, text)
    if (!e.ok) return { ok: false, error: e.error, enabled: true }
    const cand = await registry.q(`
      WITH l AS (
        SELECT DISTINCT ON (post_id) * FROM post_performance ORDER BY post_id, captured_at DESC
      )
      SELECT reg.id, reg.studio, reg.topic, reg.title, reg.caption, reg.permalink, reg.generated_at,
             ae.embedding,
             l.reach, l.likes, l.comments, l.video_views, l.engagement_rate
      FROM asset_embeddings ae
      JOIN content_registry reg ON reg.id = ae.registry_id
      LEFT JOIN l ON l.registry_id = reg.id
      WHERE ($1::text IS NULL OR reg.page_id = $1)
        AND reg.generated_at > now() - ($2::int * interval '1 day')`, [pageId, days])
    if (!cand.ok) return cand
    const rows = cand.rows
      .map((row) => ({ row, sim: cosine(e.vector, row.embedding) }))
      .sort((a, b) => b.sim - a.sim)
      .slice(0, limit)
      .map((x) => ({
        id: x.row.id, studio: x.row.studio, topic: x.row.topic, title: x.row.title,
        caption: x.row.caption, permalink: x.row.permalink,
        similarity: Number(x.sim.toFixed(4)),
        reach: x.row.reach, likes: x.row.likes, comments: x.row.comments,
        video_views: x.row.video_views, engagement_rate: x.row.engagement_rate,
      }))
    return { ok: true, enabled: true, model: rag.model, rows }
  }

  // Import a Facebook Content Library CSV export (per-post Views/Viewers/etc.).
  // Tolerant: maps whatever columns are present; matches posts by id, permalink or title.
  async function importCsv({ filePath, pageId = null } = {}) {
    const fs = require('node:fs')
    if (!filePath || !fs.existsSync(filePath)) return { ok: false, error: 'file not found' }
    let text = ''
    try { text = fs.readFileSync(filePath, 'utf8') } catch (e) { return { ok: false, error: 'read: ' + e.message } }
    const rows = parseCsv(text)
    if (rows.length < 2) return { ok: false, error: 'empty csv' }
    const headers = rows[0].map(normHeader)
    const col = (...names) => { for (const n of names) { const i = headers.indexOf(n); if (i >= 0) return i } return -1 }
    const C = {
      views: col('views', 'videoviews', 'plays', 'viewcount'),
      viewers: col('viewers', 'uniqueviewers', 'viewersunique'),
      impressions: col('impressions'),
      comments: col('comments'),
      engagement: col('engagement', 'postengagements', 'engagements'),
      netFollows: col('netfollows', 'follows'),
      watchTime: col('watchtime', 'videoviewtime', 'totalwatchtime'),
      avgWatch: col('averagewatchtime', 'avgwatchtime'),
      postId: col('postid', 'id', 'post'),
      permalink: col('permalink', 'link', 'postlink', 'url'),
      title: col('title', 'posttitle', 'description', 'caption', 'content', 'postname'),
      date: col('published', 'publisheddate', 'publishdate', 'date', 'createdtime'),
    }
    if (C.views < 0 && C.viewers < 0 && C.impressions < 0) {
      return { ok: false, error: 'no recognisable metric columns', headers: rows[0] }
    }

    const reg = await registry.q(
      `SELECT id, post_id, topic, title, caption, permalink FROM content_registry
       WHERE post_id IS NOT NULL AND ($1::text IS NULL OR page_id = $1)`, [pageId])
    if (!reg.ok) return reg
    const posts = reg.rows || []
    const byPostId = new Map(posts.map((p) => [String(p.post_id), p]))
    const byPermalink = new Map(posts.filter((p) => p.permalink).map((p) => [String(p.permalink), p]))

    const num = (v) => { const n = Number(String(v ?? '').replace(/[^0-9.\-]/g, '')); return Number.isFinite(n) ? n : null }
    let matched = 0, updated = 0, inserted = 0
    const unmatched = []

    for (let r = 1; r < rows.length; r++) {
      const row = rows[r]
      if (!row || !row.length) continue
      const get = (i) => (i >= 0 && i < row.length ? row[i] : '')
      const pid = String(get(C.postId) || '').trim()
      const link = String(get(C.permalink) || '').trim()
      const title = String(get(C.title) || '').trim()
      let post = null
      if (pid && byPostId.has(pid)) post = byPostId.get(pid)
      if (!post && pid && /^\d+_\d+$/.test(pid) && byPostId.has(pid.split('_').pop())) post = byPostId.get(pid.split('_').pop())
      if (!post && link && byPermalink.has(link)) post = byPermalink.get(link)
      if (!post && link) {
        const tail = link.replace(/\/+$/, '').split('/').pop()
        if (tail && byPostId.has(tail)) post = byPostId.get(tail)
      }
      if (!post && title) {
        const nt = normText(title)
        if (nt.length > 12) post = posts.find((p) => {
          const hay = normText([p.topic, p.title, p.caption].filter(Boolean).join(' '))
          return hay && (hay.includes(nt.slice(0, 60)) || nt.includes(hay.slice(0, 60)))
        })
      }
      if (!post) { if (title || pid) unmatched.push(title || pid); continue }
      matched++

      const vals = {
        views: num(get(C.views)),
        viewers: num(get(C.viewers)),
        impressions: num(get(C.impressions)),
        comments: num(get(C.comments)),
        avgWatch: num(get(C.avgWatch)),
      }
      // avg watch time may come in seconds — store seconds (matches API path).
      const setCols = []
      const params = []
      const add = (colName, v) => { if (v != null) { params.push(v); setCols.push(`${colName} = $${params.length}`) } }
      add('video_views', vals.views)
      add('video_views_unique', vals.viewers)
      add('impressions', vals.impressions)
      add('comments', vals.comments)
      add('avg_watch_time', vals.avgWatch)
      setCols.push(`source = 'csv'`)

      const latestRow = await registry.q(
        `SELECT id FROM post_performance WHERE post_id = $1 ORDER BY captured_at DESC LIMIT 1`, [String(post.post_id)])
      if (latestRow.ok && latestRow.rows.length) {
        params.push(latestRow.rows[0].id)
        const u = await registry.q(
          `UPDATE post_performance SET ${setCols.join(', ')} WHERE id = $${params.length}`, params)
        if (u.ok) updated++
      } else {
        const i = await registry.q(
          `INSERT INTO post_performance
             (post_id, page_id, studio, video_views, video_views_unique, impressions, comments, avg_watch_time, source)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'csv')`,
          [String(post.post_id), post.page_id ?? pageId, post.studio ?? null,
           vals.views, vals.viewers, vals.impressions, vals.comments, vals.avgWatch])
        if (i.ok) inserted++
      }
    }
    log(`[performance] csv import: ${matched} matched (${updated} updated, ${inserted} inserted), ${unmatched.length} unmatched`)
    return { ok: true, rows: rows.length - 1, matched, updated, inserted, unmatched: unmatched.slice(0, 10), headers: rows[0] }
  }

  return { poll, pollPages, backfill, latest, pageLatest, digest, similar, importCsv, capturePost, capturePage, ensureSchema: () => registry.ensureSchema() }
}

module.exports = { createPerformance }
