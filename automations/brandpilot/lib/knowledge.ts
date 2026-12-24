import JSZip from "jszip";
import { cosineSimilarity, embedText, embedTexts } from "./embeddings";
import { query } from "./db";
import { executePipeline } from "./pipeline";
import { sortAgents } from "./outputs";
import { extractArticle, resolveDeliverable } from "./deliverable";
import { scoreArticleGeo } from "./geo-score";
import { buildSiteIndex, formatSiteIndexBlock } from "./site-index";
import { newRunId, resolveBrand, resolvePublishSite, saveRun } from "./store";
import type {
  AgentId,
  AppConfig,
  BlogIntent,
  Brief,
  ContentLanguage,
  KnowledgeProductStat,
  KnowledgeUnit,
  Run,
} from "./types";

/**
 * The Knowledge Base: a folder of markdown "knowledge units" (YAML frontmatter +
 * body) ingested per user. Content is scoped by the frontmatter `product`, so the
 * operator can just say "write a blog about Managerium" — no brief. Almost the
 * whole corpus is confidential_internal, so outward generation (a) only pulls
 * publish-safe domains and (b) instructs the agent to write marketing-safe copy
 * that never quotes internal facts.
 */

/* ── Output types this tab can produce (name → agent chain) ──────────── */

export type KnowledgeOutput = "blog" | "creative-copy" | "caption";

// Recommended chains: SCRIBE/FORGE/ECHO write, POLISH adds on-page SEO for blogs,
// and SENTRY (QC) reviews everything — fact-checks against the KB, enforces brand
// tone + language, and guards against leaking internal/confidential material.
export const KNOWLEDGE_OUTPUTS: {
  id: KnowledgeOutput;
  label: string;
  agents: AgentId[];
}[] = [
  { id: "blog", label: "Blog article", agents: ["scribe", "polish", "qc"] },
  { id: "creative-copy", label: "Creative copy", agents: ["copywriter", "qc"] },
  { id: "caption", label: "Social caption", agents: ["caption", "qc"] },
];

const OUTPUT_BY_ID = Object.fromEntries(KNOWLEDGE_OUTPUTS.map((o) => [o.id, o]));

/* ── Publish-safety: domains that must NEVER feed outward content ─────── */

const UNSAFE_DOMAINS = new Set([
  "risk",
  "pending-work",
  "governance",
  "data-governance",
  "legal",
  "security",
  "hr-policy",
  "people",
  "finance",
  "financial-integrity",
  "operations",
  "compliance",
]);

// Even within a "safe" domain, a unit whose title/path signals internal-only
// content (defects, risks, client lists, roadmap) is kept out of outward copy.
const UNSAFE_TITLE = /defect|known[-\s]?issue|limitation|\brisk|open[-\s]?item|dependenc|pending|incident|vulnerab|roadmap|unreleased|internal|client|contract|pricing|salary|payroll|credential/i;

/* ── Frontmatter parsing ─────────────────────────────────────────────── */

interface ParsedUnit {
  path: string;
  folder: string;
  product?: string;
  domain?: string;
  confidence?: string;
  confidentiality?: string;
  title: string;
  body: string;
  wordCount: number;
}

function unquote(v: string): string {
  const t = v.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1);
  }
  return t;
}

/** Minimal YAML-frontmatter reader — only flat `key: value` lines, which is all
 * this KB uses. Returns the frontmatter map and the body after it. */
function splitFrontmatter(text: string): { fm: Record<string, string>; body: string } {
  const norm = text.replace(/\r\n/g, "\n");
  if (!norm.startsWith("---\n")) return { fm: {}, body: norm.trim() };
  const end = norm.indexOf("\n---", 4);
  if (end === -1) return { fm: {}, body: norm.trim() };
  const raw = norm.slice(4, end);
  const body = norm.slice(end + 4).replace(/^\n+/, "").trim();
  const fm: Record<string, string> = {};
  for (const line of raw.split("\n")) {
    const m = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (m) fm[m[1].toLowerCase()] = m[2];
  }
  return { fm, body };
}

