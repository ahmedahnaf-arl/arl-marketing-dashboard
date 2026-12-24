import { cache } from "react";
import { DEFAULT_AGENT_CONFIG } from "./agents";
import { decryptSecret, encryptSecret } from "./crypto";
import { query, withClient } from "./db";
import type {
  AgentConfig,
  AgentId,
  AppConfig,
  BrandDocument,
  BrandLearning,
  BrandProfile,
  GraphMeta,
  GraphPage,
  HeadlessSite,
  Provider,
  Run,
  RunStatus,
  RunSummary,
  Schedule,
  PlanSchedule,
  Track,
  WordPressSite,
} from "./types";

export const DEFAULT_BRAND_PROFILE: BrandProfile = {
  id: "default",
  name: "Default brand",
  brandName: "",
  websiteUrl: "",
  productInfo: "",
  competitors: "",
  toneOfVoice:
    "Confident but never arrogant. Plain language over jargon. Speak to one person, not a crowd.",
  dos: "- Lead with the customer's problem, not our features\n- Use concrete numbers and real examples\n- Keep sentences short",
  donts:
    "- No hype words (revolutionary, game-changing, world-class)\n- No unverified claims or fake urgency\n- No more than one exclamation mark per post",
  audienceNotes: "",
};

export const DEFAULT_CONFIG: AppConfig = {
  anthropicApiKey: "",
  openaiApiKey: "",
  deepseekApiKey: "",
  ahrefsApiKey: "",
  openseoApiKey: "",
  magnificApiKey: "",
  wordpressSites: [],
  headlessSites: [],
  brandProfiles: [DEFAULT_BRAND_PROFILE],
  agents: DEFAULT_AGENT_CONFIG,
  autopilot: {},
  googleClientId: "",
  googleClientSecret: "",
  gmailClientId: "",
  gmailClientSecret: "",
};

/**
 * Each user has their OWN config row (keyed by their user id) — API keys, brand
 * profiles, publish targets and per-agent models are all per-user. BYO-key: a
 * user only ever runs on keys they set themselves; there is no shared env-var
 * fallback (that would leak one key to everyone).
 */
export async function getConfig(userId: string): Promise<AppConfig> {
  let stored: Partial<AppConfig> = {};
  try {
    const res = await query<{ data: Partial<AppConfig> }>(
      "SELECT data FROM app_config WHERE id = $1",
      [userId],
    );
    stored = res.rows[0]?.data ?? {};
  } catch {
    // no config saved yet (or DB unreachable) — fall through to defaults
  }
  // Secrets are stored encrypted (legacy plaintext passes through unchanged).
  const anthropicApiKey = decryptSecret(stored.anthropicApiKey || "");
  const openaiApiKey = decryptSecret(stored.openaiApiKey || "");
  const deepseekApiKey = decryptSecret(stored.deepseekApiKey || "");

  return {
    anthropicApiKey,
    openaiApiKey,
    deepseekApiKey,
    ahrefsApiKey: decryptSecret(stored.ahrefsApiKey || ""),
    openseoApiKey: decryptSecret(stored.openseoApiKey || ""),
    magnificApiKey: decryptSecret(stored.magnificApiKey || ""),
    wordpressSites: migrateWordPressSites(stored).map((s) => ({
      ...s,
      applicationPassword: decryptSecret(s.applicationPassword),
    })),
    headlessSites: (stored.headlessSites ?? []).map((s) => ({
      ...s,
      token: decryptSecret(s.token),
      headers: (s.headers ?? []).map((h) => ({ key: h.key, value: decryptSecret(h.value ?? "") })),
    })),
    brandProfiles: migrateBrandProfiles(stored),
    agents: mergeAgents(stored.agents, {
      anthropicApiKey,
      openaiApiKey,
      deepseekApiKey,
    }),
    autopilot: stored.autopilot ?? {},
    publishingPaused: stored.publishingPaused ?? false,
    googleClientId: stored.googleClientId ?? "",
    googleClientSecret: decryptSecret(stored.googleClientSecret || ""),
    google: stored.google
      ? { ...stored.google, refreshToken: decryptSecret(stored.google.refreshToken || "") }
      : undefined,
    gmailClientId: stored.gmailClientId ?? "",
    gmailClientSecret: decryptSecret(stored.gmailClientSecret || ""),
    gmail: stored.gmail
      ? { ...stored.gmail, refreshToken: decryptSecret(stored.gmail.refreshToken || "") }
      : undefined,
    emailDigest: stored.emailDigest,
    knowledgeGit: stored.knowledgeGit
      ? { ...stored.knowledgeGit, token: decryptSecret(stored.knowledgeGit.token || "") }
      : undefined,
    knowledgeGitHub: stored.knowledgeGitHub
      ? { ...stored.knowledgeGitHub, token: decryptSecret(stored.knowledgeGitHub.token || "") }
      : undefined,
  };
}

