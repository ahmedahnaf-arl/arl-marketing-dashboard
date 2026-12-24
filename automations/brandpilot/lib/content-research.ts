import { listCompetitors, upsertCompetitors } from "./competitors";
import { runAgent } from "./providers";
import type { AgentConfig, AppConfig, ProductCompetitor } from "./types";

/**
 * The multi-step content-research pipeline behind the Knowledge-tab planner:
 * GAP RESEARCH → AUDIENCE MATCH → ANGLE/POSITION, plus competitor discovery and
 * a blog-count suggestion. The knowledge base is always priority #1; competitors
 * come from the KB, live web search, and the operator's manual list. Kept
 * separate from content-planner.ts (which owns persistence + the no-repeat dedup
 * loop) so there is a single import direction and no cycle.
 */

export const BLOG_TYPES = [
  "How-to guide",
  "Listicle",
  "Comparison",
  "Deep-dive guide",
  "Problem/solution",
  "Product education",
  "Industry trend / thought leadership",
  "Checklist / template",
];

/* ── Provider selection ──────────────────────────────────────────────── */

/** Strongest grounded model (no web needed): OpenAI → Anthropic → DeepSeek. */
function strongPick(config: AppConfig): { agent: AgentConfig; key: string } {
  if (config.openaiApiKey)
    return {
      agent: { provider: "openai", model: "gpt-5.5", effort: "high", webSearch: false, extraInstructions: "" },
      key: config.openaiApiKey,
    };
  if (config.anthropicApiKey)
    return {
      agent: { provider: "anthropic", model: "claude-opus-4-8", effort: "high", webSearch: false, extraInstructions: "" },
      key: config.anthropicApiKey,
    };
  return {
    agent: { provider: "deepseek", model: "deepseek-chat", effort: "high", webSearch: false, extraInstructions: "" },
    key: config.deepseekApiKey,
  };
}

/** Web-capable model, or null when only DeepSeek is available (no hosted web). */
function webPick(config: AppConfig): { agent: AgentConfig; key: string } | null {
  if (config.openaiApiKey)
    return {
      agent: { provider: "openai", model: "gpt-5.5", effort: "high", webSearch: true, extraInstructions: "" },
      key: config.openaiApiKey,
    };
  if (config.anthropicApiKey)
    return {
      agent: { provider: "anthropic", model: "claude-opus-4-8", effort: "high", webSearch: true, extraInstructions: "" },
      key: config.anthropicApiKey,
    };
  return null;
}

/* ── JSON helpers (mirror content-planner.parseCandidates) ───────────── */

function extractJson(text: string, open: "[" | "{", close: "]" | "}"): string {
  let raw = text.trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
  if (fence) raw = fence[1].trim();
  const start = raw.indexOf(open);
  const end = raw.lastIndexOf(close);
  if (start !== -1 && end > start) raw = raw.slice(start, end + 1);
  return raw;
}

function parseJsonArray<T>(text: string): T[] {
  try {
    const arr = JSON.parse(extractJson(text, "[", "]"));
    return Array.isArray(arr) ? (arr as T[]) : [];
  } catch {
    return [];
  }
}

function parseJsonObject<T>(text: string): T | null {
  try {
    const obj = JSON.parse(extractJson(text, "{", "}"));
    return obj && typeof obj === "object" ? (obj as T) : null;
  } catch {
    return null;
  }
}

/** The competitor block fed to research agents (the "use ONLY these" guardrail). */
export function competitorBlock(list: { name: string; url?: string }[]): string {
  if (!list.length) return "";
  const items = list
    .slice(0, 25)
    .map((c) => (c.url ? `- ${c.name} — ${c.url}` : `- ${c.name}`))
    .join("\n");
  return `=== COMPETITORS TO ANALYZE (use ONLY these; do not invent others) ===\n${items}`;
}

/* ── 1. Competitor discovery (KB extraction + web) ───────────────────── */

export type DiscoverMode = "web" | "kb";

