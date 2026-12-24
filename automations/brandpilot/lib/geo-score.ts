import type { Article } from "./deliverable";
import type { GeoScore } from "./types";

/**
 * GEO / AEO citation-readiness scorer.
 *
 * A deterministic heuristic (no LLM call) that rates how quotable a finished
 * article is for AI answer engines — Google AI Overviews, Perplexity, and
 * ChatGPT. It reads only the article markdown + its meta, extracts observable
 * editorial signals (answer-first intro, inline source citations, sourced vs
 * unsourced statistics, clean heading hierarchy, entity definitions, extractable
 * lists/tables, an FAQ, images), scores three engines on their own rubric, and
 * blends them (AI Overview 40%, Perplexity 35%, ChatGPT 25%) into one 0-100
 * readiness number plus the highest-impact fixes.
 *
 * This is an editorial readiness heuristic, NOT a probability that any engine
 * will actually cite the page. Adapted from the MIT-licensed claude-blog
 * ai_citation_score.py model.
 */

const ENGINE_WEIGHTS = { aiOverview: 0.4, perplexity: 0.35, chatgpt: 0.25 } as const;

interface Signals {
  inlineCitations: number;
  uniqueSources: number;
  sourcedStats: number;
  unsourcedStats: number;
  h1Count: number;
  h2Count: number;
  cleanHierarchy: boolean;
  answerFirst: boolean;
  entityDefinitions: number;
  selfContainedSections: number;
  tables: number;
  listItems: number;
  hasFaq: boolean;
  images: number;
  hasTitle: boolean;
  hasMetaDescription: boolean;
}

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

/** Award the points of the highest threshold the count reaches. */
function band(count: number, bands: [number, number][]): number {
  let score = 0;
  for (const [threshold, points] of bands) if (count >= threshold) score = points;
  return score;
}

const LINK_RE = /\[[^\]]+\]\((https?:\/\/[^)\s]+)\)/g;
const STAT_RE =
  /(\d+(?:\.\d+)?\s?%)|(\$\s?\d[\d,]*)|(\b\d[\d,]*\s?(?:million|billion|trillion|thousand|percent|users|customers|companies|businesses|hours|days|weeks|months|years|times|x)\b)/i;
const ATTRIB_RE =
  /\b(according to|per |source:|sources:|reports?|study|studies|survey|research|data (?:from|by)|statistics|et al\.)\b|\(\s*\d{4}\s*\)/i;
const DEF_RE = /\b(is|are|refers to|means|stands for|is defined as)\s+(a |an |the |\w)/i;
const BACKREF_RE = /^(this|that|these|those|it|they|he|she|here|there)\b/i;

function stripForText(md: string): string {
  // Drop fenced code and image markers so prose heuristics are not skewed.
  return md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[IMAGE:[^\]]*\]/gi, " ");
}