/**
 * Request-scoped getConfig. The root layout and the page both need the config on
 * a hard load; React's cache() collapses those into one DB query per request. It
 * is not used by API routes/write paths (which read-then-write), so a stale read
 * after a save is not a concern here.
 */
export const getConfigCached = cache(getConfig);

/** True once a user has set at least one model key — used to gate onboarding. */
export function hasAnyModelKey(config: AppConfig): boolean {
  return Boolean(
    config.anthropicApiKey || config.openaiApiKey || config.deepseekApiKey,
  );
}

/** Earlier versions stored a single `brand` object; fold it into the list. */
function migrateBrandProfiles(
  stored: Partial<AppConfig> & { brand?: Partial<BrandProfile> },
): BrandProfile[] {
  if (stored.brandProfiles?.length) {
    return stored.brandProfiles.map((p) => ({ ...DEFAULT_BRAND_PROFILE, ...p }));
  }
  if (stored.brand) {
    return [
      {
        ...DEFAULT_BRAND_PROFILE,
        ...stored.brand,
        id: "default",
        name: stored.brand.brandName || "Default brand",
      },
    ];
  }
  return [DEFAULT_BRAND_PROFILE];
}

/** Earlier versions stored a single `wordpress` object. */
function migrateWordPressSites(
  stored: Partial<AppConfig> & { wordpress?: Partial<WordPressSite> },
): WordPressSite[] {
  if (stored.wordpressSites?.length) return stored.wordpressSites;
  const legacy = stored.wordpress;
  if (legacy?.siteUrl) {
    return [
      {
        id: "site_default",
        label: legacy.siteUrl.replace(/^https?:\/\//, ""),
        siteUrl: legacy.siteUrl,
        username: legacy.username ?? "",
        applicationPassword: legacy.applicationPassword ?? "",
      },
    ];
  }
  return [];
}

export function resolveWordPressSite(
  config: AppConfig,
  id: string | undefined,
): WordPressSite | null {
  // When a site id IS specified, require an EXACT match and never fall back to
  // another site. A stale or mismatched id must not silently publish one brand's
  // content to a different brand's site — that is exactly how ERP posts once
  // ended up on the Travilo site. Only when NO id is given at all do we use the
  // default (first) site, which preserves the manual "no site picked" convenience.
  if (id) return config.wordpressSites.find((s) => s.id === id) ?? null;
  return config.wordpressSites[0] ?? null;
}

export function resolveHeadlessSite(
  config: AppConfig,
  id: string | undefined,
): HeadlessSite | null {
  // Same discipline as resolveWordPressSite: an explicit id must match EXACTLY —
  // never silently fall back to another headless site (that would publish one
  // brand's article to a different brand's site). Default to the first site only
  // when no id is given at all.
  if (id) return config.headlessSites.find((s) => s.id === id) ?? null;
  return config.headlessSites[0] ?? null;
}

/**
 * STRICT resolver for the moment of PUBLISHING (and for pulling a site's own
 * internal-link inventory). Unlike resolveWordPressSite, this NEVER guesses:
 *  - an explicit id must match a configured site EXACTLY, or it returns null;
 *  - an empty/missing id resolves ONLY when there is exactly ONE site (so a
 *    single-site user keeps the convenience). With two or more sites and no
 *    id it returns null, so the caller fails loudly instead of silently
 *    publishing to the first site. That silent "first site" default is exactly
 *    how one brand's blog ended up on another brand's (Travilo) site.
 */
export function resolvePublishSite(
  config: AppConfig,
  id: string | undefined,
): WordPressSite | null {
  if (id && id.trim()) {
    return config.wordpressSites.find((s) => s.id === id) ?? null;
  }
  return config.wordpressSites.length === 1 ? config.wordpressSites[0] : null;
}

/** STRICT headless-site resolver — same no-guess discipline as resolvePublishSite. */
export function resolvePublishHeadlessSite(
  config: AppConfig,
  id: string | undefined,
): HeadlessSite | null {
  if (id && id.trim()) {
    return config.headlessSites.find((s) => s.id === id) ?? null;
  }
  return config.headlessSites.length === 1 ? config.headlessSites[0] : null;
}

export function resolveBrand(
  config: AppConfig,
  brandProfileId: string | undefined,
): BrandProfile {
  return (
    config.brandProfiles.find((p) => p.id === brandProfileId) ??
    config.brandProfiles[0] ??
    DEFAULT_BRAND_PROFILE
  );
}

/**
 * A config saved before a new agent existed has no entry for it. Falling back to
 * the static default can point that agent at a provider the user has no key for,
 * so an agent added later silently breaks the pipeline. Instead, adopt the setup
 * the user's other agents already use whenever the default provider is unusable.
 */
function mergeAgents(
  stored: Partial<Record<AgentId, AgentConfig>> | undefined,
  keys: { anthropicApiKey: string; openaiApiKey: string; deepseekApiKey: string },
): Record<AgentId, AgentConfig> {
  const merged = { ...DEFAULT_CONFIG.agents, ...(stored ?? {}) };
  const configured = Object.values(stored ?? {}) as AgentConfig[];
  if (!configured.length) return merged;

  const hasKey = (p: Provider) =>
    p === "anthropic"
      ? Boolean(keys.anthropicApiKey)
      : p === "deepseek"
        ? Boolean(keys.deepseekApiKey)
        : Boolean(keys.openaiApiKey);

  for (const id of Object.keys(merged) as AgentId[]) {
    if (stored?.[id]) continue; // user configured it explicitly — leave alone
    const fallback = merged[id];
    if (hasKey(fallback.provider)) continue;

    // Borrow from a sibling on a provider that actually has a key.
    const sibling = configured.find((a) => hasKey(a.provider));
    if (sibling) {
      merged[id] = {
        ...fallback,
        provider: sibling.provider,
        model: sibling.model,
      };
    }
  }
  return merged;
}

export async function saveConfig(
  userId: string,
  config: AppConfig,
): Promise<AppConfig> {
  // Encrypt every secret field before it reaches the database. Brand-document
  // text is NEVER stored in the config blob (it lives in brand_documents) — keep
  // only metadata so the config stays small and always saves.
  const encrypted: AppConfig = {
    ...config,
    // Browser-only field — never persist it.
    secretHints: undefined,
    brandProfiles: config.brandProfiles.map((p) => ({
      ...p,
      documents: p.documents?.map((d) => ({
        id: d.id,
        name: d.name,
        kind: d.kind,
        chars: d.chars,
      })),
    })),
    anthropicApiKey: encryptSecret(config.anthropicApiKey),
    openaiApiKey: encryptSecret(config.openaiApiKey),
    deepseekApiKey: encryptSecret(config.deepseekApiKey),
    ahrefsApiKey: encryptSecret(config.ahrefsApiKey),
    openseoApiKey: encryptSecret(config.openseoApiKey),
    magnificApiKey: encryptSecret(config.magnificApiKey),
    wordpressSites: config.wordpressSites.map((s) => ({
      ...s,
      applicationPassword: encryptSecret(s.applicationPassword),
    })),
    headlessSites: config.headlessSites.map((s) => ({
      ...s,
      token: encryptSecret(s.token),
      headers: (s.headers ?? []).map((h) => ({ key: h.key, value: encryptSecret(h.value ?? "") })),
    })),
    googleClientSecret: encryptSecret(config.googleClientSecret),
    google: config.google
      ? { ...config.google, refreshToken: encryptSecret(config.google.refreshToken) }
      : undefined,
    gmailClientSecret: encryptSecret(config.gmailClientSecret ?? ""),
    gmail: config.gmail
      ? { ...config.gmail, refreshToken: encryptSecret(config.gmail.refreshToken) }
      : undefined,
    knowledgeGit: config.knowledgeGit
      ? { ...config.knowledgeGit, token: encryptSecret(config.knowledgeGit.token ?? "") }
      : undefined,
    knowledgeGitHub: config.knowledgeGitHub
      ? { ...config.knowledgeGitHub, token: encryptSecret(config.knowledgeGitHub.token ?? "") }
      : undefined,
  };
  await query(
    `INSERT INTO app_config (id, data, updated_at)
       VALUES ($1, $2::jsonb, now())
     ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
    [userId, JSON.stringify(encrypted)],
  );
  return config;
}

/**
 * The last few characters of a secret, so the UI can show which key is on file
 * without ever sending the whole thing. Short secrets reveal nothing.
 */
function secretHint(secret: string | undefined): string {
  if (!secret) return "";
  const trimmed = secret.trim();
  return trimmed.length >= 10 ? trimmed.slice(-5) : "";
}

/** Strips secrets before anything is sent to the browser. */
export function redactConfig(config: AppConfig): AppConfig {
  return {
    ...config,
    anthropicApiKey: config.anthropicApiKey ? "__SET__" : "",
    openaiApiKey: config.openaiApiKey ? "__SET__" : "",
    deepseekApiKey: config.deepseekApiKey ? "__SET__" : "",
    ahrefsApiKey: config.ahrefsApiKey ? "__SET__" : "",
    openseoApiKey: config.openseoApiKey ? "__SET__" : "",
    magnificApiKey: config.magnificApiKey ? "__SET__" : "",
    wordpressSites: config.wordpressSites.map((s) => ({
      ...s,
      applicationPassword: s.applicationPassword ? "__SET__" : "",
    })),
    headlessSites: config.headlessSites.map((s) => ({
      ...s,
      token: s.token ? "__SET__" : "",
      headers: (s.headers ?? []).map((h) => ({ key: h.key, value: h.value ? "__SET__" : "" })),
    })),
    googleClientSecret: config.googleClientSecret ? "__SET__" : "",
    // Keep the connection status (email/connectedAt) visible; hide the token.
    google: config.google
      ? { ...config.google, refreshToken: config.google.refreshToken ? "__SET__" : "" }
      : undefined,
    gmailClientSecret: config.gmailClientSecret ? "__SET__" : "",
    gmail: config.gmail
      ? { ...config.gmail, refreshToken: config.gmail.refreshToken ? "__SET__" : "" }
      : undefined,
    knowledgeGit: config.knowledgeGit
      ? { ...config.knowledgeGit, token: config.knowledgeGit.token ? "__SET__" : "" }
      : undefined,
    knowledgeGitHub: config.knowledgeGitHub
      ? { ...config.knowledgeGitHub, token: config.knowledgeGitHub.token ? "__SET__" : "" }
      : undefined,
    // Last-5-chars hints so Settings can show which key is stored. Never the key.
    secretHints: {
      anthropicApiKey: secretHint(config.anthropicApiKey),
      openaiApiKey: secretHint(config.openaiApiKey),
      deepseekApiKey: secretHint(config.deepseekApiKey),
      ahrefsApiKey: secretHint(config.ahrefsApiKey),
      openseoApiKey: secretHint(config.openseoApiKey),
      magnificApiKey: secretHint(config.magnificApiKey),
      googleClientSecret: secretHint(config.googleClientSecret),
      gmailClientSecret: secretHint(config.gmailClientSecret),
    },
  };
}

/** Rehydrate the owner from the column for runs saved before ownerId existed. */
function hydrateRun(data: Run, userId: string | null): Run {
  return { ...data, ownerId: data.ownerId ?? userId ?? undefined };
}

/** A user's own runs, most recent first. Loads the FULL run blobs — use
 * listRunSummaries for list views, which is far lighter. */
export async function listRuns(userId: string): Promise<Run[]> {
  const res = await query<{ data: Run; user_id: string | null }>(
    "SELECT data, user_id FROM runs WHERE user_id = $1 ORDER BY created_at DESC",
    [userId],
  );
  return res.rows.map((r) => hydrateRun(r.data, r.user_id));
}

/**
 * Lightweight run rows for list views. Everything is projected out of the jsonb
 * in SQL so we never ship each run's full agent output (which can be hundreds of
 * KB) just to render a table — this was the dashboard's main slowness.
 */
export async function listRunSummaries(
  userId: string,
  opts: { track?: Track; limit?: number } = {},
): Promise<RunSummary[]> {
  const params: unknown[] = [userId];
  let where = "user_id = $1";
  if (opts.track) {
    params.push(opts.track);
    where += ` AND coalesce(data->'brief'->>'track', 'social') = $${params.length}`;
  }
  let limitSql = "";
  if (opts.limit) {
    params.push(opts.limit);
    limitSql = ` LIMIT $${params.length}`;
  }

  const res = await query<{
    id: string;
    created_at: Date;
    status: RunStatus;
    track: string | null;
    title: string | null;
    objective: string | null;
    platform: string | null;
    format: string | null;
    content_language: string | null;
    approved: boolean | null;
    done_steps: string;
    total_steps: number | null;
    published_link: string | null;
  }>(
    `SELECT
       id, created_at, status,
       data->'brief'->>'track'           AS track,
       data->'brief'->>'title'           AS title,
       data->'brief'->>'objective'       AS objective,
       data->'brief'->>'platform'        AS platform,
       data->'brief'->>'format'          AS format,
       data->'brief'->>'contentLanguage' AS content_language,
       (data->>'approvedByHuman')::boolean AS approved,
       coalesce(jsonb_array_length(data->'steps'), 0) AS total_steps,
       (SELECT count(*) FROM jsonb_array_elements(coalesce(data->'steps', '[]'::jsonb)) s
          WHERE s->>'status' = 'done') AS done_steps,
       data->'published'->>'link'        AS published_link
     FROM runs
     WHERE ${where}
     ORDER BY created_at DESC${limitSql}`,
    params,
  );

  return res.rows.map((r) => ({
    id: r.id,
    createdAt: new Date(r.created_at).toISOString(),
    status: r.status,
    track: (r.track ?? "social") as Track,
    title: r.title ?? "",
    objective: r.objective ?? "",
    platform: r.platform ?? "",
    format: r.format ?? "",
    contentLanguage: r.content_language ?? undefined,
    approvedByHuman: Boolean(r.approved),
    doneSteps: Number(r.done_steps),
    totalSteps: r.total_steps ?? 0,
    publishedLink: r.published_link ?? undefined,
  }));
}

/**
 * Fetch one run. When `userId` is given, returns null unless that user owns it —
 * this is the access-control gate for every run endpoint. Omit `userId` only for
 * trusted internal reads.
 */
export async function getRun(
  id: string,
  userId?: string,
): Promise<Run | null> {
  const res = await query<{ data: Run; user_id: string | null }>(
    "SELECT data, user_id FROM runs WHERE id = $1",
    [id],
  );
  const row = res.rows[0];
  if (!row) return null;
  const run = hydrateRun(row.data, row.user_id);
  if (userId && run.ownerId !== userId) return null;
  return run;
}

export async function saveRun(run: Run): Promise<Run> {
  run.updatedAt = new Date().toISOString();
  await query(
    `INSERT INTO runs (id, created_at, updated_at, status, data, user_id)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6)
     ON CONFLICT (id) DO UPDATE SET
       updated_at = EXCLUDED.updated_at,
       status = EXCLUDED.status,
       data = EXCLUDED.data,
       user_id = EXCLUDED.user_id`,
    [
      run.id,
      run.createdAt,
      run.updatedAt,
      run.status,
      JSON.stringify(run),
      run.ownerId ?? null,
    ],
  );
  return run;
}

export async function deleteRun(id: string, userId?: string): Promise<void> {
  if (userId) {
    await query("DELETE FROM runs WHERE id = $1 AND user_id = $2", [id, userId]);
  } else {
    await query("DELETE FROM runs WHERE id = $1", [id]);
  }
}

export function newRunId(): string {
  return `run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/* ── Brand learnings (performance loop) ──────────────────────────── */

export async function listBrandLearnings(
  ownerId: string,
  brandProfileId: string,
  limit = 20,
): Promise<BrandLearning[]> {
  const res = await query<{ data: BrandLearning }>(
    `SELECT data FROM brand_learnings
      WHERE owner_id = $1 AND brand_profile_id = $2
      ORDER BY created_at DESC LIMIT $3`,
    [ownerId, brandProfileId, limit],
  );
  return res.rows.map((r) => r.data);
}

export async function addBrandLearnings(learnings: BrandLearning[]): Promise<void> {
  for (const l of learnings) {
    await query(
      `INSERT INTO brand_learnings (id, owner_id, brand_profile_id, data, created_at)
         VALUES ($1, $2, $3, $4::jsonb, $5)
       ON CONFLICT (id) DO NOTHING`,
      [l.id, l.ownerId, l.brandProfileId, JSON.stringify(l), l.createdAt],
    );
  }
}

export function newLearningId(): string {
  return `lrn_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/* ── Brand documents (knowledge files) ───────────────────────────── */

export function newDocId(): string {
  return `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export async function addBrandDocument(doc: {
  id: string;
  ownerId: string;
  brandProfileId: string;
  name: string;
  kind: string;
  chars: number;
  text: string;
}): Promise<void> {
  await query(
    `INSERT INTO brand_documents (id, owner_id, brand_profile_id, name, kind, chars, text)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [doc.id, doc.ownerId, doc.brandProfileId, doc.name, doc.kind, doc.chars, doc.text],
  );
}

/** Document metadata only (no text) — for the Settings list. */
export async function listBrandDocumentsMeta(
  ownerId: string,
  brandProfileId: string,
): Promise<BrandDocument[]> {
  const res = await query<{ id: string; name: string; kind: string; chars: number }>(
    `SELECT id, name, kind, chars FROM brand_documents
      WHERE owner_id = $1 AND brand_profile_id = $2 ORDER BY created_at ASC`,
    [ownerId, brandProfileId],
  );
  return res.rows.map((r) => ({ id: r.id, name: r.name, kind: r.kind, chars: r.chars }));
}

/** Full documents (with text) — for injecting into a run's brand context. */
export async function getBrandDocuments(
  ownerId: string,
  brandProfileId: string,
): Promise<BrandDocument[]> {
  const res = await query<{
    id: string;
    name: string;
    kind: string;
    chars: number;
    text: string;
  }>(
    `SELECT id, name, kind, chars, text FROM brand_documents
      WHERE owner_id = $1 AND brand_profile_id = $2 ORDER BY created_at ASC`,
    [ownerId, brandProfileId],
  );
  return res.rows.map((r) => ({
    id: r.id,
    name: r.name,
    kind: r.kind,
    chars: r.chars,
    text: r.text,
  }));
}

export async function deleteBrandDocument(ownerId: string, id: string): Promise<void> {
  await query("DELETE FROM brand_documents WHERE id = $1 AND owner_id = $2", [id, ownerId]);
}

/** A brand snapshot with its document texts loaded — used when creating runs. */
export async function resolveBrandWithDocs(
  config: AppConfig,
  userId: string,
  brandProfileId: string | undefined,
): Promise<BrandProfile> {
  const brand = resolveBrand(config, brandProfileId);
  try {
    const documents = await getBrandDocuments(userId, brand.id);
    return documents.length ? { ...brand, documents } : brand;
  } catch {
    return brand;
  }
}

/** Failed autopilot runs whose retry time has arrived. */
export async function dueForRetryRuns(now: Date = new Date()): Promise<Run[]> {
  const res = await query<{ data: Run; user_id: string | null }>(
    `SELECT data, user_id FROM runs
      WHERE status = 'failed'
        AND data->'retry'->>'at' IS NOT NULL
        AND (data->'retry'->>'at')::timestamptz <= $1
      ORDER BY (data->'retry'->>'at')::timestamptz ASC
      LIMIT 10`,
    [now.toISOString()],
  );
  return res.rows.map((r) => hydrateRun(r.data, r.user_id));
}

/** Atomically claim a failed run for retry (clear its retry.at) so two ticks
 * cannot retry it at once. Returns true if this caller won. */
export async function claimRunForRetry(id: string): Promise<boolean> {
  const res = await query(
    `UPDATE runs
        SET data = data #- '{retry,at}'
      WHERE id = $1 AND status = 'failed' AND data->'retry'->>'at' IS NOT NULL`,
    [id],
  );
  return (res.rowCount ?? 0) > 0;
}

/** Autopilot runs due for a scheduled performance check. */
export async function dueForPerfCheckRuns(now: Date = new Date()): Promise<Run[]> {
  const res = await query<{ data: Run; user_id: string | null }>(
    `SELECT data, user_id FROM runs
      WHERE data->'monitoring'->>'nextCheckAt' IS NOT NULL
        AND (data->'monitoring'->>'nextCheckAt')::timestamptz <= $1
        AND COALESCE((data->'monitoring'->>'done')::boolean, false) = false
        AND data->'published'->>'link' IS NOT NULL
      ORDER BY (data->'monitoring'->>'nextCheckAt')::timestamptz ASC
      LIMIT 20`,
    [now.toISOString()],
  );
  return res.rows.map((r) => hydrateRun(r.data, r.user_id));
}

/** Autopilot runs whose review window has elapsed and are ready to auto-publish. */
export async function dueForPublishRuns(now: Date = new Date()): Promise<Run[]> {
  const res = await query<{ data: Run; user_id: string | null }>(
    `SELECT data, user_id FROM runs
      WHERE data->>'reviewStatus' = 'pending'
        AND data->>'publishAfter' IS NOT NULL
        AND (data->>'publishAfter')::timestamptz <= $1
      ORDER BY (data->>'publishAfter')::timestamptz ASC
      LIMIT 20`,
    [now.toISOString()],
  );
  return res.rows.map((r) => hydrateRun(r.data, r.user_id));
}

/**
 * Atomically claim a pending run for publishing (flip reviewStatus
 * pending → publishing) so two scheduler ticks cannot publish it twice. Returns
 * true if this caller won the claim.
 */
export async function claimRunForPublish(id: string): Promise<boolean> {
  const res = await query(
    `UPDATE runs
        SET data = jsonb_set(data, '{reviewStatus}', '"publishing"'::jsonb),
            updated_at = now()
      WHERE id = $1 AND data->>'reviewStatus' = 'pending'`,
    [id],
  );
  return (res.rowCount ?? 0) > 0;
}

/**
 * Recover runs stranded in reviewStatus='publishing'. claimRunForPublish flips
 * a run to 'publishing' (stamping updated_at); if the process dies mid-publish,
 * or the kill switch flips between the tick's top-of-loop check and
 * publishPrepared's own check, the run can be left 'publishing' — invisible to
 * BOTH dueForPublishRuns ('pending') and dueForRetryRuns ('failed'), so the post
 * is silently lost and never retried. This resets any run that has sat in
 * 'publishing' longer than the stale window back to 'pending' so the publish
 * loop re-selects it. Re-publishing is idempotent (findPostBySlug adopts an
 * already-created post), so a reclaim never duplicates. Returns the count reset.
 */
export async function reclaimStalePublishingRuns(
  now: Date = new Date(),
  staleMinutes = 15,
): Promise<number> {
  const cutoff = new Date(now.getTime() - staleMinutes * 60 * 1000).toISOString();
  const res = await query(
    `UPDATE runs
        SET data = jsonb_set(data, '{reviewStatus}', '"pending"'::jsonb),
            updated_at = now()
      WHERE data->>'reviewStatus' = 'publishing'
        AND updated_at < $1`,
    [cutoff],
  );
  return res.rowCount ?? 0;
}

/**
 * Cancel every still-queued run for an owner — those in reviewStatus 'pending'
 * (waiting to auto-publish) or 'publishing' (claimed) that have NOT gone live
 * yet. Flips them to 'cancelled' so the publish loop stops selecting them. Used
 * to neutralize a leftover backlog (e.g. pre-fix prepared runs that would
 * otherwise keep publishing on their baked-in dates) and from the plan reset.
 * Never touches an already-published run (guarded on a null published link).
 * Returns the number cancelled.
 */
export async function cancelPendingRuns(ownerId: string): Promise<number> {
  const res = await query(
    `UPDATE runs
        SET data = jsonb_set(data, '{reviewStatus}', '"cancelled"'::jsonb),
            updated_at = now()
      WHERE user_id = $1
        AND data->>'reviewStatus' IN ('pending', 'publishing')
        AND (data->'published'->>'link') IS NULL`,
    [ownerId],
  );
  return res.rowCount ?? 0;
}

/* ── Autopilot schedules ─────────────────────────────────────────── */

export function newScheduleId(): string {
  return `sch_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** A user's schedules, newest first. */
export async function listSchedules(userId: string): Promise<Schedule[]> {
  const res = await query<{ data: Schedule }>(
    "SELECT data FROM schedules WHERE owner_id = $1 ORDER BY created_at DESC",
    [userId],
  );
  return res.rows.map((r) => r.data);
}

/**
 * Fetch one schedule. When `userId` is given, returns null unless that user
 * owns it — the access-control gate for the schedule endpoints. Omit `userId`
 * only for trusted internal reads (the scheduler tick).
 */
export async function getSchedule(
  id: string,
  userId?: string,
): Promise<Schedule | null> {
  const res = await query<{ data: Schedule }>(
    "SELECT data FROM schedules WHERE id = $1",
    [id],
  );
  const row = res.rows[0];
  if (!row) return null;
  if (userId && row.data.ownerId !== userId) return null;
  return row.data;
}

export async function saveSchedule(schedule: Schedule): Promise<Schedule> {
  schedule.updatedAt = new Date().toISOString();
  await query(
    `INSERT INTO schedules (id, owner_id, enabled, next_run_at, created_at, updated_at, data)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
     ON CONFLICT (id) DO UPDATE SET
       enabled = EXCLUDED.enabled,
       next_run_at = EXCLUDED.next_run_at,
       updated_at = EXCLUDED.updated_at,
       data = EXCLUDED.data`,
    [
      schedule.id,
      schedule.ownerId,
      schedule.enabled,
      schedule.nextRunAt ?? null,
      schedule.createdAt,
      schedule.updatedAt,
      JSON.stringify(schedule),
    ],
  );
  return schedule;
}

export async function deleteSchedule(id: string, userId?: string): Promise<void> {
  if (userId) {
    await query("DELETE FROM schedules WHERE id = $1 AND owner_id = $2", [id, userId]);
  } else {
    await query("DELETE FROM schedules WHERE id = $1", [id]);
  }
}

/**
 * Every enabled schedule that is due to fire, across all users. Used by the
 * secured scheduler tick. `nextRunAt` is a plain column so this stays a cheap
 * indexed lookup rather than scanning the JSON.
 */
export async function dueSchedules(now: Date = new Date()): Promise<Schedule[]> {
  const res = await query<{ data: Schedule }>(
    `SELECT data FROM schedules
      WHERE enabled = true
        AND next_run_at IS NOT NULL
        AND next_run_at <= $1
      ORDER BY next_run_at ASC`,
    [now.toISOString()],
  );
  return res.rows.map((r) => r.data);
}

/**
 * Atomically claim a schedule for this tick: only succeeds if the row still has
 * the `next_run_at` we saw, and pushes it 15 minutes out so a second tick (or a
 * second replica) cannot pick up the same job while it runs. Returns false if
 * someone else already claimed it.
 */
export async function claimSchedule(
  schedule: Schedule,
): Promise<boolean> {
  // The lease must outlast a full autopilot run (research + image gen + publish
  // + reverse links), which runs synchronously before runSchedule writes the
  // real next_run_at. A 15-min lease was shorter than a slow run, so a later
  // tick could re-claim the same schedule and fire the SAME keyword twice →
  // duplicate post. 60 min comfortably exceeds a normal run; a hard crash (the
  // only case that doesn't reschedule) just delays the next fire by the lease.
  const lease = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const res = await query(
    `UPDATE schedules SET next_run_at = $1
      WHERE id = $2 AND next_run_at IS NOT DISTINCT FROM $3 AND enabled = true`,
    [lease, schedule.id, schedule.nextRunAt ?? null],
  );
  return (res.rowCount ?? 0) > 0;
}

/* ── Monthly content-plan schedules (one per owner+product) ──────────── */

export async function getPlanSchedule(
  ownerId: string,
  product: string,
): Promise<PlanSchedule | null> {
  const res = await query<{ data: PlanSchedule }>(
    "SELECT data FROM plan_schedules WHERE owner_id = $1 AND product = $2",
    [ownerId, product],
  );
  return res.rows[0]?.data ?? null;
}

export async function listPlanSchedules(ownerId: string): Promise<PlanSchedule[]> {
  const res = await query<{ data: PlanSchedule }>(
    "SELECT data FROM plan_schedules WHERE owner_id = $1 ORDER BY product ASC",
    [ownerId],
  );
  return res.rows.map((r) => r.data);
}

export async function savePlanSchedule(ps: PlanSchedule): Promise<PlanSchedule> {
  ps.updatedAt = new Date().toISOString();
  await query(
    `INSERT INTO plan_schedules (id, owner_id, product, enabled, next_run_at, created_at, updated_at, data)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
     ON CONFLICT (owner_id, product) DO UPDATE SET
       enabled = EXCLUDED.enabled,
       next_run_at = EXCLUDED.next_run_at,
       updated_at = EXCLUDED.updated_at,
       data = EXCLUDED.data`,
    [
      ps.id,
      ps.ownerId,
      ps.product,
      ps.enabled,
      ps.nextRunAt ?? null,
      ps.createdAt ?? new Date().toISOString(),
      ps.updatedAt,
      JSON.stringify(ps),
    ],
  );
  return ps;
}

/** Enabled monthly plan schedules that are due, across all users. */
export async function duePlanSchedules(now: Date = new Date()): Promise<PlanSchedule[]> {
  const res = await query<{ data: PlanSchedule }>(
    `SELECT data FROM plan_schedules
      WHERE enabled = true
        AND next_run_at IS NOT NULL
        AND next_run_at <= $1
      ORDER BY next_run_at ASC`,
    [now.toISOString()],
  );
  return res.rows.map((r) => r.data);
}

/** Atomically claim a monthly plan schedule for this tick (30-min lease). */
export async function claimPlanSchedule(ps: PlanSchedule): Promise<boolean> {
  const lease = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  const res = await query(
    `UPDATE plan_schedules SET next_run_at = $1
      WHERE id = $2 AND next_run_at IS NOT DISTINCT FROM $3 AND enabled = true`,
    [lease, ps.id, ps.nextRunAt ?? null],
  );
  return (res.rowCount ?? 0) > 0;
}

/* ── Content graph (Phase 2) ─────────────────────────────────────── */

export async function getGraphPages(
  ownerId: string,
  siteId: string,
): Promise<GraphPage[]> {
  const res = await query<{ data: GraphPage }>(
    "SELECT data FROM content_graph WHERE owner_id = $1 AND site_id = $2",
    [ownerId, siteId],
  );
  return res.rows.map((r) => r.data);
}

/** Replaces the whole graph for one site atomically (sync overwrites stale rows). */
export async function replaceGraphPages(
  ownerId: string,
  siteId: string,
  pages: GraphPage[],
): Promise<void> {
  await withClient(async (client) => {
    await client.query("BEGIN");
    try {
      await client.query(
        "DELETE FROM content_graph WHERE owner_id = $1 AND site_id = $2",
        [ownerId, siteId],
      );
      for (const p of pages) {
        await client.query(
          `INSERT INTO content_graph (id, owner_id, site_id, data, updated_at)
           VALUES ($1,$2,$3,$4::jsonb,now())`,
          [p.id, ownerId, siteId, JSON.stringify(p)],
        );
      }
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    }
  });
}

export async function getGraphMeta(
  ownerId: string,
  siteId: string,
): Promise<GraphMeta | null> {
  const res = await query<{ data: GraphMeta }>(
    "SELECT data FROM content_graph_meta WHERE id = $1",
    [`${ownerId}:${siteId}`],
  );
  return res.rows[0]?.data ?? null;
}

export async function saveGraphMeta(meta: GraphMeta): Promise<void> {
  await query(
    `INSERT INTO content_graph_meta (id, owner_id, site_id, last_synced_at, page_count, status, data)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)
     ON CONFLICT (id) DO UPDATE SET
       last_synced_at = EXCLUDED.last_synced_at,
       page_count = EXCLUDED.page_count,
       status = EXCLUDED.status,
       data = EXCLUDED.data`,
    [
      `${meta.ownerId}:${meta.siteId}`,
      meta.ownerId,
      meta.siteId,
      meta.lastSyncedAt ?? null,
      meta.pageCount,
      meta.status ?? null,
      JSON.stringify(meta),
    ],
  );
}