export async function discoverCompetitors(
  ownerId: string,
  config: AppConfig,
  product: string,
  kbBlock: string,
  mode: DiscoverMode = "web",
  region?: string,
): Promise<ProductCompetitor[]> {
  const norm = (a: { name?: string; url?: string; note?: string }) => ({
    name: String(a.name ?? "").trim(),
    url: a.url ? String(a.url).trim() : undefined,
    note: a.note ? String(a.note).trim() : undefined,
  });

  if (mode === "kb") {
    // KB-only: extract competitors explicitly named in the knowledge base. No
    // web, no outside knowledge.
    const { agent, key } = strongPick(config);
    const system = `You are a competitive-intelligence analyst. From the company KNOWLEDGE BASE provided, extract ONLY the competitor products or companies that are explicitly named or referenced in it. Do NOT add competitors from the web or your own outside knowledge, and do NOT invent any. If none are named, return an empty array [].
Return STRICT JSON only — an array, no prose, no code fence:
[{"name":"...","url":"https://... (only if the KB gives one, else omit)","note":"one short line from the KB"}]`;
    const user = `${kbBlock}\n\n=== TASK ===\nList the competitors NAMED in this knowledge base for "${product}". STRICT JSON only.`;
    try {
      const res = await runAgent({ config: agent, system, user, apiKey: key, onDelta: () => {} });
      const items = parseJsonArray<{ name?: string; url?: string; note?: string }>(res.text)
        .map(norm)
        .filter((a) => a.name);
      if (items.length) await upsertCompetitors(ownerId, product, items, "kb");
    } catch {
      /* keep whatever is stored */
    }
    return listCompetitors(ownerId, product);
  }

  // Web mode: discover current competitors in the category (plus any named in KB).
  const { agent, key } = webPick(config) ?? strongPick(config);
  const web = agent.webSearch;
  const regionLine = region?.trim()
    ? ` Prioritise real competitors that operate in or serve ${region.trim()}; include a few notable global players only if directly relevant to buyers there.`
    : "";
  const system = `You are a competitive-intelligence researcher for a B2B software company. Identify DIRECT competitors for ONE product.
1) Extract any competitor products or companies explicitly named in the company knowledge base provided.
2) ${web ? "Use web search to find 3–8 more real, current competitors in this product's category." : "From your own knowledge, list 3–8 more likely competitors in this product's category."}${regionLine}
Only real, verifiable companies. Do not invent. Return STRICT JSON only — an array, no prose, no code fence:
[{"name":"...","url":"https://... (omit if unsure)","note":"one short line on what they offer","fromKb":true|false}]`;
  const user = `${kbBlock}\n\n=== TASK ===\nList competitors for "${product}"${region?.trim() ? ` in ${region.trim()}` : ""}. STRICT JSON only.`;

  try {
    const res = await runAgent({ config: agent, system, user, apiKey: key, onDelta: () => {} });
    const arr = parseJsonArray<{ name?: string; url?: string; note?: string; fromKb?: boolean }>(res.text);
    const kb = arr.filter((a) => a.fromKb).map(norm).filter((a) => a.name);
    const disc = arr.filter((a) => !a.fromKb).map(norm).filter((a) => a.name);
    if (kb.length) await upsertCompetitors(ownerId, product, kb, "kb");
    if (disc.length) await upsertCompetitors(ownerId, product, disc, "discovered");
  } catch {
    /* discovery failed → keep whatever is already stored */
  }
  return listCompetitors(ownerId, product);
}

/* ── 2. Blog-count suggestion ────────────────────────────────────────── */

export async function suggestBlogCount(
  config: AppConfig,
  kbBlock: string,
  competitors: string,
): Promise<{ suggested: number; reasoning: string }> {
  const { agent, key } = strongPick(config);
  const system = `You are an SEO content strategist. Recommend how many blog posts a B2B software company should publish for ONE product in ONE month, based on the depth and breadth of its knowledge base and the competitive gaps. Pick a realistic, focused number (usually 4–16). Return STRICT JSON only: {"suggested": <integer>, "reasoning": "one sentence"}.`;
  const user = `${kbBlock}\n\n${competitors}\n\n=== TASK ===\nHow many blogs this month? STRICT JSON only.`;
  try {
    const res = await runAgent({
      config: { ...agent, effort: "medium" },
      system,
      user,
      apiKey: key,
      onDelta: () => {},
    });
    const obj = parseJsonObject<{ suggested?: number; reasoning?: string }>(res.text);
    const n = Math.max(1, Math.min(30, Math.round(Number(obj?.suggested) || 8)));
    return { suggested: n, reasoning: String(obj?.reasoning ?? "") };
  } catch {
    return { suggested: 8, reasoning: "" };
  }
}

