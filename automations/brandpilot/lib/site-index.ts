import { fetchSiteIndex, type SitePage } from "./wordpress";
import type { WordPressSite } from "./types";

/**
 * The site's live URL inventory, formatted as a prompt block. This is what turns
 * internal linking from "guess a plausible URL" into "link to a page that
 * actually exists": every agent that suggests an internal link, checks for
 * cannibalization, or plans reverse links reads from this list. Following the
 * SEO automation blueprint, the agent is told to link on relevance and page
 * role — not blind keyword match — and never to invent a URL not listed here.
 */

/** Rough page-role guess from the URL, so the agent can weigh link priority. */
function guessRole(page: SitePage): string {
  const u = page.url.toLowerCase();
  const t = page.title.toLowerCase();
  if (page.type === "page") {
    if (/pricing|demo|trial|contact|buy|signup|sign-up|get-started|book/.test(u + t))
      return "commercial";
    if (/feature|product|solution|platform|service|use-case|industr/.test(u + t))
      return "feature/solution";
    return "page";
  }
  if (/\bvs\b|alternative|comparison|compare|best-|top-/.test(u + t))
    return "comparison";
  return "blog";
}

export async function buildSiteIndex(
  site: WordPressSite,
): Promise<SitePage[]> {
  return fetchSiteIndex(site);
}

export function formatSiteIndexBlock(pages: SitePage[]): string {
  if (!pages.length) {
    return "=== EXISTING SITE CONTENT ===\nNo existing posts/pages could be read from the site. Only link internally to a URL that appears in the brief or research, and note that the site inventory was unavailable.";
  }

  const byRole = new Map<string, SitePage[]>();
  for (const p of pages) {
    const role = guessRole(p);
    const bucket = byRole.get(role) ?? [];
    bucket.push(p);
    byRole.set(role, bucket);
  }

  const lines: string[] = [
    "=== EXISTING SITE CONTENT (real URLs on this site — the ONLY valid internal-link targets) ===",
    `Total indexed: ${pages.length}. Group order reflects typical link priority (commercial > feature/solution > pillar/blog).`,
    "",
    "INTERNAL LINKING RULES (binding):",
    "- Link only to a URL listed below, and only when it genuinely helps the reader's next question or clarifies the current topic. Relevance first; never link on keyword match alone.",
    "- Priority when relevant: commercial/money page → feature/solution page → closely related blog → comparison page. Do not link to a page just because it is important if it is not topically relevant.",
    "- Anchor text must be descriptive and natural (e.g. \"employee monitoring software\"), never \"click here\" / \"read more\" / \"learn more\", and never keyword-stuffed. Do not repeat the same exact anchor to the same URL more than once in the article.",
    "- Spread links across the body; no forced link in the first paragraph, and at most 2 contextual links in any one paragraph.",
    "- CANNIBALIZATION: if a listed URL already targets this article's primary keyword/intent, recommend REFRESH of that URL instead of a competing new page, and name it.",
    "",
  ];

  const order = ["commercial", "feature/solution", "page", "comparison", "blog"];
  for (const role of order) {
    const group = byRole.get(role);
    if (!group?.length) continue;
    lines.push(`## ${role.toUpperCase()} (${group.length})`);
    for (const p of group.slice(0, 60)) {
      lines.push(
        `- ${p.title} — ${p.url}${p.excerpt ? `\n  ${p.excerpt}` : ""}`,
      );
    }
    lines.push("");
  }

  return lines.join("\n");
}
