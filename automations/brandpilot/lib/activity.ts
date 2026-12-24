import { query } from "./db";
import type { Run } from "./types";

/**
 * The activity log behind the /logs panel: one row per thing BrandPilot did —
 * agent steps, autopilot actions, schedules firing, posts going live (with their
 * link), WordPress drafts, Link Health syncs, daily email reports.
 *
 * Writing a log entry must never break the work being logged, so logActivity
 * swallows its own errors.
 */

export type ActivityLevel = "info" | "success" | "warn" | "error";

export type ActivityCategory =
  | "run"
  | "agent"
  | "autopilot"
  | "publish"
  | "schedule"
  | "wordpress"
  | "content-graph"
  | "monitor"
  | "email"
  | "settings";

export const ACTIVITY_CATEGORIES: ActivityCategory[] = [
  "publish",
  "autopilot",
  "agent",
  "run",
  "schedule",
  "wordpress",
  "content-graph",
  "monitor",
  "email",
  "settings",
];

export interface ActivityEntry {
  id: string;
  ownerId: string;
  at: string;
  level: ActivityLevel;
  category: ActivityCategory;
  message: string;
  runId?: string;
  /** A URL worth clicking — the live post, a WP edit screen, etc. */
  link?: string;
  meta?: Record<string, unknown>;
}

export interface ActivityInput {
  ownerId: string | undefined;
  level: ActivityLevel;
  category: ActivityCategory;
  message: string;
  runId?: string;
  link?: string;
  meta?: Record<string, unknown>;
  at?: string;
}