function firstHeading(body: string): string | undefined {
  const m = /^#\s+(.+)$/m.exec(body);
  return m?.[1]?.trim();
}

function nullable(v: string | undefined): string | undefined {
  if (!v) return undefined;
  const t = unquote(v);
  if (!t || t.toLowerCase() === "null") return undefined;
  // Some KB files leave a template placeholder in the field, e.g.
  // `product: <product name>` — treat those as unset so they don't become junk
  // "products" in the picker.
  if (/[<>]/.test(t)) return undefined;
  return t;
}

function parseUnit(path: string, text: string): ParsedUnit | null {
  const { fm, body } = splitFrontmatter(text);
  if (!body.trim()) return null;
  const folder = path.includes("/") ? path.split("/")[0] : "";
  const title =
    firstHeading(body) ||
    nullable(fm.topic)?.replace(/_/g, " ") ||
    path.split("/").pop()?.replace(/\.md$/, "").replace(/-/g, " ") ||
    "Untitled";
  return {
    path,
    folder,
    product: nullable(fm.product),
    domain: nullable(fm.domain),
    confidence: nullable(fm.confidence),
    confidentiality: nullable(fm.confidentiality),
    title,
    body,
    wordCount: body.split(/\s+/).filter(Boolean).length,
  };
}

/* ── Ingest a .zip of markdown units ─────────────────────────────────── */

