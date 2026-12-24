import { cosineSimilarity, embedText, embedTexts } from "./embeddings";
import {
  getGraphPages,
  replaceGraphPages,
  saveGraphMeta,
} from "./store";
import {
  fetchSiteIndex,
  getEntryContent,
  siteOrigin,
  type SitePage,
} from "./wordpress";
import type {
  AppConfig,
  GraphHealth,
  GraphMeta,
  GraphOutboundLink,
  GraphPage,
  WordPressSite,
} from "./types";

/** Cap so one sync cannot hammer a large site or blow the embeddings budget. */
const MAX_PAGES = 300;
const FETCH_CONCURRENCY = 5;

/* ── URL + link parsing ──────────────────────────────────────────── */

/** Absolute, host-lowercased, trailing-slash- and query-stripped, for matching. */
export function normalizeUrl(href: string, origin: string): string | null {
  try {
    const u = new URL(href, origin);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    const path = u.pathname.replace(/\/+$/, "") || "/";
    return `${u.hostname.toLowerCase()}${path}`;
  } catch {
    return null;
  }
}

function hostOf(origin: string): string {
  try {
    return new URL(origin).hostname.toLowerCase();
  } catch {
    return origin.toLowerCase();
  }
}

const stripTags = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#8217;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Extracts same-site internal links (normalized URL + anchor text) from HTML. */
export function parseInternalLinks(
  html: string,
  origin: string,
): GraphOutboundLink[] {
  const host = hostOf(origin);
  const out: GraphOutboundLink[] = [];
  const seen = new Set<string>();
  const re = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const href = m[1];
    if (/^(mailto:|tel:|#|javascript:)/i.test(href)) continue;
    const norm = normalizeUrl(href, origin);
    if (!norm) continue;
    // Same-site only (relative links resolve to `host`; absolute must match).
    if (!norm.startsWith(host)) continue;
    const anchor = stripTags(m[2]).slice(0, 120);
    if (!anchor) continue;
    const key = `${norm}|${anchor.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ url: norm, anchor });
  }
  return out;
}

/* ── Sync ────────────────────────────────────────────────────────── */

async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      results[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * Crawls the site's published posts/pages via the WordPress REST API, parses the
 * internal links out of each, computes an embedding per page (when an OpenAI key
 * is set), stores the graph, and caches a health snapshot. Returns the meta.
 */
export async function syncContentGraph(
  config: AppConfig,
  userId: string,
  site: WordPressSite,
): Promise<GraphMeta> {
  const origin = siteOrigin(site);
  const index = (await fetchSiteIndex(site)).slice(0, MAX_PAGES);

  const outbound = await mapPool(index, FETCH_CONCURRENCY, async (p) => {
    const html = await getEntryContent(site, p.type, p.id).catch(() => null);
    return html ? parseInternalLinks(html, origin) : [];
  });

  // Embeddings (best effort — a lexical fallback is fine if this fails).
  let embeddings: number[][] | null = null;
  if (config.openaiApiKey) {
    try {
      embeddings = await embedTexts(
        config.openaiApiKey,
        index.map((p) => `${p.title}\n${p.excerpt}`.trim() || p.url),
      );
    } catch {
      embeddings = null;
    }
  }

  const now = new Date().toISOString();
  const pages: GraphPage[] = index.map((p, i) => ({
    id: `${userId}:${site.id}:${p.id}`,
    ownerId: userId,
    siteId: site.id,
    wpId: p.id,
    type: p.type,
    url: p.url,
    title: p.title,
    excerpt: p.excerpt,
    outbound: outbound[i] ?? [],
    embedding: embeddings?.[i],
    updatedAt: now,
  }));

  await replaceGraphPages(userId, site.id, pages);

  const health = computeHealth(pages, origin);
  const meta: GraphMeta = {
    ownerId: userId,
    siteId: site.id,
    lastSyncedAt: now,
    pageCount: pages.length,
    status: "ok",
    health,
  };
  await saveGraphMeta(meta);
  return meta;
}

/* ── Health ──────────────────────────────────────────────────────── */

function guessRole(page: GraphPage): "commercial" | "feature" | "blog" | "page" {
  const hay = `${page.url} ${page.title}`.toLowerCase();
  if (page.type === "page") {
    if (/pricing|demo|trial|contact|buy|signup|sign-up|get-started|book/.test(hay))
      return "commercial";
    if (/feature|product|solution|platform|service|use-case|industr/.test(hay))
      return "feature";
    return "page";
  }
  return "blog";
}

export function computeHealth(pages: GraphPage[], origin: string): GraphHealth {
  const host = hostOf(origin);
  const byUrl = new Map<string, GraphPage>();
  for (const p of pages) {
    const n = normalizeUrl(p.url, origin);
    if (n) byUrl.set(n, p);
  }

  const inbound = new Map<string, Set<string>>();
  const anchorTally = new Map<string, { anchor: string; url: string; count: number }>();
  const broken: GraphHealth["brokenInternalLinks"] = [];

  for (const page of pages) {
    const from = normalizeUrl(page.url, origin) ?? page.url;
    for (const link of page.outbound) {
      const target = link.url; // already normalized at parse time
      if (byUrl.has(target)) {
        if (target !== from) {
          const set = inbound.get(target) ?? new Set<string>();
          set.add(from);
          inbound.set(target, set);
        }
      } else if (target.startsWith(host)) {
        broken.push({
          source: page.url,
          sourceTitle: page.title,
          url: target,
          anchor: link.anchor,
        });
      }
      const key = `${link.anchor.toLowerCase()}|${target}`;
      const t = anchorTally.get(key) ?? { anchor: link.anchor, url: target, count: 0 };
      t.count++;
      anchorTally.set(key, t);
    }
  }

  const inboundCount = (p: GraphPage) =>
    inbound.get(normalizeUrl(p.url, origin) ?? "")?.size ?? 0;

  const posts = pages.filter((p) => p.type === "post");
  const orphans = posts
    .filter((p) => inboundCount(p) === 0)
    .map((p) => ({ url: p.url, title: p.title, type: p.type }));

  const weakMoneyPages = pages
    .filter((p) => {
      const role = guessRole(p);
      return (role === "commercial" || role === "feature") && inboundCount(p) < 2;
    })
    .map((p) => ({ url: p.url, title: p.title, inbound: inboundCount(p) }))
    .sort((a, b) => a.inbound - b.inbound);

  const overOptimizedAnchors = [...anchorTally.values()]
    .filter((a) => a.count >= 3)
    .sort((a, b) => b.count - a.count)
    .slice(0, 25);

  const totalInbound = posts.reduce((n, p) => n + inboundCount(p), 0);

  return {
    pageCount: pages.length,
    postCount: posts.length,
    hasEmbeddings: pages.some((p) => p.embedding && p.embedding.length > 0),
    orphans,
    weakMoneyPages,
    brokenInternalLinks: broken.slice(0, 100),
    overOptimizedAnchors,
    avgInboundPerPost: posts.length ? +(totalInbound / posts.length).toFixed(2) : 0,
    computedAt: new Date().toISOString(),
  };
}

/* ── Semantic relatedness (reverse-link candidate ranking) ───────── */

/**
 * Ranks existing posts by semantic similarity to `queryText`, for reverse-link
 * candidate selection. Returns null (so the caller can fall back to lexical
 * matching) when there is no graph, no embeddings stored, or no OpenAI key.
 */
export async function relatedPostsForText(
  config: AppConfig,
  userId: string,
  siteId: string,
  queryText: string,
  excludeUrl: string,
  topN = 4,
): Promise<SitePage[] | null> {
  if (!config.openaiApiKey) return null;
  const pages = await getGraphPages(userId, siteId);
  const withEmb = pages.filter(
    (p) => p.type === "post" && p.embedding && p.embedding.length > 0 && p.url !== excludeUrl,
  );
  if (withEmb.length < 3) return null;

  let queryEmbedding: number[];
  try {
    queryEmbedding = await embedText(config.openaiApiKey, queryText);
  } catch {
    return null;
  }

  return withEmb
    .map((p) => ({ p, score: cosineSimilarity(queryEmbedding, p.embedding!) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topN)
    .map(({ p }) => ({
      id: p.wpId,
      type: p.type,
      url: p.url,
      title: p.title,
      excerpt: p.excerpt,
      status: "publish",
      categories: [],
      date: p.updatedAt,
    }));
}