/* ── 3. GAP → AUDIENCE → ANGLE research ──────────────────────────────── */

export interface ContentAngle {
  gap: string;
  pain: string;
  angle: string;
}

export async function researchAngles(
  config: AppConfig,
  product: string,
  kbBlock: string,
  competitors: string,
  audienceNotes?: string,
): Promise<ContentAngle[]> {
  const { agent, key } = webPick(config) ?? strongPick(config);
  const web = agent.webSearch;
  const system = `You are a senior positioning strategist for a B2B software company. Produce differentiated content angles in a strict 3-step process, grounded FIRST in the knowledge base (priority #1) and then the competitor list.
STEP 1 — GAP RESEARCH: ${web ? "Use web search plus the competitor list to see what every competitor claims, then " : "From the competitor list and your knowledge, "}find the angles NOBODY in the category owns.
STEP 2 — AUDIENCE MATCH: keep only gaps that map to the target audience's REAL pain; drop the rest.
STEP 3 — ANGLE / POSITION: for each surviving gap, write ONE differentiated positioning line (e.g. "Hospital ERP, not software").
Do not invent product features. Return STRICT JSON only — an array, no prose, no code fence:
[{"gap":"what nobody covers","pain":"the buyer pain it maps to","angle":"the differentiated one-liner"}]`;
  const user = `${kbBlock}\n\n${competitors}${
    audienceNotes ? `\n\nAUDIENCE NOTES: ${audienceNotes}` : ""
  }\n\n=== TASK ===\nProduce differentiated angles for "${product}". STRICT JSON only.`;
  try {
    const res = await runAgent({ config: agent, system, user, apiKey: key, onDelta: () => {} });
    return parseJsonArray<ContentAngle>(res.text)
      .map((a) => ({
        gap: String(a.gap ?? "").trim(),
        pain: String(a.pain ?? "").trim(),
        angle: String(a.angle ?? "").trim(),
      }))
      .filter((a) => a.angle);
  } catch {
    return [];
  }
}

/* ── 4. Cluster angles into blog topics (STRICT JSON, dedup happens in
 *       content-planner via parseCandidates) ────────────────────────── */

export async function clusterTopics(
  config: AppConfig,
  product: string,
  kbBlock: string,
  angles: ContentAngle[],
  need: number,
  avoid: string[],
  theme?: string,
): Promise<string> {
  const { agent, key } = strongPick(config);
  const anglesBlock = angles.length
    ? `\n\n=== DIFFERENTIATED ANGLES (build topics around these) ===\n${angles
        .map((a) => `- ANGLE: ${a.angle} | GAP: ${a.gap} | PAIN: ${a.pain}`)
        .join("\n")}`
    : "";
  const avoidBlock = avoid.length
    ? `\n\n=== ALREADY EXISTS — DO NOT REPEAT OR REWORD ANY OF THESE ===\n${avoid
        .map((t) => `- ${t}`)
        .join("\n")}`
    : "";
  const themeLine = theme?.trim() ? `\nTheme/focus: ${theme.trim()}.` : "";
  const system = `You are a senior SEO content strategist. Turn the differentiated angles into a mixed cluster of NEW blog topics for ONE product, grounded ONLY in the company knowledge base. Mix search intents and blog types (${BLOG_TYPES.join(", ")}).
Rules:
- Every idea must be genuinely NEW and distinct from the existing list AND from each other. No rephrasing.
- Ground every idea in real capabilities — do NOT invent features.
- PUBLIC marketing content: never expose internal-only facts (defects, risks, security internals, legal, financials, client names, unreleased features).
- Each idea has a clear target keyword/phrase, a specific angle, and a search intent (informational|commercial|navigational|transactional).
Return STRICT JSON only — an array, no prose, no code fence:
[{"title":"...","blogType":"...","intent":"informational|commercial|navigational|transactional","targetKeyword":"...","angle":"one sentence","rationale":"why it wins, one sentence"}]`;
  const user = `${kbBlock}${anglesBlock}${avoidBlock}\n\n=== TASK ===\nPropose ${need} NEW blog idea(s) for "${product}".${themeLine}\nReturn STRICT JSON only.`;
  const res = await runAgent({ config: agent, system, user, apiKey: key, onDelta: () => {} });
  return res.text;
}