function analyze(article: Article): Signals {
  const md = article.markdown ?? "";
  const text = stripForText(md);
  const lines = md.split("\n");

  // External source links + unique domains.
  const domains = new Set<string>();
  let inlineCitations = 0;
  for (const m of md.matchAll(LINK_RE)) {
    inlineCitations++;
    try {
      domains.add(new URL(m[1]).hostname.replace(/^www\./, ""));
    } catch {
      /* ignore an unparseable URL */
    }
  }

  // Statistics, split sourced vs unsourced by sentence.
  const sentences = text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  let sourcedStats = 0;
  let unsourcedStats = 0;
  for (const s of sentences) {
    if (!STAT_RE.test(s)) continue;
    if (/\]\(https?:\/\//.test(s) || ATTRIB_RE.test(s)) sourcedStats++;
    else unsourcedStats++;
  }

  // Headings + hierarchy.
  const headings = lines
    .map((l) => /^(#{1,6})\s+(.*)$/.exec(l.trim()))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ level: m[1].length, text: m[2].trim() }));
  const h1Count = headings.filter((h) => h.level === 1).length;
  const h2Count = headings.filter((h) => h.level === 2).length;
  const hasH4Plus = headings.some((h) => h.level >= 4);
  let sawH2 = false;
  let orphanH3 = false;
  for (const h of headings) {
    if (h.level === 2) sawH2 = true;
    if (h.level === 3 && !sawH2) orphanH3 = true;
  }
  const cleanHierarchy = h1Count <= 1 && !hasH4Plus && !orphanH3 && h2Count >= 1;

  // Answer-first: a real, concise intro paragraph before the first H2.
  const firstH2 = md.search(/^##\s+/m);
  const intro = stripForText(firstH2 > -1 ? md.slice(0, firstH2) : md)
    .replace(/^#\s+.*$/m, "")
    .trim();
  const introPara = intro.split(/\n{2,}/).map((p) => p.trim()).find((p) => p.length > 0) ?? "";
  const introWords = introPara.split(/\s+/).filter(Boolean).length;
  const answerFirst = introWords >= 15 && introWords <= 130;

  // Entity definitions (capped) — "X is a ...", "X refers to ...".
  let entityDefinitions = 0;
  for (const s of sentences) {
    if (entityDefinitions >= 6) break;
    const head = s.replace(/\*\*/g, "").slice(0, 80);
    if (DEF_RE.test(head)) entityDefinitions++;
  }

  // Self-contained sections: each H2 whose first paragraph stands on its own.
  const blocks = md.split(/^##\s+/m).slice(1);
  let selfContainedSections = 0;
  for (const b of blocks) {
    const body = stripForText(b).split("\n").slice(1).join("\n").trim();
    const firstPara = body.split(/\n{2,}/).map((p) => p.trim()).find((p) => p && !/^[-*|#]/.test(p));
    if (!firstPara) continue;
    const sent = firstPara.split(/(?<=[.!?])\s+/).filter(Boolean);
    if (sent.length >= 2 && !BACKREF_RE.test(firstPara)) selfContainedSections++;
  }

  // Extractable structures.
  const tables = lines.filter((l) => /\|/.test(l) && /^\s*\|?[\s:|-]*-{3,}[\s:|-]*\|?\s*$/.test(l)).length;
  const listItems = lines.filter((l) => /^\s*([-*+]\s+|\d+\.\s+)/.test(l)).length;

  const hasFaq =
    /^#{2,3}\s+(faq|frequently asked questions)/im.test(md) ||
    headings.filter((h) => h.text.trim().endsWith("?")).length >= 3;

  const images =
    (md.match(/!\[[^\]]*\]\([^)]*\)/g)?.length ?? 0) + (md.match(/\[IMAGE:/gi)?.length ?? 0);

  return {
    inlineCitations,
    uniqueSources: domains.size,
    sourcedStats,
    unsourcedStats,
    h1Count,
    h2Count,
    cleanHierarchy,
    answerFirst,
    entityDefinitions,
    selfContainedSections,
    tables,
    listItems,
    hasFaq,
    images,
    hasTitle: Boolean(article.title?.trim() || article.metaTitle?.trim()),
    hasMetaDescription: Boolean(article.metaDescription?.trim()),
  };
}

/* ── Per-engine factor scores (each caps at 100) ─────────────────────── */

function scoreAiOverview(s: Signals) {
  let source = band(s.inlineCitations, [[1, 8], [2, 12], [3, 15]]);
  if (s.sourcedStats > 0 && s.unsourcedStats === 0) source += 10;
  else if (s.sourcedStats > 0 || s.unsourcedStats === 0) source += 5;
  source = Math.max(0, Math.min(25, source - Math.min(10, s.unsourcedStats * 2)));

  let purpose = 0;
  if (s.hasTitle) purpose += 5;
  if (s.answerFirst) purpose += 5;
  if (s.cleanHierarchy) purpose += 4;
  if (s.h2Count >= 1) purpose += 2;
  purpose += band(s.entityDefinitions, [[1, 2], [2, 4]]);
  purpose = Math.min(20, purpose);

  let useful = band(s.selfContainedSections, [[1, 6], [2, 10], [3, 12]]);
  useful += band(s.tables + s.listItems, [[1, 4], [3, 8]]);
  useful = Math.min(20, useful);

  let schema = 0;
  if (s.hasFaq) schema += 10;
  if (s.hasMetaDescription) schema += 3;
  if (s.hasTitle) schema += 2;
  schema = Math.min(15, schema);

  const crawl = 10;
  let media = band(s.images, [[1, 5], [2, 8], [3, 10]]);
  media = Math.min(10, media);

  return {
    total: clamp(source + purpose + useful + schema + crawl + media),
    gaps: {
      sources: 25 - source,
      clarity: 20 - purpose,
      usefulness: 20 - useful,
      schema: 15 - schema,
      media: 10 - media,
    },
  };
}

function scorePerplexity(s: Signals) {
  const citations = band(s.inlineCitations, [[1, 8], [2, 15], [3, 22], [5, 30]]);
  // Without source tiers, approximate authority from citation volume.
  const authority = band(s.inlineCitations, [[1, 10], [2, 16], [3, 22], [4, 25]]);
  let stats =
    s.sourcedStats === 0 && s.unsourcedStats === 0
      ? 15
      : band(s.sourcedStats, [[1, 10], [2, 16], [3, 21], [4, 25]]);
  stats = Math.max(0, stats - Math.min(10, s.unsourcedStats * 3));
  const diversity = band(s.uniqueSources, [[1, 3], [2, 6], [3, 10]]);
  const useful = Math.min(10, band(s.selfContainedSections, [[1, 4], [2, 7], [3, 8]]));

  return {
    total: clamp(citations + authority + stats + diversity + useful),
    gaps: {
      sources: 30 - citations,
      authority: 25 - authority,
      stats: 25 - stats,
      diversity: 10 - diversity,
    },
  };
}

function scoreChatgpt(s: Signals) {
  let source = band(s.inlineCitations, [[1, 8], [2, 15], [3, 20]]);
  if (s.unsourcedStats === 0) source += 5;
  source = Math.min(25, source);

  let purpose = 0;
  if (s.hasTitle) purpose += 5;
  if (s.answerFirst) purpose += 5;
  if (s.cleanHierarchy) purpose += 5;
  if (s.h2Count >= 1) purpose += 5;

  let utility = band(s.selfContainedSections, [[1, 7], [2, 12], [3, 15]]);
  utility += band(s.tables + s.listItems, [[1, 3], [2, 5]]);
  utility = Math.min(20, utility);

  const entity = band(s.entityDefinitions, [[1, 7], [2, 12], [3, 15]]);
  const extract = Math.min(10, s.tables * 4 + band(s.listItems, [[3, 3], [6, 6]]));
  const crawl = 10;

  return {
    total: clamp(source + purpose + utility + entity + extract + crawl),
    gaps: {
      sources: 25 - source,
      clarity: 20 - purpose,
      utility: 20 - utility,
      entity: 15 - entity,
      extract: 10 - extract,
    },
  };
}

/** Top (up to 3) plain-English fixes, ranked by how many weighted points they unlock. */
function recommend(s: Signals): string[] {
  const recs: { text: string; impact: number }[] = [];
  const add = (impact: number, text: string) => {
    if (impact > 0) recs.push({ text, impact });
  };

  add(
    (s.inlineCitations < 2 ? 20 : 0) + s.unsourcedStats * 4,
    s.unsourcedStats > 0
      ? "Add a credible source link next to each statistic, or drop the number. Unsourced stats hurt AI-citation readiness the most."
      : "Add 2 to 3 inline links to authoritative sources. Answer engines cite pages that cite their own sources.",
  );
  add(s.hasFaq ? 0 : 14, "Add an FAQ section with 3 to 5 question headings and short direct answers, so it can win snippets and FAQ schema.");
  add(s.answerFirst ? 0 : 10, "Open with a 2 to 3 sentence direct answer to the main question before any background, so an engine can lift it as the answer.");
  add(s.tables + s.listItems < 3 ? 10 : 0, "Add at least one comparison table or bullet list that summarizes the key points in an extractable form.");
  add(s.entityDefinitions < 2 ? 8 : 0, "Define the key terms and entities plainly (X is a ...), so the model knows exactly what the page is about.");
  add(s.selfContainedSections < 2 ? 8 : 0, "Make each section stand on its own: let the first sentence state the section's point without relying on the one before it.");
  add(s.cleanHierarchy ? 0 : 6, "Fix the heading structure: one H1, H2 for each section, H3 only under an H2, and no skipped levels.");

  recs.sort((a, b) => b.impact - a.impact);
  return recs.slice(0, 3).map((r) => r.text);
}

/** Score a finished article for AI-citation readiness. Never throws on odd input. */
export function scoreArticleGeo(article: Article): GeoScore {
  const signals = analyze(article);
  const ai = scoreAiOverview(signals);
  const px = scorePerplexity(signals);
  const gpt = scoreChatgpt(signals);
  const overall = clamp(
    ai.total * ENGINE_WEIGHTS.aiOverview +
      px.total * ENGINE_WEIGHTS.perplexity +
      gpt.total * ENGINE_WEIGHTS.chatgpt,
  );
  return {
    overall,
    engines: { aiOverview: ai.total, perplexity: px.total, chatgpt: gpt.total },
    signals,
    recommendations: recommend(signals),
    computedAt: new Date().toISOString(),
  };
}
