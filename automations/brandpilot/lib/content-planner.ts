import { listPublishedPosts } from "./activity";
import { buildPendingPublish, cancelAutopilot, publishPrepared } from "./autopilot";
import { query } from "./db";
import { extractArticle, resolveDeliverable } from "./deliverable";
import { cosineSimilarity, embedTexts } from "./embeddings";
import {
  clusterTopics,
  competitorBlock,
  discoverCompetitors,
  researchAngles,
  suggestBlogCount,
  type ContentAngle,
} from "./content-research";
import { buildKnowledgeBlock, effectiveConfig, runKnowledgeGeneration, selectUnits } from "./knowledge";
import { executeStep } from "./pipeline";
import { runAgent } from "./providers";
import { getRun, listRunSummaries, resolveWordPressSite, saveRun } from "./store";
import { addDays, ymdString, zonedTimeToUtc, type Ymd } from "./timezone";
import type {
  AgentConfig,
  AppConfig,
  BlogIntent,
  ContentLanguage,
  ContentPlan,
  ContentPlanItem,
} from "./types";

const INTENTS: BlogIntent[] = ["informational", "commercial", "navigational", "transactional"];
function asIntent(v: unknown): BlogIntent | undefined {
  const s = String(v ?? "").toLowerCase().trim();
  return (INTENTS as string[]).includes(s) ? (s as BlogIntent) : undefined;
}

/**
 * The Content Planner: a performance-marketer agent that reads the knowledge
 * base for one product and proposes a calendar of NEW blogs. A de-duplication
 * loop guarantees nothing repeats — every candidate is checked (semantically
 * when embeddings are available, else lexically) against prior plan items,
 * already-published posts and past generated runs, and near-duplicates are
 * rejected and re-generated until the requested count of unique blogs is met.
 */

const BLOG_TYPES = [
  "How-to guide",
  "Listicle",
  "Comparison",
  "Deep-dive guide",
  "Problem/solution",
  "Product education",
  "Industry trend / thought leadership",
  "Checklist / template",
];

/** Cosine threshold above which two blog topics count as the same. */
const DUP_THRESHOLD = 0.84;
/** Lexical similarity threshold (fallback when there are no embeddings). Kept
 * fairly low because the lexical path can't see synonyms; embeddings (the default
 * when an OpenAI key is set) are the real repeat guard. */
const LEX_THRESHOLD = 0.66;
const MAX_ROUNDS = 3;

/** Generic content words that inflate title similarity without meaning much. */
const STOPWORDS = new Set([
  "guide", "module", "modules", "overview", "blog", "how", "what", "why", "best",
  "top", "ways", "complete", "ultimate", "introduction", "intro", "using", "use",
  "your", "you", "the", "for", "and", "with", "tips", "step", "steps", "into",
  "beginner", "beginners", "guide", "everything", "know", "about", "explained",
]);