function newUnitId(): string {
  return `ku_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Where a knowledge unit came from. The three coexist (merged). */
export type KnowledgeSource = "zip" | "gitlab" | "github";

export interface IngestResult {
  units: number;
  words: number;
  products: KnowledgeProductStat[];
  embedded: boolean;
  skipped: number;
}

export async function ingestKnowledgeZip(
  ownerId: string,
  config: AppConfig,
  zipBuffer: Buffer,
  sourceName: string,
  subdir?: string,
  source: KnowledgeSource = "zip",
): Promise<IngestResult> {
  const zip = await JSZip.loadAsync(zipBuffer);
  const parsed: ParsedUnit[] = [];
  let skipped = 0;
  const prefix = subdir ? `${subdir.replace(/^\/+|\/+$/g, "")}/` : "";

  const entries = Object.values(zip.files).filter(
    (f) =>
      !f.dir &&
      f.name.toLowerCase().endsWith(".md") &&
      !f.name.includes("__MACOSX") &&
      !f.name.split("/").pop()!.startsWith("."),
  );

  for (const entry of entries) {
    const text = await entry.async("string");
    // Normalise the path: drop a single common top folder (knowledge-units/… or a
    // GitHub zipball's owner-repo-sha/ wrapper).
    let rel = entry.name.replace(/^\/+/, "");
    const segs = rel.split("/");
    if (segs.length > 1) rel = segs.slice(1).join("/");
    // When a subdir is given, keep only files under it and strip the prefix.
    if (prefix) {
      if (!rel.startsWith(prefix)) continue;
      rel = rel.slice(prefix.length);
    }
    const unit = parseUnit(rel || entry.name, text);
    if (unit) parsed.push(unit);
    else skipped++;
  }

  if (!parsed.length) {
    throw new Error("No readable .md knowledge units found in the zip.");
  }

  // Optional embeddings for semantic selection (skipped without an OpenAI key).
  let embeddings: number[][] | null = null;
  if (config.openaiApiKey) {
    try {
      embeddings = await embedTexts(
        config.openaiApiKey,
        parsed.map((u) => `${u.title}\n\n${u.body}`.slice(0, 8000)),
      );
    } catch {
      embeddings = null; // fall back to lexical selection
    }
  }

  // Merge: replace only THIS source's units, so the other sources (zip, gitlab,
  // github) stay in place. Each source owns its own slice of the corpus.
  await query("DELETE FROM knowledge_units WHERE owner_id = $1 AND source = $2", [ownerId, source]);
  for (let i = 0; i < parsed.length; i++) {
    const u = parsed[i];
    await query(
      `INSERT INTO knowledge_units
         (id, owner_id, path, folder, product, domain, confidence, confidentiality,
          title, body, word_count, embedding, source)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13)`,
      [
        newUnitId(),
        ownerId,
        u.path,
        u.folder,
        u.product ?? null,
        u.domain ?? null,
        u.confidence ?? null,
        u.confidentiality ?? null,
        u.title,
        u.body,
        u.wordCount,
        embeddings ? JSON.stringify(embeddings[i]) : null,
        source,
      ],
    );
  }

  const words = parsed.reduce((n, u) => n + u.wordCount, 0);
  // unit_count reflects the whole corpus (all sources), not just this ingest.
  const totalRes = await query<{ n: string }>(
    "SELECT count(*) AS n FROM knowledge_units WHERE owner_id = $1",
    [ownerId],
  );
  const total = Number(totalRes.rows[0]?.n ?? parsed.length);
  await query(
    `INSERT INTO knowledge_meta (owner_id, source_name, unit_count, embedded, uploaded_at)
       VALUES ($1,$2,$3,$4, now())
     ON CONFLICT (owner_id) DO UPDATE SET
       source_name = EXCLUDED.source_name, unit_count = EXCLUDED.unit_count,
       embedded = EXCLUDED.embedded, uploaded_at = now()`,
    [ownerId, sourceName, total, Boolean(embeddings)],
  );

  return {
    units: parsed.length,
    words,
    products: await productStats(ownerId),
    embedded: Boolean(embeddings),
    skipped,
  };
}

/* ── Reads ───────────────────────────────────────────────────────────── */

export interface KnowledgeSummary {
  unitCount: number;
  sourceName?: string;
  uploadedAt?: string;
  embedded: boolean;
  products: KnowledgeProductStat[];
  /** Unit counts per source, so the UI can show what came from where. */
  sourceCounts: { zip: number; gitlab: number; github: number };
}

/** Per-source unit counts for this owner. */
export async function sourceCounts(
  ownerId: string,
): Promise<{ zip: number; gitlab: number; github: number }> {
  const res = await query<{ source: string; n: string }>(
    "SELECT source, count(*) AS n FROM knowledge_units WHERE owner_id = $1 GROUP BY source",
    [ownerId],
  );
  const out = { zip: 0, gitlab: 0, github: 0 };
  for (const r of res.rows) {
    if (r.source === "gitlab") out.gitlab = Number(r.n);
    else if (r.source === "github") out.github = Number(r.n);
    else out.zip += Number(r.n);
  }
  return out;
}

export async function getKnowledgeSummary(ownerId: string): Promise<KnowledgeSummary> {
  const meta = await query<{
    source_name: string | null;
    unit_count: number;
    embedded: boolean;
    uploaded_at: Date;
  }>(
    "SELECT source_name, unit_count, embedded, uploaded_at FROM knowledge_meta WHERE owner_id = $1",
    [ownerId],
  );
  const m = meta.rows[0];
  return {
    unitCount: m?.unit_count ?? 0,
    sourceName: m?.source_name ?? undefined,
    uploadedAt: m ? new Date(m.uploaded_at).toISOString() : undefined,
    embedded: Boolean(m?.embedded),
    products: await productStats(ownerId),
    sourceCounts: await sourceCounts(ownerId),
  };
}

/** Per-product unit/word counts (only rows that declare a product). */
export async function productStats(ownerId: string): Promise<KnowledgeProductStat[]> {
  const res = await query<{ product: string; units: string; words: string }>(
    `SELECT product, count(*) AS units, coalesce(sum(word_count),0) AS words
       FROM knowledge_units
      WHERE owner_id = $1 AND product IS NOT NULL AND product <> ''
      GROUP BY product ORDER BY count(*) DESC`,
    [ownerId],
  );
  return res.rows.map((r) => ({
    product: r.product,
    units: Number(r.units),
    words: Number(r.words),
  }));
}

export async function listUnitsForProduct(
  ownerId: string,
  product: string,
): Promise<Pick<KnowledgeUnit, "id" | "title" | "domain" | "confidentiality" | "wordCount" | "path">[]> {
  const res = await query<{
    id: string;
    title: string;
    domain: string | null;
    confidentiality: string | null;
    word_count: number;
    path: string;
  }>(
    `SELECT id, title, domain, confidentiality, word_count, path
       FROM knowledge_units WHERE owner_id = $1 AND product = $2
       ORDER BY word_count DESC`,
    [ownerId, product],
  );
  return res.rows.map((r) => ({
    id: r.id,
    title: r.title,
    domain: r.domain ?? undefined,
    confidentiality: r.confidentiality ?? undefined,
    wordCount: r.word_count,
    path: r.path,
  }));
}

/** Units that came from one source ('zip' | 'gitlab' | 'github'), for the
 * "which came from where" drill-down. */
export async function listUnitsBySource(
  ownerId: string,
  source: KnowledgeSource,
): Promise<{ id: string; title: string; product?: string; path: string; wordCount: number }[]> {
  const res = await query<{
    id: string;
    title: string;
    product: string | null;
    path: string;
    word_count: number;
  }>(
    `SELECT id, title, product, path, word_count
       FROM knowledge_units WHERE owner_id = $1 AND source = $2
       ORDER BY product NULLS LAST, title ASC`,
    [ownerId, source],
  );
  return res.rows.map((r) => ({
    id: r.id,
    title: r.title,
    product: r.product ?? undefined,
    path: r.path,
    wordCount: r.word_count,
  }));
}

/** Remove every unit from one source ('zip' | 'gitlab' | 'github'), keeping the
 * other sources. Recomputes the corpus total. */
export async function deleteUnitsBySource(
  ownerId: string,
  source: KnowledgeSource,
): Promise<number> {
  await query("DELETE FROM knowledge_units WHERE owner_id = $1 AND source = $2", [ownerId, source]);
  const totalRes = await query<{ n: string }>(
    "SELECT count(*) AS n FROM knowledge_units WHERE owner_id = $1",
    [ownerId],
  );
  const total = Number(totalRes.rows[0]?.n ?? 0);
  await query("UPDATE knowledge_meta SET unit_count = $2 WHERE owner_id = $1", [ownerId, total]);
  return total;
}

export async function clearKnowledge(ownerId: string): Promise<void> {
  await query("DELETE FROM knowledge_units WHERE owner_id = $1", [ownerId]);
  await query("DELETE FROM knowledge_meta WHERE owner_id = $1", [ownerId]);
}

/* ── Selection for generation ────────────────────────────────────────── */

interface Candidate extends KnowledgeUnit {
  score: number;
}

const CONFIDENCE_RANK: Record<string, number> = { A: 3, B: 2, C: 1, D: 0 };
const DOMAIN_PRIORITY = [
  "product",
  "module-catalog",
  "module",
  "strategy",
  "commercial",
  "sales",
  "marketing",
  "company",
  "glossary",
];

/**
 * Pick the publish-safe units most relevant to (product, angle), within a token
 * budget. Uses embeddings when present, else a domain/confidence heuristic.
 */
export async function selectUnits(
  ownerId: string,
  config: AppConfig,
  product: string,
  angle: string | undefined,
  charBudget = 28_000,
): Promise<KnowledgeUnit[]> {
  const res = await query<{
    id: string;
    path: string;
    product: string | null;
    domain: string | null;
    confidence: string | null;
    confidentiality: string | null;
    title: string;
    body: string;
    word_count: number;
    embedding: number[] | null;
  }>(
    `SELECT id, path, product, domain, confidence, confidentiality, title, body,
            word_count, embedding
       FROM knowledge_units WHERE owner_id = $1 AND product = $2`,
    [ownerId, product],
  );

  // Publish-safety filter: drop restricted units, unsafe domains, and any unit
  // whose title/path signals internal-only content.
  const safe = res.rows.filter(
    (r) =>
      r.confidentiality !== "restricted" &&
      !(r.domain && UNSAFE_DOMAINS.has(r.domain)) &&
      !UNSAFE_TITLE.test(`${r.title} ${r.path}`),
  );
  if (!safe.length) return [];

  // Rank.
  let ranked: Candidate[];
  const queryText = [product, angle].filter(Boolean).join(" — ");
  const haveEmbeddings = safe.every((r) => Array.isArray(r.embedding));
  if (haveEmbeddings && config.openaiApiKey) {
    let qVec: number[] | null = null;
    try {
      qVec = await embedText(config.openaiApiKey, queryText);
    } catch {
      qVec = null;
    }
    ranked = safe
      .map((r) => ({
        ...toUnit(r),
        score: qVec ? cosineSimilarity(qVec, r.embedding as number[]) : 0,
      }))
      .sort((a, b) => b.score - a.score);
  } else {
    ranked = safe
      .map((r) => {
        const dp = r.domain ? DOMAIN_PRIORITY.indexOf(r.domain) : -1;
        const domainScore = dp === -1 ? 0 : (DOMAIN_PRIORITY.length - dp) / DOMAIN_PRIORITY.length;
        const confScore = (CONFIDENCE_RANK[r.confidence ?? "C"] ?? 1) / 3;
        return { ...toUnit(r), score: domainScore * 2 + confScore };
      })
      .sort((a, b) => b.score - a.score);
  }

  // Always float the product-identity unit to the top if present.
  ranked.sort((a, b) => identityRank(b) - identityRank(a) || 0);

  const chosen: KnowledgeUnit[] = [];
  let used = 0;
  for (const u of ranked) {
    if (used >= charBudget) break;
    const body = (u.body ?? "").slice(0, 5000);
    chosen.push({ ...u, body });
    used += body.length + (u.title?.length ?? 0);
  }
  return chosen;
}

function identityRank(u: { title?: string; path: string }): number {
  const s = `${u.title ?? ""} ${u.path}`.toLowerCase();
  if (s.includes("identity") && s.includes("purpose")) return 2;
  if (s.includes("capability") || s.includes("overview")) return 1;
  return 0;
}

function toUnit(r: {
  id: string;
  path: string;
  product: string | null;
  domain: string | null;
  confidence: string | null;
  confidentiality: string | null;
  title: string;
  body: string;
  word_count: number;
  embedding: number[] | null;
}): KnowledgeUnit {
  return {
    id: r.id,
    ownerId: "",
    path: r.path,
    product: r.product ?? undefined,
    domain: r.domain ?? undefined,
    confidence: r.confidence ?? undefined,
    confidentiality: r.confidentiality ?? undefined,
    title: r.title,
    body: r.body,
    wordCount: r.word_count,
    embedding: r.embedding ?? undefined,
  };
}

const SAFETY_PREAMBLE = `=== SOURCE: COMPANY KNOWLEDGE BASE (internal — write PUBLIC, marketing-safe copy) ===
The material below is the company's own internal knowledge base. Use it to be
ACCURATE and specific, but you are producing PUBLIC-FACING marketing content.
NEVER quote or reveal internal-only facts: defect or bug lists, open risks,
security/architecture internals, legal/registration details, financials or
internal pricing, client names, unreleased or roadmap features, employee/HR data,
or anything that reads as confidential. Do not invent facts that are not in the
knowledge base. If a detail is not marketing-appropriate, leave it out.`;

export function buildKnowledgeBlock(product: string, units: KnowledgeUnit[]): string {
  const body = units
    .map((u) => `## ${u.title}\n${(u.body ?? "").trim()}`)
    .join("\n\n---\n\n");
  return `${SAFETY_PREAMBLE}\n\n=== KNOWLEDGE ABOUT: ${product} ===\n${body}`;
}

