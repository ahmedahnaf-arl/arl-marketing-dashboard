import { markdownToBlocks, type ResolvedMedia } from "./markdown";
import type { Run } from "./types";

/**
 * Locating the shippable output inside an agent's markdown. Shared by the .docx
 * exporter and the WordPress draft push so both agree on what "the deliverable"
 * means for a given run.
 */

/**
 * The fixed top-level section names each agent's prompt asks for. A section can
 * contain a whole article with its own `##` headings, so we cannot stop at "the
 * next heading" — we stop only when we reach a *named sibling* section.
 */
const SECTION_NAMES: Record<string, string[]> = {
  scribe: ["ARTICLE META", "OUTLINE", "ARTICLE", "INTERNAL LINK SUGGESTIONS", "CTA"],
  polish: [
    "URL SLUG",
    "META TAGS",
    "IMAGE ALT TEXT",
    "INTERNAL LINKS",
    "EXTERNAL LINKS",
    "FAQ SCHEMA",
    "CATEGORY & TAGS",
    "PRE-PUBLISH QA CHECKLIST",
  ],
  qc: ["VERDICT", "DIMENSION REVIEW", "ISSUES FOUND", "CORRECTED CONTENT"],
  approver: [
    "APPROVAL STATUS",
    "FINAL PACKAGE",
    "STAKEHOLDER SIGN-OFF CHECKLIST",
    "OPEN RISKS",
  ],
  herald: [
    "WORDPRESS DRAFT",
    "FEATURED IMAGE BRIEF",
    "INDEXING PLAN",
    "REVERSE INTERNAL LINKING PLAN",
    "POST-PUBLISH CHECKLIST",
  ],
};

export function section(
  markdown: string | undefined,
  name: string,
  agentId: string,
): string | null {
  if (!markdown) return null;
  const siblings = (SECTION_NAMES[agentId] ?? []).filter(
    (s) => s.toUpperCase() !== name.toUpperCase(),
  );
  const headingText = (line: string) =>
    /^#{1,3}\s+(.*?)\s*$/.exec(line.trim())?.[1] ?? null;

  const lines = markdown.split("\n");
  const start = lines.findIndex(
    (l) => headingText(l)?.toUpperCase() === name.toUpperCase(),
  );
  if (start === -1) return null;

  const body: string[] = [];
  for (let i = start + 1; i < lines.length; i++) {
    const h = headingText(lines[i])?.toUpperCase();
    if (h && siblings.some((s) => s.toUpperCase() === h)) break;
    body.push(lines[i]);
  }
  return body.join("\n").trim() || null;
}

/**
 * Section headings that are planning scaffolding or internal notes — NEVER part
 * of the published article. The article body ends at the first of these. FAQ is
 * deliberately NOT here: the FAQ is real article content and must be kept.
 */
const NON_ARTICLE_HEADINGS = [
  "ARTICLE META", "OUTLINE", "INTERNAL LINK SUGGESTIONS", "INTERNAL LINKS",
  "EXTERNAL LINKS", "CTA", "PRE-PUBLISH CHECKLIST", "PRE-PUBLISH QA CHECKLIST",
  "EDITOR NOTE", "EDITORIAL NOTE", "FEATURED IMAGE BRIEF", "FEATURED IMAGE",
  "IMAGE ALT TEXT", "FAQ SCHEMA", "CANNIBALIZATION AUDIT", "INDEXING PLAN",
  "REVERSE INTERNAL LINKING PLAN", "POST-PUBLISH CHECKLIST", "META TAGS",
  "URL SLUG", "CATEGORY & TAGS", "VERDICT", "DIMENSION REVIEW", "ISSUES FOUND",
  "CORRECTED CONTENT",
];

function isNonArticleHeading(name: string): boolean {
  const u = name.toUpperCase().trim();
  return NON_ARTICLE_HEADINGS.some(
    (s) => u === s || u.startsWith(s + " ") || u.startsWith(s + ":") || u.startsWith(s + " ("),
  );
}

