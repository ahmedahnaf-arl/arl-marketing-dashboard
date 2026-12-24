import { Pool } from "pg";
import type { PoolClient, QueryResult, QueryResultRow } from "pg";

/**
 * PostgreSQL access layer. The app's data (config, users, runs) lives here
 * instead of JSON files, so pods stay stateless — no persistent volume, no
 * data lost on redeploy, and replicas can scale past one.
 *
 * Connection string comes from DATABASE_URL. On a managed host (Azure, etc.)
 * TLS is required; we enable it for any non-localhost target unless
 * DATABASE_SSL=disable is set.
 */

function sslConfig(connectionString: string): false | { rejectUnauthorized: boolean } {
  if (process.env.DATABASE_SSL === "disable") return false;
  if (/@(localhost|127\.0\.0\.1)[:/]/.test(connectionString)) return false;
  // Encrypt in transit; skip CA verification (managed hosts use their own CA).
  return { rejectUnauthorized: false };
}

// Reuse one pool across hot reloads in dev; create once in production.
const globalForPg = globalThis as unknown as { __bpPool?: Pool };

function getPool(): Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL is not set — the app cannot reach PostgreSQL. Add it to .env.local (or the deployment env).",
    );
  }
  if (globalForPg.__bpPool) return globalForPg.__bpPool;

  const pool = new Pool({
    connectionString,
    ssl: sslConfig(connectionString),
    max: 8,
    idleTimeoutMillis: 30_000,
  });
  globalForPg.__bpPool = pool;
  return pool;
}

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS app_config (
  id text PRIMARY KEY,
  data jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id text PRIMARY KEY,
  username text NOT NULL,
  salt text NOT NULL,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_idx ON users (lower(username));

-- Multi-user columns. Adding a NOT NULL column with a DEFAULT backfills every
-- existing row, so current accounts become approved 'user's; new signups set
-- status='pending' explicitly. Idempotent — safe to run on every boot.
ALTER TABLE users ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'user';
ALTER TABLE users ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'approved';
ALTER TABLE users ADD COLUMN IF NOT EXISTS email text;
-- Google Sign-In: a user linked to a Google account has a google_id and no
-- password (salt/password_hash stay empty). Unique so one Google account = one user.
ALTER TABLE users ADD COLUMN IF NOT EXISTS google_id text;
CREATE UNIQUE INDEX IF NOT EXISTS users_google_id_idx ON users (google_id) WHERE google_id IS NOT NULL;

-- Bootstrap: if no super admin exists yet, promote the earliest account (the
-- originally seeded user). Once one exists this is a no-op.
UPDATE users SET role = 'super_admin'
 WHERE id = (SELECT id FROM users ORDER BY created_at ASC LIMIT 1)
   AND NOT EXISTS (SELECT 1 FROM users WHERE role = 'super_admin');

-- Per-user config migration: adopt the old shared 'singleton' config as the
-- first super admin's personal config, so the original operator keeps their
-- keys/brands/agents. New users get fresh defaults. No-op once done.
INSERT INTO app_config (id, data, updated_at)
SELECT (SELECT id FROM users WHERE role = 'super_admin' ORDER BY created_at ASC LIMIT 1),
       data, now()
FROM app_config
WHERE id = 'singleton'
  AND EXISTS (SELECT 1 FROM users WHERE role = 'super_admin')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS runs (
  id text PRIMARY KEY,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  status text NOT NULL,
  data jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS runs_created_at_idx ON runs (created_at DESC);

-- Per-user runs: each run is private to its owner. Existing runs are backfilled
-- to the first super admin so history is not orphaned. Idempotent.
ALTER TABLE runs ADD COLUMN IF NOT EXISTS user_id text;
UPDATE runs SET user_id =
  (SELECT id FROM users WHERE role = 'super_admin' ORDER BY created_at ASC LIMIT 1)
 WHERE user_id IS NULL
   AND EXISTS (SELECT 1 FROM users WHERE role = 'super_admin');
CREATE INDEX IF NOT EXISTS runs_user_id_idx ON runs (user_id, created_at DESC);

-- Published-posts panel (/logs): filter by owner + has-published-link, order/range
-- by published.createdAt (ISO-UTC text, so lexically == chronologically). Partial +
-- expression index so this is an index scan instead of a full blob-pulling seq scan.
CREATE INDEX IF NOT EXISTS runs_published_idx
  ON runs (user_id, (data->'published'->>'createdAt') DESC)
  WHERE data->'published'->>'link' IS NOT NULL;

-- API keys for programmatic access (the MCP server). One user can hold several.
-- Only the SHA-256 hash of the token is stored; the plaintext is shown once.
CREATE TABLE IF NOT EXISTS api_keys (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  token_hash text NOT NULL,
  label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);
CREATE INDEX IF NOT EXISTS api_keys_token_hash_idx ON api_keys (token_hash);
CREATE INDEX IF NOT EXISTS api_keys_user_id_idx ON api_keys (user_id);

-- OAuth 2.1 for the remote MCP endpoint. Clients register dynamically; auth
-- codes are short-lived and single-use. Access/refresh tokens are signed (no
-- storage). Lets claude.ai / Claude Desktop connect as an OAuth resource.
CREATE TABLE IF NOT EXISTS oauth_clients (
  id text PRIMARY KEY,
  client_name text,
  redirect_uris jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS oauth_codes (
  code text PRIMARY KEY,
  client_id text NOT NULL,
  user_id text NOT NULL,
  redirect_uri text NOT NULL,
  code_challenge text,
  expires_at timestamptz NOT NULL
);

-- Autopilot schedules: fully-automated SEO runs that fire on a cadence even
-- with no browser open. next_run_at is a plain indexed column so the secured
-- tick endpoint can find due jobs cheaply and claim them atomically.
CREATE TABLE IF NOT EXISTS schedules (
  id text PRIMARY KEY,
  owner_id text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  next_run_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  data jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS schedules_owner_idx ON schedules (owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS schedules_due_idx ON schedules (next_run_at) WHERE enabled = true;

-- Content graph (Phase 2): one row per published post/page on a connected site,
-- with its outbound internal links and an embedding vector (stored as a JSON
-- float array so no pgvector extension is required — a few hundred rows are
-- ranked in Node). Powers semantic reverse-linking, cannibalization checks and
-- the internal-link health dashboard.
CREATE TABLE IF NOT EXISTS content_graph (
  id text PRIMARY KEY,
  owner_id text NOT NULL,
  site_id text NOT NULL,
  data jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS content_graph_site_idx ON content_graph (owner_id, site_id);

-- Per-(user, site) sync metadata + a cached health snapshot for the dashboard.
CREATE TABLE IF NOT EXISTS content_graph_meta (
  id text PRIMARY KEY,
  owner_id text NOT NULL,
  site_id text NOT NULL,
  last_synced_at timestamptz,
  page_count integer NOT NULL DEFAULT 0,
  status text,
  data jsonb
);

-- Brand learnings (Phase 2 loop): distilled lessons from published posts'
-- performance, applied to future posts of the same brand.
CREATE TABLE IF NOT EXISTS brand_learnings (
  id text PRIMARY KEY,
  owner_id text NOT NULL,
  brand_profile_id text NOT NULL,
  data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS brand_learnings_idx ON brand_learnings (owner_id, brand_profile_id, created_at DESC);

-- Brand knowledge files: extracted text lives here (not in the config blob, which
-- would make config huge and slow/failing to save). Config keeps only metadata;
-- run snapshots load the text from here.
CREATE TABLE IF NOT EXISTS brand_documents (
  id text PRIMARY KEY,
  owner_id text NOT NULL,
  brand_profile_id text NOT NULL,
  name text NOT NULL,
  kind text,
  chars integer NOT NULL DEFAULT 0,
  text text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS brand_documents_idx ON brand_documents (owner_id, brand_profile_id, created_at);

-- Activity log for the /logs panel: everything BrandPilot does, per user.
-- Pruned to ~90 days by the scheduler tick.
CREATE TABLE IF NOT EXISTS activity_log (
  id text PRIMARY KEY,
  owner_id text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  level text NOT NULL,
  category text NOT NULL,
  message text NOT NULL,
  run_id text,
  link text,
  meta jsonb
);
CREATE INDEX IF NOT EXISTS activity_log_owner_idx ON activity_log (owner_id, at DESC);
CREATE INDEX IF NOT EXISTS activity_log_category_idx ON activity_log (owner_id, category, at DESC);
CREATE INDEX IF NOT EXISTS activity_log_at_idx ON activity_log (at);

-- Daily email report bookkeeping: one row per (user, report date). The primary
-- key is the send lock — a second tick or replica cannot send the same day twice.
CREATE TABLE IF NOT EXISTS email_digests (
  owner_id text NOT NULL,
  digest_date text NOT NULL,
  status text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  sent_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  data jsonb,
  PRIMARY KEY (owner_id, digest_date)
);

-- Knowledge base: a folder of markdown "knowledge units" (frontmatter + body)
-- ingested per user. Content is scoped by product for one-line generation
-- ("write a blog about Managerium"). embedding is a JSON float array (no pgvector
-- needed — a few hundred rows rank fine in Node), null when no OpenAI key.
CREATE TABLE IF NOT EXISTS knowledge_units (
  id text PRIMARY KEY,
  owner_id text NOT NULL,
  path text NOT NULL,
  folder text,
  product text,
  domain text,
  confidence text,
  confidentiality text,
  title text,
  body text NOT NULL,
  word_count integer NOT NULL DEFAULT 0,
  embedding jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS knowledge_units_owner_idx ON knowledge_units (owner_id);
CREATE INDEX IF NOT EXISTS knowledge_units_product_idx ON knowledge_units (owner_id, product);

-- One row per user: metadata about their last knowledge-base upload.
CREATE TABLE IF NOT EXISTS knowledge_meta (
  owner_id text PRIMARY KEY,
  source_name text,
  unit_count integer NOT NULL DEFAULT 0,
  embedded boolean NOT NULL DEFAULT false,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);

-- KB-grounded content plans: a de-duplicated calendar of unique blogs per product.
CREATE TABLE IF NOT EXISTS content_plans (
  id text PRIMARY KEY,
  owner_id text NOT NULL,
  product text NOT NULL,
  title text,
  start_date text,
  cadence_per_week integer NOT NULL DEFAULT 3,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS content_plans_owner_idx ON content_plans (owner_id, created_at DESC);

-- One blog per plan item. embedding (title+angle) powers repeat detection: a new
-- plan is checked against every prior item, plus published posts and past runs.
CREATE TABLE IF NOT EXISTS content_plan_items (
  id text PRIMARY KEY,
  plan_id text NOT NULL,
  owner_id text NOT NULL,
  product text NOT NULL,
  scheduled_date text,
  position integer NOT NULL DEFAULT 0,
  blog_type text,
  title text NOT NULL,
  keyword text,
  angle text,
  rationale text,
  status text NOT NULL DEFAULT 'planned',
  run_id text,
  embedding jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS content_plan_items_plan_idx ON content_plan_items (plan_id, position);
CREATE INDEX IF NOT EXISTS content_plan_items_owner_idx ON content_plan_items (owner_id, product);
ALTER TABLE content_plan_items ADD COLUMN IF NOT EXISTS intent text;

-- Which source a knowledge unit came from: 'zip' | 'gitlab' | 'github'. Lets the
-- three sources coexist (merge) and each re-ingest replace only its own units.
ALTER TABLE knowledge_units ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'zip';
CREATE INDEX IF NOT EXISTS knowledge_units_source_idx ON knowledge_units (owner_id, source);
-- One-time backfill: pre-migration corpora were a single full-replace, so every
-- unit defaulted to 'zip'. If the last ingest was actually a git pull, retag them
-- so a future git re-ingest replaces its own units instead of doubling. Guarded
-- to run once per owner (only while all units still share the default 'zip').
UPDATE knowledge_units ku SET source = CASE
    WHEN km.source_name LIKE 'github:%' THEN 'github'
    ELSE 'gitlab' END
  FROM knowledge_meta km
 WHERE km.owner_id = ku.owner_id
   AND (km.source_name LIKE 'gitlab:%' OR km.source_name LIKE 'github:%')
   AND NOT EXISTS (
     SELECT 1 FROM knowledge_units k2 WHERE k2.owner_id = ku.owner_id AND k2.source <> 'zip'
   );
-- Monthly SEO content engine: deny status + auto-publish linkage.
ALTER TABLE content_plan_items ADD COLUMN IF NOT EXISTS scheduled_time text;   -- "HH:MM" publish time
ALTER TABLE content_plan_items ADD COLUMN IF NOT EXISTS publish_status text;   -- null|'scheduled'|'published'|'failed'
ALTER TABLE content_plan_items ADD COLUMN IF NOT EXISTS denied_at timestamptz; -- status text also takes 'denied'
-- Approval workflow: a topic is proposed ('planned'), then explicitly or
-- auto-approved ('approved', eligible for the batch writer), or rejected
-- ('denied', with rejected_at). approved items get written → 'written'.
ALTER TABLE content_plan_items ADD COLUMN IF NOT EXISTS approved_at timestamptz;
ALTER TABLE content_plan_items ADD COLUMN IF NOT EXISTS rejected_at timestamptz;

-- Per-product competitor store (hybrid: web-discovered + KB-extracted + manual).
CREATE TABLE IF NOT EXISTS product_competitors (
  id text PRIMARY KEY,
  owner_id text NOT NULL,
  product text NOT NULL,
  name text NOT NULL,
  url text,
  source text NOT NULL DEFAULT 'manual',   -- 'manual' | 'discovered' | 'kb'
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS product_competitors_idx ON product_competitors (owner_id, product);
CREATE UNIQUE INDEX IF NOT EXISTS product_competitors_uniq
  ON product_competitors (owner_id, product, lower(name));

-- Monthly content-plan schedule (one row per owner+product). Same next_run_at +
-- claim concurrency pattern as the autopilot schedules table.
CREATE TABLE IF NOT EXISTS plan_schedules (
  id text PRIMARY KEY,
  owner_id text NOT NULL,
  product text NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  next_run_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  data jsonb NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS plan_schedules_uniq ON plan_schedules (owner_id, product);
CREATE INDEX IF NOT EXISTS plan_schedules_due_idx ON plan_schedules (next_run_at) WHERE enabled = true;

-- Knowledge-base chat: RAG conversations grounded only in the user's KB.
CREATE TABLE IF NOT EXISTS kb_chat_threads (
  id text PRIMARY KEY,
  owner_id text NOT NULL,
  title text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS kb_chat_threads_owner_idx ON kb_chat_threads (owner_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS kb_chat_messages (
  id text PRIMARY KEY,
  thread_id text NOT NULL,
  owner_id text NOT NULL,
  role text NOT NULL,
  content text NOT NULL,
  sources jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS kb_chat_messages_thread_idx ON kb_chat_messages (thread_id, created_at ASC);
`;

// Run the idempotent schema once per process, guarded so concurrent callers
// share a single in-flight promise.
let schemaReady: Promise<void> | null = null;
function ensureSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = getPool()
      .query(SCHEMA_SQL)
      .then(() => undefined)
      .catch((err) => {
        // Let the next call retry rather than caching a failure.
        schemaReady = null;
        throw err;
      });
  }
  return schemaReady;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[],
): Promise<QueryResult<T>> {
  await ensureSchema();
  return getPool().query<T>(text, params);
}

/** For the rare multi-statement transaction. */
export async function withClient<T>(
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}