/* ── Build + run a KB-grounded generation ────────────────────────────── */

export function knowledgeAgentIds(outputs: KnowledgeOutput[]): AgentId[] {
  const set = new Set<AgentId>();
  for (const o of outputs) for (const a of OUTPUT_BY_ID[o]?.agents ?? []) set.add(a);
  return sortAgents(set);
}

export interface KnowledgeGenerateInput {
  product: string;
  outputs: KnowledgeOutput[];
  angle?: string;
  contentLanguage?: ContentLanguage;
  brandProfileId?: string;
  /** Search intent — shapes structure + CTA. */
  intent?: BlogIntent;
  /** Primary keyword to target (natural, ~1–1.5% density). */
  keyword?: string;
  /** Target length in words (SCRIBE treats it as a hard requirement). */
  wordCount?: number;
  /** Let the writer use live web search for authoritative external links/citations. */
  webResearch?: boolean;
  /** WordPress site whose real pages internal links should point at. */
  wordpressSiteId?: string;
  /** Headless (Next.js / custom API) target; set this OR wordpressSiteId. */
  headlessSiteId?: string;
  /** Content-plan item this generation is written for (enables rewrite + auto-publish). */
  planItemId?: string;
}

const INTENT_GUIDE: Record<BlogIntent, string> = {
  informational:
    "Educate thoroughly and answer the query end to end. Lead with usefulness; keep the CTA soft (learn more / related reading).",
  commercial:
    "This is an evaluation-stage reader comparing options. Show differentiators, proof and use-cases; mid-funnel CTA (book a demo / start a trial).",
  transactional:
    "The reader is ready to act. Be specific and persuasive; strong, concrete CTA (sign up / get a quote / contact sales) with clear next steps.",
  navigational:
    "The reader is looking for this product/brand or a specific feature. Be precise about what it is and route them to the right page/feature.",
};

