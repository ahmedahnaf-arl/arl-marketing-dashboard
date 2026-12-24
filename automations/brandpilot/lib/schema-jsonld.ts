import type { Article } from "./deliverable";

/**
 * Deterministic JSON-LD (schema.org) for a finished blog, injected into the
 * published post so Google rich results and AI answer engines can read a
 * structured BlogPosting plus an FAQPage built from the article's own FAQ.
 *
 * This does not depend on the LLM's FAQ snippet (which is not reliably
 * published) or on any SEO plugin being present. The script is emitted inside a
 * Gutenberg Custom HTML block; `<` is escaped so it cannot break out of the
 * surrounding <script> tag.
 */

export interface SchemaInput {
  article: Article;
  brandName?: string;
  /** Publisher / site URL (brand website, else the WordPress site URL). */
  siteUrl?: string;
  authorName?: string;
  /** Featured image URL, when one was uploaded. */
  imageUrl?: string;
  /** ISO datePublished; defaults to now. */
  datePublished?: string;
  /** The post's own URL, when known. */
  pageUrl?: string;
}

/** Strip the markdown that would otherwise leak into schema plain-text fields. */
function stripMd(s: string): string {
  return s
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[#>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Pull question/answer pairs out of the article. Prefers an explicit FAQ
 * section; otherwise falls back to any H3 question headings (how SCRIBE writes
 * its FAQ). An answer is the prose between a question and the next question or
 * section boundary.
 */
export function parseFaqs(markdown: string): { question: string; answer: string }[] {
  const lines = (markdown ?? "").split("\n");
  const faqStart = lines.findIndex((l) =>
    /^#{2,4}\s+(faq|faqs|frequently asked questions)\b/i.test(l.trim()),
  );

  const isQuestion = (l: string) => {
    const h = /^#{3,4}\s+(.*\?)\s*$/.exec(l.trim());
    if (h) return stripMd(h[1]);
    const b = /^\*\*(.+\?)\*\*\s*$/.exec(l.trim());
    if (b) return stripMd(b[1]);
    return null;
  };
  const isSectionBreak = (l: string) => /^##\s+/.test(l.trim());

  // Scope: inside the FAQ section if we found one, else the whole doc.
  const from = faqStart === -1 ? 0 : faqStart + 1;
  const faqs: { question: string; answer: string }[] = [];
  let current: { question: string; answer: string[] } | null = null;

  for (let i = from; i < lines.length; i++) {
    const line = lines[i];
    // A new H2 ends an explicit FAQ section.
    if (faqStart !== -1 && isSectionBreak(line)) break;
    const q = isQuestion(line);
    if (q) {
      if (current) faqs.push({ question: current.question, answer: stripMd(current.answer.join(" ")) });
      current = { question: q, answer: [] };
      continue;
    }
    if (current && line.trim()) current.answer.push(line);
  }
  if (current) faqs.push({ question: current.question, answer: stripMd(current.answer.join(" ")) });

  return faqs.filter((f) => f.question && f.answer).slice(0, 10);
}

/** Build the schema.org @graph for the post, or null if there is nothing useful. */
export function buildSchemaGraph(input: SchemaInput): Record<string, unknown> | null {
  const { article } = input;
  const headline = stripMd(article.title || "").slice(0, 110);
  if (!headline) return null;

  const now = input.datePublished || new Date().toISOString();
  const publisher = input.brandName
    ? {
        "@type": "Organization",
        name: input.brandName,
        ...(input.siteUrl ? { url: input.siteUrl } : {}),
      }
    : undefined;

  const blogPosting: Record<string, unknown> = {
    "@type": "BlogPosting",
    headline,
    ...(article.metaDescription ? { description: stripMd(article.metaDescription) } : {}),
    ...(input.imageUrl ? { image: input.imageUrl } : {}),
    datePublished: now,
    dateModified: now,
    author: { "@type": "Organization", name: input.authorName || input.brandName || "Editorial Team" },
    ...(publisher ? { publisher } : {}),
    ...(input.pageUrl ? { mainEntityOfPage: { "@type": "WebPage", "@id": input.pageUrl } } : {}),
  };

  const graph: Record<string, unknown>[] = [blogPosting];

  const faqs = parseFaqs(article.markdown);
  if (faqs.length >= 2) {
    graph.push({
      "@type": "FAQPage",
      mainEntity: faqs.map((f) => ({
        "@type": "Question",
        name: f.question,
        acceptedAnswer: { "@type": "Answer", text: f.answer },
      })),
    });
  }

  return { "@context": "https://schema.org", "@graph": graph };
}

/**
 * A Gutenberg Custom HTML block carrying the JSON-LD, ready to append to the
 * WordPress post content. `<` is escaped so the JSON cannot close the script
 * tag early. Returns "" when there is no graph.
 */
export function buildSchemaHtmlBlock(graph: Record<string, unknown> | null): string {
  if (!graph) return "";
  const json = JSON.stringify(graph).replace(/</g, "\\u003c");
  return `\n<!-- wp:html -->\n<script type="application/ld+json">${json}</script>\n<!-- /wp:html -->\n`;
}

/** Convenience: build the injectable HTML block straight from the inputs. */
export function buildSchemaBlockFor(input: SchemaInput): string {
  try {
    return buildSchemaHtmlBlock(buildSchemaGraph(input));
  } catch {
    return "";
  }
}