function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Strongest available model for planning (no web — it's KB-grounded). */
function plannerConfig(config: AppConfig): AgentConfig {
  const pick = config.openaiApiKey
    ? { provider: "openai" as const, model: "gpt-5.5" }
    : config.anthropicApiKey
      ? { provider: "anthropic" as const, model: "claude-opus-4-8" }
      : { provider: "deepseek" as const, model: "deepseek-chat" };
  return { ...pick, effort: "high", webSearch: false, extraInstructions: "" };
}

function plannerKey(config: AppConfig, c: AgentConfig): string {
  return c.provider === "openai"
    ? config.openaiApiKey
    : c.provider === "anthropic"
      ? config.anthropicApiKey
      : config.deepseekApiKey;
}

/* ── Existing topics (what must never be repeated) ────────────────────── */

interface Topic {
  title: string;
  source: "published" | "run" | "plan";
  embedding?: number[];
}

async function existingTopics(ownerId: string, product: string): Promise<Topic[]> {
  const topics: Topic[] = [];

  // Already-published posts (BrandPilot-published + crawled WordPress graph).
  try {
    for (const p of await listPublishedPosts(ownerId, { limit: 1000 })) {
      topics.push({ title: p.title, source: "published" });
    }
  } catch {
    /* none */
  }
  try {
    const g = await query<{ title: string | null }>(
      "SELECT data->>'title' AS title FROM content_graph WHERE owner_id = $1",
      [ownerId],
    );
    for (const r of g.rows) if (r.title) topics.push({ title: r.title, source: "published" });
  } catch {
    /* no graph */
  }

  // Past generated runs (any track).
  try {
    for (const r of await listRunSummaries(ownerId)) {
      if (r.title) topics.push({ title: r.title, source: "run" });
    }
  } catch {
    /* none */
  }

  // Prior plan items for this product that represent a real decision: WRITTEN
  // (actual content, must not be repeated) or DENIED (the user rejected it, must
  // not resurface). Still-'planned'/'approved' items from old, un-acted plans are
  // deliberately NOT counted — otherwise a few stale draft plans saturate the
  // topic space and every new generation returns "0 unique blogs".
  try {
    const res = await query<{ title: string; embedding: number[] | null }>(
      "SELECT title, embedding FROM content_plan_items WHERE owner_id = $1 AND product = $2 AND status IN ('written','denied')",
      [ownerId, product],
    );
    for (const r of res.rows) {
      topics.push({ title: r.title, source: "plan", embedding: r.embedding ?? undefined });
    }
  } catch {
    /* none */
  }

  // De-dupe the registry itself by exact title.
  const seen = new Set<string>();
  return topics.filter((t) => {
    const k = t.title.trim().toLowerCase();
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/* ── Similarity ──────────────────────────────────────────────────────── */

function normalizeWords(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2),
  );
}

/** Meaningful title words: drop generic stopwords and the product's own name so
 * "Managerium CRM guide" vs "Managerium inventory guide" don't read as the same. */
function contentWords(s: string, product: string): Set<string> {
  const prod = normalizeWords(product);
  return new Set(
    [...normalizeWords(s)].filter((w) => !STOPWORDS.has(w) && !prod.has(w)),
  );
}

/** Lexical similarity: the larger of Jaccard and containment (intersection over
 * the smaller set), so a reworded or subset title is still caught. */
function lexicalSim(a: string, b: string, product: string): number {
  const sa = contentWords(a, product);
  const sb = contentWords(b, product);
  if (!sa.size || !sb.size) return 0;
  let inter = 0;
  for (const w of sa) if (sb.has(w)) inter++;
  const jac = inter / (sa.size + sb.size - inter);
  const cont = inter / Math.min(sa.size, sb.size);
  return Math.max(jac, cont);
}

/* ── Candidate parsing ───────────────────────────────────────────────── */

interface Candidate {
  title: string;
  blogType: string;
  intent?: BlogIntent;
  keyword?: string;
  angle?: string;
  rationale?: string;
}

function parseCandidates(text: string): Candidate[] {
  let raw = text.trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
  if (fence) raw = fence[1].trim();
  const start = raw.indexOf("[");
  const end = raw.lastIndexOf("]");
  if (start !== -1 && end > start) raw = raw.slice(start, end + 1);
  let arr: unknown;
  try {
    arr = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(arr)) return [];
  return arr
    .map((o) => {
      const r = o as Record<string, unknown>;
      const title = String(r.title ?? r.headline ?? "").trim();
      if (!title) return null;
      return {
        title,
        blogType: String(r.blogType ?? r.type ?? "Blog").trim(),
        intent: asIntent(r.intent ?? r.searchIntent),
        keyword: r.targetKeyword ? String(r.targetKeyword).trim() : r.keyword ? String(r.keyword).trim() : undefined,
        angle: r.angle ? String(r.angle).trim() : undefined,
        rationale: r.rationale ? String(r.rationale).trim() : undefined,
      } as Candidate;
    })
    .filter((c): c is Candidate => Boolean(c));
}

/* ── Plan generation ─────────────────────────────────────────────────── */

export interface GeneratePlanInput {
  product: string;
  count: number;
  cadencePerWeek: number;
  startDate: string; // YYYY-MM-DD
  theme?: string;
  contentLanguage?: ContentLanguage;
  /** auto = let the agent suggest the blog count; manual = use `count`. */
  countMode?: "auto" | "manual";
  /** Run the multi-step GAP→AUDIENCE→ANGLE research + competitor discovery. */
  useResearch?: boolean;
  /** Let the research passes use live web search (competitor/gap discovery). */
  webResearch?: boolean;
}

const PLANNER_SYSTEM = `You are a senior performance marketer and SEO content strategist for a B2B software company.
You plan blog content that ranks and converts, grounded ONLY in the company knowledge base you are given.

You will receive: (1) the knowledge base for ONE product, (2) a list of blog topics that ALREADY EXIST and must NEVER be repeated — not even reworded, re-angled, or lightly spun, and (3) how many NEW blog ideas to produce.

Rules:
- Every idea must be genuinely NEW and distinct from the existing list AND from each other. No rephrasing an existing topic.
- Ground every idea in the knowledge base — real capabilities, modules, use cases, audiences. Do not invent features.
- This is PUBLIC marketing content: never propose blogs that would expose internal-only facts (defects, risks, security internals, legal, financials, client names, unreleased features).
- Mix search intents and blog types (${BLOG_TYPES.join(", ")}).
- Each idea has a clear target keyword/phrase, a specific angle, and a search intent (one of: ${INTENTS.join(", ")}).

Output STRICT JSON only — an array of objects, no prose, no code fence:
[{"title": "...", "blogType": "...", "intent": "informational|commercial|navigational|transactional", "targetKeyword": "...", "angle": "one sentence", "rationale": "why it wins, one sentence"}]`;

export async function generateContentPlan(
  ownerId: string,
  config: AppConfig,
  input: GeneratePlanInput,
): Promise<{ plan: ContentPlan; deduped: number }> {
  // Cap at 31 so a full daily-cadence month (31 days) is covered.
  let count = Math.min(Math.max(input.count, 1), 31);
  const units = await selectUnits(ownerId, config, input.product, input.theme, 22_000);
  if (!units.length) {
    throw new Error(
      `No publish-safe knowledge for "${input.product}". Upload the knowledge base first.`,
    );
  }
  const kbBlock = buildKnowledgeBlock(input.product, units);

  // Multi-step research: discover competitors, (optionally) suggest a count, and
  // derive differentiated angles that the topic clustering builds on. The KB
  // stays priority #1; competitors + web research only sharpen the angles.
  let angles: ContentAngle[] = [];
  if (input.useResearch) {
    const competitors = await discoverCompetitors(ownerId, config, input.product, kbBlock);
    const compBlock = competitorBlock(competitors);
    if (input.countMode === "auto") {
      count = (await suggestBlogCount(config, kbBlock, compBlock)).suggested;
    }
    angles = await researchAngles(config, input.product, kbBlock, compBlock);
  }

  const existing = await existingTopics(ownerId, input.product);
  const useEmbeddings = Boolean(config.openaiApiKey);

  // Pre-embed the existing registry once (cheap — titles only).
  let existingVecs: number[][] = [];
  if (useEmbeddings && existing.length) {
    try {
      const need = existing.map((t) => t.title);
      existingVecs = await embedTexts(config.openaiApiKey, need);
    } catch {
      existingVecs = [];
    }
  }

  const cfg = plannerConfig(config);
  const key = plannerKey(config, cfg);
  const accepted: Candidate[] = [];
  const acceptedVecs: number[][] = [];
  let deduped = 0;
  const avoid = existing.map((t) => t.title);

  const isDup = async (c: Candidate): Promise<boolean> => {
    // Embed the TITLE only, to match how the existing registry (existingVecs) and
    // the persisted item vectors are built. Mixing in angle+keyword here diluted
    // cosine against the title-only history, letting a near-duplicate of an
    // already-published post slip under DUP_THRESHOLD.
    const text = c.title.trim();
    if (useEmbeddings && (existingVecs.length || acceptedVecs.length)) {
      let vec: number[] | null = null;
      try {
        vec = (await embedTexts(config.openaiApiKey, [text]))[0];
      } catch {
        vec = null;
      }
      if (vec) {
        for (const v of existingVecs) if (cosineSimilarity(vec, v) >= DUP_THRESHOLD) return true;
        for (const v of acceptedVecs) if (cosineSimilarity(vec, v) >= DUP_THRESHOLD) return true;
        acceptedVecs.push(vec); // provisional; only kept if the candidate is accepted
        return false;
      }
    }
    // Lexical fallback (product-aware containment).
    for (const t of avoid) if (lexicalSim(c.title, t, input.product) >= LEX_THRESHOLD) return true;
    for (const a of accepted) if (lexicalSim(c.title, a.title, input.product) >= LEX_THRESHOLD) return true;
    return false;
  };

  for (let round = 0; round < MAX_ROUNDS && accepted.length < count; round++) {
    const need = count - accepted.length;
    const avoidBlock = avoid.length
      ? `\n\n=== ALREADY EXISTS — DO NOT REPEAT OR REWORD ANY OF THESE ===\n${avoid
          .map((t) => `- ${t}`)
          .join("\n")}`
      : "";
    const themeLine = input.theme?.trim() ? `\nTheme/focus for this batch: ${input.theme.trim()}.` : "";

    let text = "";
    try {
      if (input.useResearch) {
        // Research mode: cluster the differentiated angles into topics.
        text = await clusterTopics(config, input.product, kbBlock, angles, need, avoid, input.theme);
      } else {
        // Legacy single-shot planner.
        const user = `${kbBlock}${avoidBlock}\n\n=== TASK ===\nPropose ${need} NEW blog idea(s) for "${input.product}".${themeLine}\nReturn STRICT JSON only.`;
        const res = await runAgent({ config: cfg, system: PLANNER_SYSTEM, user, apiKey: key, onDelta: () => {} });
        text = res.text;
      }
    } catch (error) {
      if (accepted.length) break; // keep what we have
      throw error;
    }

    const candidates = parseCandidates(text);
    if (!candidates.length) break;

    for (const c of candidates) {
      if (accepted.length >= count) break;
      const beforeVecs = acceptedVecs.length;
      if (await isDup(c)) {
        deduped++;
        // isDup may have pushed a provisional vec; drop it on rejection.
        if (acceptedVecs.length > beforeVecs) acceptedVecs.pop();
        avoid.push(c.title); // don't propose it again next round
        continue;
      }
      accepted.push(c);
      avoid.push(c.title);
    }
  }

  if (!accepted.length) {
    throw new Error("The planner could not produce any new, non-duplicate blog ideas.");
  }

  // Persist plan + items, scheduling by cadence.
  const perWeek = Math.min(Math.max(input.cadencePerWeek, 1), 7);
  const everyDays = Math.max(1, Math.round(7 / perWeek));
  const start = parseYmd(input.startDate);
  const planId = newId("plan");
  const now = new Date().toISOString();

  await query(
    `INSERT INTO content_plans (id, owner_id, product, title, start_date, cadence_per_week, created_at)
       VALUES ($1,$2,$3,$4,$5,$6, now())`,
    [
      planId,
      ownerId,
      input.product,
      `${input.product} content plan — ${accepted.length} blogs`,
      input.startDate,
      perWeek,
    ],
  );

  // Store item embeddings so future plans dedupe against this one cheaply.
  let itemVecs: number[][] = [];
  if (useEmbeddings) {
    try {
      itemVecs = await embedTexts(config.openaiApiKey, accepted.map((c) => c.title));
    } catch {
      itemVecs = [];
    }
  }

  const items: ContentPlanItem[] = [];
  for (let i = 0; i < accepted.length; i++) {
    const c = accepted[i];
    const id = newId("pi");
    const scheduledDate = ymdString(addDays(start, i * everyDays));
    await query(
      `INSERT INTO content_plan_items
         (id, plan_id, owner_id, product, scheduled_date, position, blog_type, intent, title,
          keyword, angle, rationale, status, embedding, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'planned',$13::jsonb, now())`,
      [
        id,
        planId,
        ownerId,
        input.product,
        scheduledDate,
        i,
        c.blogType,
        c.intent ?? null,
        c.title,
        c.keyword ?? null,
        c.angle ?? null,
        c.rationale ?? null,
        itemVecs[i] ? JSON.stringify(itemVecs[i]) : null,
      ],
    );
    items.push({
      id,
      planId,
      product: input.product,
      scheduledDate,
      position: i,
      blogType: c.blogType,
      intent: c.intent,
      title: c.title,
      keyword: c.keyword,
      angle: c.angle,
      rationale: c.rationale,
      status: "planned",
    });
  }

  return {
    plan: {
      id: planId,
      ownerId,
      product: input.product,
      title: `${input.product} content plan — ${accepted.length} blogs`,
      createdAt: now,
      startDate: input.startDate,
      cadencePerWeek: perWeek,
      items,
    },
    deduped,
  };
}

function parseYmd(s: string): Ymd {
  const [y, m, d] = s.split("-").map(Number);
  const now = new Date();
  return {
    y: y || now.getFullYear(),
    m: m || now.getMonth() + 1,
    d: d || now.getDate(),
  };
}

/* ── Reads ───────────────────────────────────────────────────────────── */

export async function listContentPlans(
  ownerId: string,
  product?: string,
): Promise<ContentPlan[]> {
  const params: unknown[] = [ownerId];
  let where = "owner_id = $1";
  if (product) {
    params.push(product);
    where += ` AND product = $${params.length}`;
  }
  const plans = await query<{
    id: string;
    product: string;
    title: string | null;
    start_date: string | null;
    cadence_per_week: number;
    created_at: Date;
  }>(
    `SELECT id, product, title, start_date, cadence_per_week, created_at
       FROM content_plans WHERE ${where} ORDER BY created_at DESC LIMIT 20`,
    params,
  );
  if (!plans.rows.length) return [];

  const ids = plans.rows.map((p) => p.id);
  const itemsRes = await query<{
    id: string;
    plan_id: string;
    product: string;
    scheduled_date: string | null;
    position: number;
    blog_type: string | null;
    intent: string | null;
    title: string;
    keyword: string | null;
    angle: string | null;
    rationale: string | null;
    status: string;
    run_id: string | null;
    publish_status: string | null;
    scheduled_time: string | null;
    approved_at: Date | null;
    rejected_at: Date | null;
    published_link: string | null;
    published_site: string | null;
    geo_score: string | null;
  }>(
    // Pull the live post URL + site label and the GEO/AEO readiness score from the
    // written blog's run so the plan table can show WHERE a "Published" item went
    // and HOW citation-ready it is.
    `SELECT i.id, i.plan_id, i.product, i.scheduled_date, i.position, i.blog_type, i.intent,
            i.title, i.keyword, i.angle, i.rationale, i.status, i.run_id, i.publish_status,
            i.scheduled_time, i.approved_at, i.rejected_at,
            r.data->'published'->>'link'      AS published_link,
            r.data->'published'->>'siteLabel' AS published_site,
            r.data->'geoScore'->>'overall'    AS geo_score
       FROM content_plan_items i
       LEFT JOIN runs r ON r.id = i.run_id
       WHERE i.plan_id = ANY($1) ORDER BY i.position ASC`,
    [ids],
  );

  const byPlan = new Map<string, ContentPlanItem[]>();
  for (const r of itemsRes.rows) {
    const list = byPlan.get(r.plan_id) ?? [];
    list.push({
      id: r.id,
      planId: r.plan_id,
      product: r.product,
      scheduledDate: r.scheduled_date ?? "",
      position: r.position,
      blogType: r.blog_type ?? "Blog",
      intent: asIntent(r.intent),
      title: r.title,
      keyword: r.keyword ?? undefined,
      angle: r.angle ?? undefined,
      rationale: r.rationale ?? undefined,
      status:
        r.status === "written"
          ? "written"
          : r.status === "denied"
            ? "denied"
            : r.status === "approved"
              ? "approved"
              : "planned",
      runId: r.run_id ?? undefined,
      publishStatus:
        r.publish_status === "scheduled" || r.publish_status === "published" || r.publish_status === "failed"
          ? r.publish_status
          : undefined,
      scheduledTime: r.scheduled_time ?? undefined,
      approvedAt: r.approved_at ? new Date(r.approved_at).toISOString() : undefined,
      rejectedAt: r.rejected_at ? new Date(r.rejected_at).toISOString() : undefined,
      publishedLink: r.published_link ?? undefined,
      publishedSite: r.published_site ?? undefined,
      geoScore: r.geo_score != null ? Number(r.geo_score) : undefined,
    });
    byPlan.set(r.plan_id, list);
  }

  return plans.rows.map((p) => ({
    id: p.id,
    ownerId,
    product: p.product,
    title: p.title ?? `${p.product} content plan`,
    createdAt: new Date(p.created_at).toISOString(),
    startDate: p.start_date ?? "",
    cadencePerWeek: p.cadence_per_week,
    items: byPlan.get(p.id) ?? [],
  }));
}

export async function deleteContentPlan(ownerId: string, planId: string): Promise<void> {
  await query("DELETE FROM content_plan_items WHERE plan_id = $1 AND owner_id = $2", [planId, ownerId]);
  await query("DELETE FROM content_plans WHERE id = $1 AND owner_id = $2", [planId, ownerId]);
}

/* ── Write one plan item into a blog ─────────────────────────────────── */

export interface WritePlanItemOptions {
  contentLanguage?: ContentLanguage;
  wordCount?: number;
  webResearch?: boolean;
  wordpressSiteId?: string;
  /** Headless (Next.js / custom API) target; set this OR wordpressSiteId. */
  headlessSiteId?: string;
  /** Brand profile whose template + tone the blog uses (template = featured image). */
  brandProfileId?: string;
  /** When true (and a site is set), schedule the blog to auto-publish on its planned date. */
  autoPublish?: boolean;
  /** "HH:MM" local publish time; timezone for the publish instant. */
  publishTime?: string;
  timezone?: string;
}

export async function writePlanItem(
  ownerId: string,
  config: AppConfig,
  itemId: string,
  opts: WritePlanItemOptions = {},
): Promise<{ runId: string; deliverable: string }> {
  const res = await query<{
    id: string;
    product: string;
    intent: string | null;
    title: string;
    keyword: string | null;
    angle: string | null;
    status: string;
    run_id: string | null;
  }>(
    "SELECT id, product, intent, title, keyword, angle, status, run_id FROM content_plan_items WHERE id = $1 AND owner_id = $2",
    [itemId, ownerId],
  );
  const item = res.rows[0];
  if (!item) throw new Error("Plan item not found.");
  if (item.status === "denied") {
    throw new Error("This topic was denied — it will not be written.");
  }
  if (item.status === "written" && item.run_id) {
    throw new Error("This blog is already written — open its run from the plan.");
  }

  const angle = [item.title, item.angle].filter(Boolean).join(". ");

  const { run, deliverable } = await runKnowledgeGeneration(ownerId, config, {
    product: item.product,
    outputs: ["blog"],
    angle,
    intent: asIntent(item.intent),
    keyword: item.keyword ?? undefined,
    contentLanguage: opts.contentLanguage,
    wordCount: opts.wordCount,
    webResearch: opts.webResearch,
    wordpressSiteId: opts.wordpressSiteId,
    headlessSiteId: opts.headlessSiteId,
    brandProfileId: opts.brandProfileId,
    planItemId: itemId,
  });

  await query(
    "UPDATE content_plan_items SET status = 'written', run_id = $2 WHERE id = $1",
    [itemId, run.id],
  );

  // Optionally schedule the written blog to auto-publish on its planned date.
  if (opts.autoPublish && (opts.wordpressSiteId || opts.headlessSiteId)) {
    try {
      await schedulePlanItemPublish(ownerId, config, itemId, {
        publishTime: opts.publishTime,
        timezone: opts.timezone,
      });
    } catch {
      /* a scheduling failure must not fail the write */
    }
  }
  return { runId: run.id, deliverable };
}

/* ── Deny a topic (never write it) ───────────────────────────────────── */

export async function denyPlanItem(ownerId: string, itemId: string): Promise<void> {
  await query(
    "UPDATE content_plan_items SET status = 'denied', denied_at = now() WHERE id = $1 AND owner_id = $2 AND status = 'planned'",
    [itemId, ownerId],
  );
}

/* ── Approval workflow (plan → approve → batch-write) ─────────────────── */

/** Approve one proposed topic so the batch writer may write it. planned → approved. */
export async function approvePlanItem(ownerId: string, itemId: string): Promise<void> {
  await query(
    "UPDATE content_plan_items SET status = 'approved', approved_at = now() WHERE id = $1 AND owner_id = $2 AND status = 'planned'",
    [itemId, ownerId],
  );
}

/**
 * Auto-approve every still-'planned' item on a plan (fired when the approval
 * window closes). Returns how many were flipped.
 */
export async function autoApprovePlanned(ownerId: string, planId: string): Promise<number> {
  const res = await query(
    "UPDATE content_plan_items SET status = 'approved', approved_at = now() WHERE plan_id = $1 AND owner_id = $2 AND status = 'planned'",
    [planId, ownerId],
  );
  return res.rowCount ?? 0;
}

/**
 * Reject a future (not-yet-published) item at ANY stage — planned, approved, or
 * already written. A written blog awaiting publish has its run cancelled so the
 * publish tick will not post it. A published blog cannot be rejected.
 */
export async function rejectPlanItem(ownerId: string, itemId: string): Promise<void> {
  const res = await query<{ status: string; run_id: string | null; publish_status: string | null }>(
    "SELECT status, run_id, publish_status FROM content_plan_items WHERE id = $1 AND owner_id = $2",
    [itemId, ownerId],
  );
  const row = res.rows[0];
  if (!row) throw new Error("Plan item not found.");
  if (row.status === "denied") return; // already rejected — idempotent
  if (row.publish_status === "published") {
    throw new Error("This blog is already published and cannot be rejected.");
  }
  // A written blog may be awaiting publish — cancel its run so the tick skips it.
  if (row.run_id) {
    const run = await getRun(row.run_id, ownerId);
    if (run && !run.published) await cancelAutopilot(run);
  }
  await query(
    "UPDATE content_plan_items SET status = 'denied', rejected_at = now() WHERE id = $1 AND owner_id = $2",
    [itemId, ownerId],
  );
}

/* ── Reject → auto-suggest replacement topics (team confirms) ────────── */

export interface ReplacementCandidate {
  title: string;
  blogType: string;
  intent?: BlogIntent;
  keyword?: string;
  angle?: string;
  rationale?: string;
}

/**
 * Generate a few fresh, KB-grounded topic candidates to replace a rejected item,
 * each kept distinct from every existing topic. Nothing is persisted — the team
 * picks one, then addReplacementItem writes it into the freed slot.
 */
export async function suggestReplacementTopics(
  ownerId: string,
  config: AppConfig,
  itemId: string,
  count = 3,
): Promise<{ product: string; scheduledDate: string; candidates: ReplacementCandidate[] }> {
  const res = await query<{
    product: string;
    scheduled_date: string | null;
    title: string;
    angle: string | null;
  }>(
    "SELECT product, scheduled_date, title, angle FROM content_plan_items WHERE id = $1 AND owner_id = $2",
    [itemId, ownerId],
  );
  const row = res.rows[0];
  if (!row) throw new Error("Plan item not found.");

  const units = await selectUnits(ownerId, config, row.product, row.angle ?? row.title, 18_000);
  if (!units.length) throw new Error(`No publish-safe knowledge for "${row.product}".`);
  const kbBlock = buildKnowledgeBlock(row.product, units);

  const existing = await existingTopics(ownerId, row.product);
  const avoid = existing.map((t) => t.title).slice(0, 60);

  const cfg = plannerConfig(config);
  const key = plannerKey(config, cfg);
  const n = Math.min(Math.max(count, 1), 6);
  const avoidBlock = avoid.length
    ? `\n\n=== EXISTING TOPICS — STAY DISTINCT FROM ALL OF THESE ===\n${avoid.map((t) => `- ${t}`).join("\n")}`
    : "";
  const system = `You are a senior SEO content strategist. Propose ${n} REPLACEMENT blog topics for a rejected one, grounded ONLY in the company knowledge base. Each must be genuinely distinct from every existing topic and from each other; do not invent product features; this is public marketing content.
Return STRICT JSON only — an array of EXACTLY ${n} objects, no prose, no code fence:
[{"title":"...","blogType":"...","intent":"informational|commercial|navigational|transactional","targetKeyword":"...","angle":"one sentence","rationale":"why it wins, one sentence"}]`;
  const user = `${kbBlock}${avoidBlock}\n\n=== REJECTED TOPIC (do NOT propose anything similar) ===\nTitle: ${row.title}\nAngle: ${row.angle ?? ""}\n\n=== TASK ===\nProduce ${n} replacement topics. STRICT JSON array of ${n} objects.`;

  const r = await runAgent({ config: cfg, system, user, apiKey: key, onDelta: () => {} });
  const candidates = parseCandidates(r.text)
    .slice(0, n)
    .map((c) => ({
      title: c.title,
      blogType: c.blogType,
      intent: c.intent,
      keyword: c.keyword,
      angle: c.angle,
      rationale: c.rationale,
    }));
  if (!candidates.length) throw new Error("Could not suggest replacements — try again.");
  return { product: row.product, scheduledDate: row.scheduled_date ?? "", candidates };
}

/**
 * Persist a team-confirmed replacement into the SAME slot (plan + date + position)
 * as the rejected item — so publish dates never shift. The new item is 'approved'
 * (the team just chose it), so the batch writer will write it. The rejected item
 * stays 'denied' (kept in the no-repeat avoid list).
 */
export async function addReplacementItem(
  ownerId: string,
  config: AppConfig,
  forItemId: string,
  candidate: ReplacementCandidate,
): Promise<{ item: ContentPlanItem }> {
  if (!candidate?.title?.trim()) throw new Error("A replacement title is required.");
  const res = await query<{
    plan_id: string;
    product: string;
    scheduled_date: string | null;
    position: number;
    scheduled_time: string | null;
  }>(
    "SELECT plan_id, product, scheduled_date, position, scheduled_time FROM content_plan_items WHERE id = $1 AND owner_id = $2",
    [forItemId, ownerId],
  );
  const row = res.rows[0];
  if (!row) throw new Error("Plan item not found.");

  const id = newId("pi");
  let embedding: number[] | null = null;
  if (config.openaiApiKey) {
    try {
      embedding = (await embedTexts(config.openaiApiKey, [candidate.title]))[0];
    } catch {
      embedding = null;
    }
  }
  await query(
    `INSERT INTO content_plan_items
       (id, plan_id, owner_id, product, scheduled_date, position, blog_type, intent, title,
        keyword, angle, rationale, status, approved_at, scheduled_time, embedding, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'approved', now(), $13, $14::jsonb, now())`,
    [
      id,
      row.plan_id,
      ownerId,
      row.product,
      row.scheduled_date,
      row.position,
      candidate.blogType || "Blog",
      candidate.intent ?? null,
      candidate.title,
      candidate.keyword ?? null,
      candidate.angle ?? null,
      candidate.rationale ?? null,
      row.scheduled_time,
      embedding ? JSON.stringify(embedding) : null,
    ],
  );
  return {
    item: {
      id,
      planId: row.plan_id,
      product: row.product,
      scheduledDate: row.scheduled_date ?? "",
      position: row.position,
      blogType: candidate.blogType || "Blog",
      intent: candidate.intent,
      title: candidate.title,
      keyword: candidate.keyword,
      angle: candidate.angle,
      rationale: candidate.rationale,
      status: "approved",
    },
  };
}

/* ── Feedback → refine a planned topic (before it is written) ────────── */

/**
 * Regenerate ONE planned topic from human feedback, KB-grounded and kept
 * distinct from existing topics. Updates the item in place (still "planned").
 */
export async function refinePlanItem(
  ownerId: string,
  config: AppConfig,
  itemId: string,
  feedback: string,
): Promise<{ item: ContentPlanItem }> {
  const res = await query<{
    id: string;
    plan_id: string;
    product: string;
    scheduled_date: string | null;
    position: number;
    blog_type: string | null;
    intent: string | null;
    title: string;
    keyword: string | null;
    angle: string | null;
    status: string;
  }>(
    `SELECT id, plan_id, product, scheduled_date, position, blog_type, intent, title, keyword, angle, status
       FROM content_plan_items WHERE id = $1 AND owner_id = $2`,
    [itemId, ownerId],
  );
  const row = res.rows[0];
  if (!row) throw new Error("Plan item not found.");
  if (row.status === "written") {
    throw new Error("This blog is already written — use the blog's own feedback to rewrite it.");
  }
  if (row.status === "denied") throw new Error("This topic was denied.");

  const units = await selectUnits(ownerId, config, row.product, row.angle ?? row.title, 18_000);
  if (!units.length) throw new Error(`No publish-safe knowledge for "${row.product}".`);
  const kbBlock = buildKnowledgeBlock(row.product, units);

  const existing = await existingTopics(ownerId, row.product);
  const avoid = existing
    .map((t) => t.title)
    .filter((t) => t.toLowerCase() !== row.title.toLowerCase())
    .slice(0, 60);

  const cfg = plannerConfig(config);
  const key = plannerKey(config, cfg);
  const avoidBlock = avoid.length
    ? `\n\n=== EXISTING TOPICS — STAY DISTINCT FROM THESE ===\n${avoid.map((t) => `- ${t}`).join("\n")}`
    : "";
  const system = `You are a senior SEO content strategist. Improve ONE blog topic based on human feedback, grounded ONLY in the company knowledge base. Keep it genuinely distinct from the existing topics; do not invent product features; this is public marketing content.
Return STRICT JSON only — an array with EXACTLY ONE object, no prose, no code fence:
[{"title":"...","blogType":"...","intent":"informational|commercial|navigational|transactional","targetKeyword":"...","angle":"one sentence","rationale":"why it wins, one sentence"}]`;
  const user = `${kbBlock}${avoidBlock}\n\n=== CURRENT TOPIC ===\nTitle: ${row.title}\nAngle: ${row.angle ?? ""}\nKeyword: ${row.keyword ?? ""}\nType: ${row.blog_type ?? ""}\nIntent: ${row.intent ?? ""}\n\n=== HUMAN FEEDBACK ===\n${feedback}\n\n=== TASK ===\nProduce the improved topic. STRICT JSON, one object in an array.`;

  const r = await runAgent({ config: cfg, system, user, apiKey: key, onDelta: () => {} });
  const c = parseCandidates(r.text)[0];
  if (!c) throw new Error("Could not refine this topic — try again.");

  let embedding: number[] | null = null;
  if (config.openaiApiKey) {
    try {
      embedding = (await embedTexts(config.openaiApiKey, [c.title]))[0];
    } catch {
      embedding = null;
    }
  }

  await query(
    `UPDATE content_plan_items
        SET title = $2, blog_type = $3, intent = $4, keyword = $5, angle = $6, rationale = $7,
            embedding = $8::jsonb
      WHERE id = $1 AND owner_id = $9`,
    [
      itemId,
      c.title,
      c.blogType,
      c.intent ?? null,
      c.keyword ?? null,
      c.angle ?? null,
      c.rationale ?? null,
      embedding ? JSON.stringify(embedding) : null,
      ownerId,
    ],
  );

  return {
    item: {
      id: row.id,
      planId: row.plan_id,
      product: row.product,
      scheduledDate: row.scheduled_date ?? "",
      position: row.position,
      blogType: c.blogType,
      intent: c.intent,
      title: c.title,
      keyword: c.keyword,
      angle: c.angle,
      rationale: c.rationale,
      status: "planned",
    },
  };
}

/* ── Feedback → rewrite a written blog in place ──────────────────────── */

/**
 * Re-run a written plan item's blog with human feedback. Reuses the KB run's
 * own agent chain (SCRIBE→POLISH→SENTRY) — NOT the autopilot model policy — by
 * resetting the writer step and everything downstream, injecting the feedback
 * on the SCRIBE step (appended to its system prompt in pipeline.executeStep),
 * and re-executing. Keeps the same run id and "written" status.
 */
export async function rewritePlanItem(
  ownerId: string,
  config: AppConfig,
  itemId: string,
  feedback: string,
): Promise<{ runId: string; deliverable: string }> {
  const res = await query<{ status: string; run_id: string | null; publish_status: string | null }>(
    "SELECT status, run_id, publish_status FROM content_plan_items WHERE id = $1 AND owner_id = $2",
    [itemId, ownerId],
  );
  const item = res.rows[0];
  if (!item) throw new Error("Plan item not found.");
  if (item.status !== "written" || !item.run_id) {
    throw new Error("This blog has not been written yet.");
  }

  const run = await getRun(item.run_id, ownerId);
  if (!run) throw new Error("The blog's run could not be loaded.");

  // Target the writer step; if absent, fall back to the first step.
  let idx = run.steps.findIndex((s) => s.agentId === "scribe");
  if (idx === -1) idx = 0;

  // Reset this step + everything downstream; keep earlier outputs.
  for (let i = idx; i < run.steps.length; i++) {
    run.steps[i] = { agentId: run.steps[i].agentId, status: "pending", output: "" };
  }
  if (feedback.trim()) run.steps[idx].feedback = feedback.trim();
  run.status = "running";
  await saveRun(run);

  const effective = effectiveConfig(config, run.brief.webResearch);
  for (let i = idx; i < run.steps.length; i++) {
    for await (const _ of executeStep(run, effective, i)) void _;
    if (run.steps[i].status !== "done") {
      run.status = "failed";
      await saveRun(run);
      throw new Error("The rewrite failed while running the agents.");
    }
  }
  run.status = "completed";
  await saveRun(run);

  // If this blog was scheduled to auto-publish, rebuild the prepared publish so
  // the corrected body is what goes live (skips if it already published).
  if (item.publish_status === "scheduled" && !run.published) {
    try {
      await schedulePlanItemPublish(ownerId, config, itemId);
    } catch {
      /* leave scheduling as-is on failure */
    }
  }

  const { body } = resolveDeliverable(run);
  return { runId: run.id, deliverable: body };
}

/* ── Schedule a written blog to auto-publish on its calendar date ─────── */

export interface SchedulePublishOptions {
  timezone?: string;
  /** "HH:MM" local time to publish on the scheduled date. */
  publishTime?: string;
}

/**
 * Prepare a written plan item to auto-publish on its planned `scheduled_date`.
 * Builds the featured image + rendered post (`buildPendingPublish`) and sets the
 * run's `reviewStatus="pending"` + `publishAfter`, so the SAME scheduler tick
 * that publishes autopilot runs (`dueForPublishRuns` → `claimRunForPublish` →
 * `publishPrepared`) publishes it — no new publish code. Idempotent.
 */
export async function schedulePlanItemPublish(
  ownerId: string,
  config: AppConfig,
  itemId: string,
  opts: SchedulePublishOptions = {},
): Promise<{ publishAfter: string }> {
  const res = await query<{
    status: string;
    run_id: string | null;
    scheduled_date: string | null;
    scheduled_time: string | null;
  }>(
    "SELECT status, run_id, scheduled_date, scheduled_time FROM content_plan_items WHERE id = $1 AND owner_id = $2",
    [itemId, ownerId],
  );
  const item = res.rows[0];
  if (!item) throw new Error("Plan item not found.");
  if (item.status !== "written" || !item.run_id) {
    throw new Error("Write the blog before scheduling it to publish.");
  }

  const run = await getRun(item.run_id, ownerId);
  if (!run) throw new Error("The blog's run could not be loaded.");

  // Already live — just reconcile the item and return.
  if (run.published) {
    await query("UPDATE content_plan_items SET publish_status = 'published' WHERE id = $1", [itemId]);
    return { publishAfter: run.published.createdAt ?? new Date().toISOString() };
  }

  const isHeadless = Boolean(run.brief.headlessSiteId?.trim()) && !run.brief.wordpressSiteId?.trim();
  if (isHeadless) {
    // Headless target: no WordPress payload to build. The tick publishes it on
    // its date via publishPrepared, which routes to the headless publisher.
    const article = extractArticle(run);
    if (!article.markdown.trim()) throw new Error("No article body to publish.");
  } else {
    // Require an explicit publish site — never default to the first site.
    if (!run.brief.wordpressSiteId?.trim()) {
      throw new Error("No publish site is set for this blog. Set its publish site and re-write it.");
    }
    const site = resolveWordPressSite(config, run.brief.wordpressSiteId);
    if (!site) {
      throw new Error("No WordPress site is set for this blog. Re-write it with a site selected.");
    }
    const article = extractArticle(run);
    if (!article.markdown.trim()) throw new Error("No article body to publish.");
    await buildPendingPublish(run, config, site, article);
  }

  const tz = opts.timezone || "Asia/Dhaka";
  const time = opts.publishTime || item.scheduled_time || "09:00";
  const publishAfter = computePublishInstant(item.scheduled_date, time, tz);

  run.reviewStatus = "pending";
  run.publishAfter = publishAfter;
  run.status = "completed";
  await saveRun(run);

  await query(
    "UPDATE content_plan_items SET publish_status = 'scheduled', scheduled_time = $2 WHERE id = $1",
    [itemId, time],
  );
  return { publishAfter };
}

/**
 * Publish a written plan item RIGHT NOW instead of waiting for its scheduled
 * date. Builds the pending payload if needed, then publishes synchronously via
 * publishPrepared. Because publishPrepared sets run.published + reviewStatus=
 * 'published', the scheduler's dueForPublishRuns (which only selects 'pending')
 * will never pick it up again — so it does NOT double-publish on its planned
 * date. Idempotent: an already-live item just reconciles and returns.
 */
export async function publishPlanItemNow(
  ownerId: string,
  config: AppConfig,
  itemId: string,
): Promise<{ status: string; link?: string; error?: string }> {
  const res = await query<{ status: string; run_id: string | null }>(
    "SELECT status, run_id FROM content_plan_items WHERE id = $1 AND owner_id = $2",
    [itemId, ownerId],
  );
  const item = res.rows[0];
  if (!item) throw new Error("Plan item not found.");
  if (item.status !== "written" || !item.run_id) {
    throw new Error("Write the blog before publishing it.");
  }

  const run = await getRun(item.run_id, ownerId);
  if (!run) throw new Error("The blog's run could not be loaded.");

  // Already live — reconcile and return.
  if (run.published) {
    await query("UPDATE content_plan_items SET publish_status = 'published' WHERE id = $1", [itemId]);
    return { status: "published", link: run.published.link };
  }

  const isHeadless = Boolean(run.brief.headlessSiteId?.trim()) && !run.brief.wordpressSiteId?.trim();

  // Must have an explicit publish site — never fall back to the default (first)
  // site, which is how blogs reached the wrong brand's site.
  if (!isHeadless && !run.brief.wordpressSiteId?.trim()) {
    throw new Error("No publish site is set for this blog. Set its publish site and re-write it.");
  }

  // Build the featured image + rendered post if it was not prepared yet. Headless
  // publishing builds straight from the article, so there is no WP payload to prep.
  if (!isHeadless && !run.pendingPublish) {
    const site = resolveWordPressSite(config, run.brief.wordpressSiteId);
    if (!site) {
      throw new Error("No WordPress site is set for this blog. Re-write it with a site selected.");
    }
    const article = extractArticle(run);
    if (!article.markdown.trim()) throw new Error("No article body to publish.");
    await buildPendingPublish(run, config, site, article);
  }

  // A manual "Publish now" is a deliberate retry: clear any prior failed /
  // attempt-capped state so publishPrepared's hard 3-attempt cap does not refuse
  // it. (A run that already failed to publish 3× would otherwise never publish,
  // even from an explicit click.)
  run.publishAttempts = 0;
  run.retry = undefined;
  run.reviewStatus = "pending";
  run.publishAfter = new Date().toISOString();
  run.status = "completed";
  await saveRun(run);

  const published = await publishPrepared(run, config);

  if (published.published) {
    await query("UPDATE content_plan_items SET publish_status = 'published' WHERE id = $1", [itemId]);
    return { status: "published", link: published.published.link };
  }
  // Not live — surface the real reason (e.g. the WordPress site rejected auth)
  // instead of a generic message, so the user can fix the actual problem.
  const lastError =
    published.retry?.lastError ??
    [...(published.autopilotLog ?? [])].reverse().find((l) => l.status === "error")?.message;
  await query("UPDATE content_plan_items SET publish_status = 'failed' WHERE id = $1", [itemId]).catch(
    () => {},
  );
  return { status: published.reviewStatus ?? "failed", error: lastError };
}

/** Turn a scheduled date + "HH:MM" + tz into a UTC instant; past → now. */
function computePublishInstant(dateStr: string | null, time: string, tz: string): string {
  const now = new Date();
  if (!dateStr) return now.toISOString();
  const [y, m, d] = dateStr.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const at = zonedTimeToUtc(y || now.getFullYear(), m || 1, d || 1, hh || 9, mm || 0, tz);
  return at.getTime() <= now.getTime() ? now.toISOString() : at.toISOString();
}