function newActivityId(): string {
  return `act_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export async function logActivity(input: ActivityInput): Promise<void> {
  if (!input.ownerId) return;
  try {
    await query(
      `INSERT INTO activity_log (id, owner_id, at, level, category, message, run_id, link, meta)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`,
      [
        newActivityId(),
        input.ownerId,
        input.at ?? new Date().toISOString(),
        input.level,
        input.category,
        input.message.slice(0, 2000),
        input.runId ?? null,
        input.link ?? null,
        input.meta ? JSON.stringify(input.meta) : null,
      ],
    );
  } catch {
    /* logging must never break the work being logged */
  }
}

/** Log an event about a run (carries the run id + title for the panel). */
export function logRunActivity(
  run: Run,
  level: ActivityLevel,
  category: ActivityCategory,
  message: string,
  extra: { link?: string; meta?: Record<string, unknown>; at?: string } = {},
): Promise<void> {
  return logActivity({
    ownerId: run.ownerId,
    level,
    category,
    message,
    runId: run.id,
    link: extra.link,
    at: extra.at,
    meta: { title: run.brief.title, track: run.brief.track, ...extra.meta },
  });
}

export interface ActivityFilter {
  category?: string;
  /** "problems" = warn + error only. */
  level?: string;
  q?: string;
  /** ISO timestamp cursor: return entries strictly older than this. */
  before?: string;
  limit?: number;
}

export async function listActivity(
  ownerId: string,
  filter: ActivityFilter = {},
): Promise<{ entries: ActivityEntry[]; nextBefore?: string }> {
  const where = ["owner_id = $1"];
  const params: unknown[] = [ownerId];
  const add = (sql: string, value: unknown) => {
    params.push(value);
    where.push(sql.replace("?", `$${params.length}`));
  };

  if (filter.category && ACTIVITY_CATEGORIES.includes(filter.category as ActivityCategory)) {
    add("category = ?", filter.category);
  }
  if (filter.level === "problems") where.push("level IN ('warn','error')");
  else if (filter.level && ["info", "success", "warn", "error"].includes(filter.level)) {
    add("level = ?", filter.level);
  }
  if (filter.q?.trim()) {
    params.push(`%${filter.q.trim()}%`);
    where.push(`(message ILIKE $${params.length} OR meta->>'title' ILIKE $${params.length})`);
  }
  if (filter.before) add("at < ?", filter.before);

  const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
  params.push(limit + 1);
  const res = await query<{
    id: string;
    owner_id: string;
    at: Date;
    level: ActivityLevel;
    category: ActivityCategory;
    message: string;
    run_id: string | null;
    link: string | null;
    meta: Record<string, unknown> | null;
  }>(
    `SELECT id, owner_id, at, level, category, message, run_id, link, meta
       FROM activity_log
      WHERE ${where.join(" AND ")}
      ORDER BY at DESC, id DESC
      LIMIT $${params.length}`,
    params,
  );

  const rows = res.rows.slice(0, limit);
  const entries = rows.map((r) => ({
    id: r.id,
    ownerId: r.owner_id,
    at: new Date(r.at).toISOString(),
    level: r.level,
    category: r.category,
    message: r.message,
    runId: r.run_id ?? undefined,
    link: r.link ?? undefined,
    meta: r.meta ?? undefined,
  }));
  return {
    entries,
    nextBefore: res.rows.length > limit ? entries.at(-1)?.at : undefined,
  };
}

/** Entry counts by level since an instant (for the panel's summary tiles). */
export async function activityCounts(
  ownerId: string,
  since: Date,
): Promise<Record<ActivityLevel, number>> {
  const res = await query<{ level: ActivityLevel; n: string }>(
    `SELECT level, count(*) AS n FROM activity_log
      WHERE owner_id = $1 AND at >= $2 GROUP BY level`,
    [ownerId, since.toISOString()],
  );
  const counts: Record<ActivityLevel, number> = { info: 0, success: 0, warn: 0, error: 0 };
  for (const r of res.rows) counts[r.level] = Number(r.n);
  return counts;
}

/** Drop entries older than `days` so the table stays bounded. */
export async function pruneActivity(days = 90): Promise<void> {
  try {
    await query(`DELETE FROM activity_log WHERE at < now() - ($1 || ' days')::interval`, [
      String(days),
    ]);
  } catch {
    /* best effort */
  }
}

/* ── Published posts (sourced from runs, so history predates the log) ── */

export interface PublishedEntry {
  runId: string;
  title: string;
  link: string;
  siteId: string;
  siteLabel: string;
  publishedAt: string;
  keyword?: string;
  brandName?: string;
}

/**
 * Build the owner + published-link + createdAt-range WHERE clause shared by the
 * list and count queries. createdAt is compared as TEXT: published.createdAt is
 * always an ISO-8601 UTC string (new Date().toISOString()), which sorts and
 * compares lexically the same as chronologically — and a text expression is
 * indexable (the `::timestamptz` cast is not immutable, so it cannot be), which
 * lets `runs_published_idx` turn this into an index scan instead of a full
 * sequential scan that pulled every fat run blob (the cause of the /logs 504).
 */
function publishedWhere(ownerId: string, range: { from?: Date; to?: Date }) {
  const where = ["user_id = $1", "data->'published'->>'link' IS NOT NULL"];
  const params: unknown[] = [ownerId];
  if (range.from) {
    params.push(range.from.toISOString());
    where.push(`data->'published'->>'createdAt' >= $${params.length}`);
  }
  if (range.to) {
    params.push(range.to.toISOString());
    where.push(`data->'published'->>'createdAt' < $${params.length}`);
  }
  return { clause: where.join(" AND "), params };
}

export async function listPublishedPosts(
  ownerId: string,
  range: { from?: Date; to?: Date; limit?: number } = {},
): Promise<PublishedEntry[]> {
  const { clause, params } = publishedWhere(ownerId, range);
  params.push(Math.min(range.limit ?? 200, 1000));

  // Project only the columns the panel needs, extracted in SQL — never SELECT the
  // whole `data` blob (full article + agent logs), which made this query fetch and
  // deserialize thousands of multi-KB rows.
  const res = await query<{
    id: string;
    link: string;
    site_id: string | null;
    site_label: string | null;
    published_at: string;
    title: string | null;
    keyword: string | null;
    brand_name: string | null;
  }>(
    `SELECT
        id,
        data->'published'->>'link'        AS link,
        data->'published'->>'siteId'      AS site_id,
        data->'published'->>'siteLabel'   AS site_label,
        data->'published'->>'createdAt'   AS published_at,
        COALESCE(data->'pendingPublish'->>'title', data->'brief'->>'title') AS title,
        data->'brief'->>'seedKeyword'     AS keyword,
        COALESCE(data->'brand'->>'brandName', data->'brand'->>'name')       AS brand_name
       FROM runs
      WHERE ${clause}
      ORDER BY data->'published'->>'createdAt' DESC
      LIMIT $${params.length}`,
    params,
  );
  return res.rows.map((r) => ({
    runId: r.id,
    title: r.title || "Untitled post",
    link: r.link,
    siteId: r.site_id ?? "",
    siteLabel: r.site_label ?? "",
    publishedAt: r.published_at,
    keyword: r.keyword ?? undefined,
    brandName: r.brand_name ?? undefined,
  }));
}

/** Count published posts in a range — for the summary tiles (no row/blob fetch). */
export async function countPublishedPosts(
  ownerId: string,
  range: { from?: Date; to?: Date } = {},
): Promise<number> {
  const { clause, params } = publishedWhere(ownerId, range);
  const res = await query<{ n: string }>(
    `SELECT count(*) AS n FROM runs WHERE ${clause}`,
    params,
  );
  return Number(res.rows[0]?.n ?? 0);
}