/** An inline internal marker an agent may leave in the prose (not a heading). */
function isInternalMarkerLine(line: string): boolean {
  const t = line.trim().replace(/^[>*\s]+/, "").replace(/\*\*/g, "");
  return (
    /^(EDITOR(IAL)? NOTE|VIDEO NEEDED|IMAGE NEEDED|IMAGE PROMPT|NEEDS DATA|TODO)\b/i.test(t) ||
    /^\[(IMAGE|VIDEO|NEEDS DATA|TODO)\b/i.test(t)
  );
}

/**
 * The clean, publishable article body. SCRIBE emits "## ARTICLE META",
 * "## OUTLINE", "## ARTICLE", and SENTRY echoes the whole document (plus editor
 * notes, a PRE-PUBLISH CHECKLIST, a CTA block and inline "VIDEO NEEDED" / "EDITOR
 * NOTE" markers) into its CORRECTED CONTENT. Only the article prose + FAQ should
 * ship. This starts at the "## ARTICLE" section (or the first H1 if that marker
 * is absent), stops at the first scaffolding/internal heading, and drops inline
 * internal marker lines — so none of that reaches the live post.
 */
function cleanArticleBody(md: string): string {
  if (!md) return md;
  const lines = md.split("\n");
  const headingName = (l: string) => /^#{1,6}\s+(.*?)\s*$/.exec(l.trim())?.[1] ?? null;

  let start = lines.findIndex((l) => headingName(l)?.toUpperCase() === "ARTICLE");
  if (start !== -1) start += 1;
  else {
    const h1 = lines.findIndex((l) => /^#\s+\S/.test(l.trim()));
    start = h1 !== -1 ? h1 : 0;
  }

  const kept: string[] = [];
  for (let i = start; i < lines.length; i++) {
    const name = headingName(lines[i]);
    if (name && isNonArticleHeading(name)) break;
    if (isInternalMarkerLine(lines[i])) continue;
    kept.push(lines[i]);
  }
  return kept.join("\n").trim();
}

/**
 * Remove em dashes, en dashes and double hyphens from body/meta text — the house
 * style forbids them. Em/en dashes and "--" used as punctuation become a comma;
 * a "---" horizontal rule (no word on both sides) is left intact.
 */
function stripFancyDashes(text: string): string {
  if (!text) return text;
  let t = text
    .replace(/[ \t]*[—–][ \t]*/g, ", ") // em / en dash
    .replace(/(\S)[ \t]*--[ \t]*(\S)/g, "$1, $2"); // inline double hyphen
  // tidy artifacts: " ," ", ," ",." → clean
  t = t.replace(/ +,/g, ",").replace(/,\s*,/g, ",").replace(/,([.!?;:)])/g, "$1");
  return t;
}

export const outputOf = (run: Run, id: string) =>
  run.steps.find((s) => s.agentId === id)?.output;

/** Pulls a single labelled value like "- **Meta title:** Foo (58)". */
function labelled(
  block: string | null | undefined,
  label: string,
): string | undefined {
  if (!block) return undefined;
  const re = new RegExp(`^[-*\\s]*\\*\\*${label}[:\\*]*\\*\\*\\s*:?\\s*(.+)$`, "im");
  const raw = re.exec(block)?.[1]?.trim();
  if (!raw) return undefined;
  return raw
    .replace(/\s*\(\d+\s*(characters?|chars?)\)\s*$/i, "") // drop "(58 characters)"
    .replace(/\s*\(\d+\)\s*$/, "")
    .replace(/^[`"']|[`"']$/g, "")
    .trim();
}

export interface DraftFields {
  title: string;
  content: string;
  slug?: string;
  metaTitle?: string;
  metaDescription?: string;
  focusKeyword?: string;
}

/**
 * The run's deliverable in a CMS-neutral form: `markdown` is the article body
 * exactly as the agents wrote it, before any target-specific rendering. Every
 * publish adapter (WordPress blocks, headless HTML, docx) starts here so they
 * all agree on what "the article" is.
 */
export interface Article {
  title: string;
  markdown: string;
  slug?: string;
  metaTitle?: string;
  metaDescription?: string;
  focusKeyword?: string;
}

/**
 * Pulls the article out of the run. Prefers HERALD's assembled body, then the
 * QC-corrected article, then SCRIBE's raw draft. No rendering happens here —
 * that is each adapter's job.
 */
export function extractArticle(run: Run): Article {
  const herald = outputOf(run, "herald");
  const polish = outputOf(run, "polish");
  const qc = outputOf(run, "qc");
  const scribe = outputOf(run, "scribe");

  const heraldDraft = section(herald, "WORDPRESS DRAFT", "herald");

  const markdown = stripFancyDashes(
    cleanArticleBody(
      (
        subsection(heraldDraft, "Body") ??
        section(qc, "CORRECTED CONTENT", "qc") ??
        section(scribe, "ARTICLE", "scribe") ??
        scribe ??
        ""
      ).trim(),
    ),
  );

  const metaBlock = section(polish, "META TAGS", "polish");
  const rankMath = subsection(heraldDraft, "Rank Math fields");

  const title =
    subsection(heraldDraft, "Post title") ??
    firstHeading(markdown) ??
    run.brief.title ??
    "Untitled draft";

  const dash = (v: string | undefined) => (v ? stripFancyDashes(v) : v);

  return {
    title: stripFancyDashes(stripMarkdown(title)),
    markdown,
    slug:
      cleanSlug(subsection(heraldDraft, "Slug")) ??
      cleanSlug(section(polish, "URL SLUG", "polish")),
    metaTitle: dash(
      labelled(rankMath, "Meta title") ?? labelled(metaBlock, "Meta title"),
    ),
    metaDescription: dash(
      labelled(rankMath, "Meta description") ??
        labelled(metaBlock, "Meta description"),
    ),
    focusKeyword:
      labelled(rankMath, "Focus keyword") ??
      labelled(metaBlock, "Focus keyword \\(Rank Math\\)") ??
      labelled(metaBlock, "Focus keyword"),
  };
}

/**
 * The shippable body for a run, in markdown, plus which agent produced it.
 * Prefers the Approver's package, falls back down the chain if a step was
 * skipped, failed, or blocked. Shared by the .docx exporter and the in-app
 * deliverable preview so both show the exact same "Part 1".
 */
export function resolveDeliverable(run: Run): { body: string; source: string } {
  // Planner runs have no single "deliverable" agent — the blueprint is the four
  // planner steps read in order.
  const plannerParts = [
    outputOf(run, "architect"),
    outputOf(run, "mapper"),
    outputOf(run, "briefer"),
    outputOf(run, "roadmap"),
  ].filter((p): p is string => Boolean(p?.trim()));
  if (plannerParts.length) {
    return {
      body: plannerParts.join("\n\n---\n\n"),
      source: "Planner chain — campaign execution blueprint",
    };
  }

  const approver = outputOf(run, "approver");
  const qc = outputOf(run, "qc");

  // On the SEO track HERALD assembles the final body, so it outranks the QC
  // draft. The social track has no HERALD and falls through to SEAL.
  const heraldDraft = section(outputOf(run, "herald"), "WORDPRESS DRAFT", "herald");
  if (heraldDraft) {
    return { body: heraldDraft, source: "HERALD AGENT — WordPress draft package" };
  }

  // When the Approver blocks a run it fills FINAL PACKAGE with "Not packaged"
  // and a redo list — that belongs in the checklist, not here.
  const packaged = section(approver, "FINAL PACKAGE", "approver");
  if (packaged && !/not packaged/i.test(packaged)) {
    return { body: packaged, source: "SEAL AGENT — approved package" };
  }

  const corrected = section(qc, "CORRECTED CONTENT", "qc");
  if (corrected) {
    return {
      body: stripFancyDashes(cleanArticleBody(corrected)),
      source:
        "SENTRY AGENT — QC-corrected draft. NOT approved; check the review before publishing.",
    };
  }

  const article = outputOf(run, "scribe");
  if (article) {
    return {
      body: stripFancyDashes(cleanArticleBody(section(article, "ARTICLE", "scribe") ?? article)),
      source: "SCRIBE AGENT — draft article (not reviewed)",
    };
  }

  const copy = outputOf(run, "copywriter");
  const caption = outputOf(run, "caption");
  if (copy || caption) {
    return {
      body: [
        copy && `### Creative Copy\n\n${copy}`,
        caption && `### Caption\n\n${caption}`,
      ]
        .filter(Boolean)
        .join("\n\n"),
      source: "FORGE + ECHO AGENT — drafts (not reviewed)",
    };
  }

  return {
    body: "_No deliverable was produced yet. Check the agent outputs below for where the run stopped._",
    source: "none",
  };
}

/**
 * One-line verdict for the status banner. The social track ends at SEAL, which
 * states an approval status; the SEO track ends at HERALD, so the verdict comes
 * from SENTRY's QC review instead.
 */
export function approvalLine(run: Run): { text: string; blocked: boolean } {
  // Autopilot has no QC — readiness is its review/publish/retry state.
  if (run.brief.track === "autopilot") {
    if (run.published) {
      return { text: `PUBLISHED LIVE — ${run.published.link}`, blocked: false };
    }
    if (run.status === "failed") {
      if (run.retry?.at) {
        return {
          text: `FAILED — auto-retrying at ${new Date(run.retry.at).toLocaleString()} (attempt ${run.retry.count}/3)${
            run.retry.lastError ? ` · ${run.retry.lastError}` : ""
          }`,
          blocked: true,
        };
      }
      return {
        text: `RUN FAILED${run.retry ? " — gave up after retries" : ""}${
          run.retry?.lastError ? ` · ${run.retry.lastError}` : ""
        }.`,
        blocked: true,
      };
    }
    if (run.reviewStatus === "cancelled") {
      return { text: "Publishing cancelled — this run will not go live.", blocked: true };
    }
    if (run.reviewStatus === "pending") {
      return {
        text: run.publishAfter
          ? `READY — pending review; auto-publishes ${new Date(run.publishAfter).toLocaleString()} unless you act.`
          : "READY — pending review.",
        blocked: false,
      };
    }
    if (run.status === "running" || run.status === "draft") {
      return { text: "Running — writing and preparing the post…", blocked: false };
    }
    return { text: "Ready.", blocked: false };
  }

  if (run.status === "failed") {
    return { text: "RUN FAILED — the pipeline stopped early.", blocked: true };
  }

  const approval = section(outputOf(run, "approver"), "APPROVAL STATUS", "approver");
  const firstApprovalLine = approval?.split("\n").find((l) => l.trim())?.trim();
  if (firstApprovalLine) {
    return {
      text: firstApprovalLine,
      blocked: /blocked|reject/i.test(firstApprovalLine),
    };
  }

  const verdict = section(outputOf(run, "qc"), "VERDICT", "qc");
  const verdictLine = verdict?.split("\n").find((l) => l.trim())?.trim();
  if (verdictLine) {
    return {
      text: `QC verdict: ${verdictLine}`,
      blocked: /reject|fail/i.test(verdictLine),
    };
  }

  // Pipelines with no QC/approval step (e.g. the planner) — completion is the
  // only signal there is, so treat a finished run as ready.
  if (run.status === "completed") {
    return { text: "Plan complete — review before you brief the teams.", blocked: false };
  }

  return { text: "No QC verdict was recorded for this run.", blocked: true };
}

/** One rendered deliverable for the in-app preview. */
export interface OutputDeliverable {
  title: string;
  body: string;
  source: string;
  meta?: [string, string | undefined][];
}

/**
 * Extract the deliverable for a single selected output (unified "Studio" runs).
 * Each output pulls from the agents its chain produces; returns null when that
 * output's content was not produced (agent skipped or the run stopped early).
 */
export function deliverableForOutput(
  run: Run,
  id: string,
): OutputDeliverable | null {
  switch (id) {
    case "seo-blog": {
      const a = extractArticle(run);
      if (!a.markdown.trim()) return null;
      return {
        title: a.title,
        body: a.markdown,
        source: "SEO blog article",
        meta: [
          ["Slug", a.slug],
          ["Meta title", a.metaTitle],
          ["Meta description", a.metaDescription],
          ["Focus keyword", a.focusKeyword],
        ],
      };
    }
    case "keyword-research": {
      const q = outputOf(run, "quarry");
      const r = outputOf(run, "recon");
      const body = [
        q && `## Keyword cluster\n\n${q}`,
        r && `## SERP analysis & outline\n\n${r}`,
      ]
        .filter(Boolean)
        .join("\n\n");
      return body.trim()
        ? { title: "Keyword research", body, source: "QUARRY + RECON" }
        : null;
    }
    case "social-post": {
      const packaged = section(
        outputOf(run, "approver"),
        "FINAL PACKAGE",
        "approver",
      );
      const body =
        packaged && !/not packaged/i.test(packaged)
          ? packaged
          : [
              outputOf(run, "copywriter") &&
                `### Creative copy\n\n${outputOf(run, "copywriter")}`,
              outputOf(run, "caption") &&
                `### Caption\n\n${outputOf(run, "caption")}`,
            ]
              .filter(Boolean)
              .join("\n\n");
      return body.trim()
        ? { title: "Social post", body, source: "SEAL / FORGE + ECHO" }
        : null;
    }
    case "caption": {
      const c = outputOf(run, "caption");
      return c?.trim() ? { title: "Caption", body: c, source: "ECHO" } : null;
    }
    case "creative-copy": {
      const c = outputOf(run, "copywriter");
      return c?.trim()
        ? { title: "Creative copy", body: c, source: "FORGE" }
        : null;
    }
  }
  return null;
}

/**
 * WordPress-shaped fields. Same article as {@link extractArticle}, with the body
 * rendered to Gutenberg block markup — WordPress stores content verbatim, so raw
 * markdown would show literal `##` and `**` in the editor.
 */
export function extractDraftFields(
  run: Run,
  media: Map<number, ResolvedMedia> = new Map(),
): DraftFields {
  const article = extractArticle(run);
  const { markdown, ...rest } = article;
  return { ...rest, content: markdownToBlocks(markdown, media) };
}

/**
 * The `###` subsections HERALD writes inside WORDPRESS DRAFT. Needed as a fixed
 * list for the same reason SECTION_NAMES is: the Body subsection holds a whole
 * article whose own `###` headings must not be mistaken for the end of it.
 */
const HERALD_DRAFT_SUBSECTIONS = [
  "Post title",
  "Slug",
  "Category & tags",
  "Body",
  "Rank Math fields",
];

/** Reads a `### Heading` block inside an already-extracted section. */
function subsection(block: string | null, name: string): string | undefined {
  if (!block) return undefined;
  const siblings = HERALD_DRAFT_SUBSECTIONS.filter(
    (s) => s.toLowerCase() !== name.toLowerCase(),
  );
  const lines = block.split("\n");
  const headingText = (line: string) =>
    /^#{3,4}\s+(.*?)\s*$/.exec(line.trim())?.[1] ?? null;

  const start = lines.findIndex(
    (l) => headingText(l)?.toLowerCase() === name.toLowerCase(),
  );
  if (start === -1) return undefined;

  const body: string[] = [];
  for (let i = start + 1; i < lines.length; i++) {
    const h = headingText(lines[i])?.toLowerCase();
    if (h && siblings.some((s) => s.toLowerCase() === h)) break;
    body.push(lines[i]);
  }
  return body.join("\n").trim() || undefined;
}

function firstHeading(markdown: string): string | undefined {
  return /^#\s+(.+)$/m.exec(markdown)?.[1]?.trim();
}

function stripMarkdown(text: string): string {
  return text.replace(/^#+\s*/, "").replace(/\*\*/g, "").trim();
}

function cleanSlug(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const first = value.split("\n").find((l) => l.trim());
  if (!first) return undefined;
  return (
    first
      .replace(/`/g, "")
      .replace(/^[-*\s]+/, "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "") || undefined
  );
}