/**
 * The SEO + quality directives block. These are production instructions (not
 * company facts), so they live here rather than in the knowledge base: search
 * intent, keyword usage + soft density, target length, E-E-A-T, and internal /
 * external linking rules.
 */
function buildDirectivesBlock(
  input: KnowledgeGenerateInput,
  siteIndexBlock: string | null,
): string {
  const lines: string[] = ["=== SEO & WRITING DIRECTIVES ==="];
  if (input.intent) lines.push(`Search intent: ${input.intent} — ${INTENT_GUIDE[input.intent]}`);
  if (input.keyword?.trim()) {
    lines.push(
      `Primary keyword: "${input.keyword.trim()}" — use it naturally in the title, H1, introduction, at least one H2, the meta description and the conclusion. Aim for a light ~1–1.5% density; NEVER keyword-stuff — readability and E-E-A-T come first.`,
    );
  }
  if (input.wordCount) lines.push(`Target length: about ${input.wordCount} words.`);
  lines.push(
    "E-E-A-T: show real Experience and Expertise — concrete specifics, correct terminology, real examples and numbers drawn ONLY from the knowledge base. Be Authoritative and Trustworthy — attribute external claims to a source, never fabricate statistics, and avoid unsupported superlatives.",
  );
  if (siteIndexBlock) {
    lines.push(
      "Internal links: link to the REAL pages listed under SITE PAGES below, using descriptive anchor text. Never invent internal URLs.",
    );
  } else {
    lines.push(
      "Internal links: suggest natural internal-link anchors, but do not invent specific URLs (no site inventory is connected).",
    );
  }
  lines.push(
    input.webResearch
      ? "External links: use web search to find 1–3 current, authoritative, real external sources and link out with descriptive anchors. Standard dofollow links — do NOT add rel=\"nofollow\". Never fabricate a URL."
      : "External links: reference 1–3 authoritative external sources with descriptive anchors where they add credibility (standard dofollow — no rel=\"nofollow\"). Only use URLs you are confident are real; otherwise name the source without a link.",
  );
  return `${lines.join("\n")}${siteIndexBlock ? `\n\n${siteIndexBlock}` : ""}`;
}

/** Builds a draft run whose brief is auto-derived from the KB (no human brief). */
export async function buildKnowledgeRun(
  ownerId: string,
  config: AppConfig,
  input: KnowledgeGenerateInput,
): Promise<Run> {
  const agentIds = knowledgeAgentIds(input.outputs);
  if (!agentIds.length) throw new Error("Pick at least one output type.");

  const units = await selectUnits(ownerId, config, input.product, input.angle);
  if (!units.length) {
    throw new Error(
      `No publish-safe knowledge found for "${input.product}". Upload the knowledge base, or that product may only have internal-only units.`,
    );
  }

  const labels = input.outputs
    .map((o) => OUTPUT_BY_ID[o]?.label ?? o)
    .join(" + ");
  const kbBlock = buildKnowledgeBlock(input.product, units);
  const angleLine = input.angle?.trim() ? ` Angle/focus: ${input.angle.trim()}.` : "";

  // Real internal-link targets from the connected WordPress site (blog only).
  let siteIndexBlock: string | null = null;
  if (input.outputs.includes("blog")) {
    const site = resolvePublishSite(config, input.wordpressSiteId);
    if (site) {
      try {
        const pages = await buildSiteIndex(site);
        if (pages.length) siteIndexBlock = formatSiteIndexBlock(pages);
      } catch {
        siteIndexBlock = null;
      }
    }
  }

  const directives = buildDirectivesBlock(input, siteIndexBlock);
  const now = new Date().toISOString();
  const brief: Brief = {
    track: "custom",
    title: `${input.product} — ${labels}`,
    contentLanguage: input.contentLanguage ?? "English",
    brandProfileId: input.brandProfileId ?? "",
    objective: `Write ${labels.toLowerCase()} about ${input.product}${
      input.intent ? ` (${input.intent} intent)` : ""
    }, grounded entirely in the company knowledge base in Extra context.${angleLine} Do not invent facts.`,
    audience: `Prospective buyers and users of ${input.product}.`,
    product: input.product,
    offer: "",
    platform: "",
    format: labels,
    deadline: "",
    wordCount: input.wordCount,
    extraContext: `${kbBlock}\n\n${directives}`,
    agentIds,
    wordpressSiteId: input.headlessSiteId ? "" : input.wordpressSiteId,
    headlessSiteId: input.headlessSiteId,
    webResearch: input.webResearch,
    planItemId: input.planItemId,
    // Let POLISH's "CATEGORY & TAGS" pick the best existing WP category on
    // publish (falls back to the site default), and apply its tags.
    categoryAuto: true,
  };

  const run: Run = {
    id: newRunId(),
    ownerId,
    createdAt: now,
    updatedAt: now,
    status: "draft",
    brief,
    brand: resolveBrand(config, input.brandProfileId),
    steps: agentIds.map((id) => ({ agentId: id, status: "pending" as const, output: "" })),
    approvedByHuman: false,
  };
  return run;
}

/** When web research is on, turn on webSearch for the writer agents in the chain
 * so they can cite authoritative external links (ignored on providers without a
 * web tool, e.g. DeepSeek). Exported so a plan-item rewrite can honour the
 * original run's web-research choice. */
export function effectiveConfig(config: AppConfig, webResearch?: boolean): AppConfig {
  if (!webResearch) return config;
  const writers: AgentId[] = ["scribe", "copywriter", "caption"];
  const agents = { ...config.agents };
  for (const id of writers) {
    if (agents[id]) agents[id] = { ...agents[id], webSearch: true };
  }
  return { ...config, agents };
}

/** Builds, saves, and runs a KB generation to completion. */
export async function runKnowledgeGeneration(
  ownerId: string,
  config: AppConfig,
  input: KnowledgeGenerateInput,
): Promise<{ run: Run; deliverable: string }> {
  const run = await buildKnowledgeRun(ownerId, config, input);
  await saveRun(run);
  const runConfig = effectiveConfig(config, input.webResearch);
  for await (const _ of executePipeline(run, runConfig)) void _;
  const { body } = resolveDeliverable(run);
  // Score the finished article for AI-citation readiness so a written (not yet
  // published) plan item already shows its GEO score.
  try {
    run.geoScore = scoreArticleGeo(extractArticle(run));
    await saveRun(run);
  } catch {
    /* scoring is best-effort */
  }
  return { run, deliverable: body };
}
