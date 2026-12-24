/**
 * Content decay detector.
 *
 * Finds already-published blogs that are losing Search traffic, by comparing a
 * recent window of Google Search Console clicks/impressions against the window
 * before it. Decaying posts are the first candidates to refresh (update stats,
 * add sections, re-publish) before they fade out of the index.
 *
 * Reuses BrandPilot's existing GSC access (lib/google-oauth getAccessToken +
 * the per-site gscSiteUrl). A lean totals-only query keeps the scan to one GSC
 * call per window per post.
 */

import { getAccessToken } from "./google-oauth";
import { listPublishedPosts } from "./activity";
import type { AppConfig } from "./types";

export interface DecayRow {
  runId: string;
  title: string;
  url: string;
  siteLabel: string;
  clicksBefore: number;
  clicksAfter: number;
  clicksPct: number;
  impressionsBefore: number;
  impressionsAfter: number;
  impressionsPct: number;
  positionBefore: number;
  positionAfter: number;
  recommendation: string;
}

export interface DecayResult {
  googleConnected: boolean;
  message?: string;
  scanned: number;
  window: { days: number; recent: [string, string]; previous: [string, string] };
  decaying: DecayRow[];
  skipped: { noGscSite: number; tooNew: number; lowTraffic: number };
  sitesWithoutGsc: string[];
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const pct = (before: number, after: number) =>
  before > 0 ? Math.round(((after - before) / before) * 100) : 0;

/** One GSC totals row for a page in a window — no per-query breakdown. */
async function gscTotals(opts: {
  accessToken: string;
  siteUrl: string;
  pageUrl: string;
  startDate: string;
  endDate: string;
}): Promise<{ clicks: number; impressions: number; position: number }> {
  const endpoint = `https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(
    opts.siteUrl,
  )}/searchAnalytics/query`;
  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${opts.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      startDate: opts.startDate,
      endDate: opts.endDate,
      rowLimit: 1,
      dimensionFilterGroups: [
        { filters: [{ dimension: "page", operator: "equals", expression: opts.pageUrl }] },
      ],
    }),
  });
  if (!res.ok) throw new Error(`GSC ${res.status}: ${(await res.text()).slice(0, 160)}`);
  const json = (await res.json()) as {
    rows?: { clicks: number; impressions: number; position: number }[];
  };
  const r = json.rows?.[0];
  return { clicks: r?.clicks ?? 0, impressions: r?.impressions ?? 0, position: r?.position ?? 0 };
}

function recommend(clicksPct: number, imprPct: number, posBefore: number, posAfter: number): string {
  if (imprPct <= -20 && posAfter > posBefore + 1) {
    return "Rankings are slipping and impressions are falling. Refresh the post: update facts and stats, add sections for new sub-topics, re-target the primary keyword, and re-publish with a fresh date.";
  }
  if (imprPct > -10) {
    return "Impressions held but clicks fell, so it is a title/CTR problem. Rewrite the title and meta description to be more compelling and update the intro.";
  }
  return "Search traffic is declining. Refresh the content with current data and examples, strengthen internal links to it, and re-publish.";
}

async function mapPool<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return out;
}

export async function detectContentDecay(
  ownerId: string,
  config: AppConfig,
  opts: { days?: number; declinePct?: number; minClicksBefore?: number; maxPosts?: number } = {},
): Promise<DecayResult> {
  const days = opts.days ?? 28;
  const declinePct = opts.declinePct ?? 20;
  const minClicksBefore = opts.minClicksBefore ?? 3;
  const maxPosts = opts.maxPosts ?? 40;

  // GSC lags ~2-3 days; anchor the recent window a few days back.
  const end = new Date(Date.now() - 3 * 86_400_000);
  const recentStart = new Date(end.getTime() - (days - 1) * 86_400_000);
  const prevEnd = new Date(recentStart.getTime() - 86_400_000);
  const prevStart = new Date(prevEnd.getTime() - (days - 1) * 86_400_000);
  const window = {
    days,
    recent: [ymd(recentStart), ymd(end)] as [string, string],
    previous: [ymd(prevStart), ymd(prevEnd)] as [string, string],
  };

  let accessToken = "";
  try {
    accessToken = await getAccessToken(config);
  } catch {
    return {
      googleConnected: false,
      message: "Google Search Console is not connected. Connect Google in Settings to scan for content decay.",
      scanned: 0,
      window,
      decaying: [],
      skipped: { noGscSite: 0, tooNew: 0, lowTraffic: 0 },
      sitesWithoutGsc: [],
    };
  }

  const gscBySite = new Map(config.wordpressSites.map((s) => [s.id, s.gscSiteUrl]));
  const posts = await listPublishedPosts(ownerId, { limit: 300 });

  const skipped = { noGscSite: 0, tooNew: 0, lowTraffic: 0 };
  const sitesWithoutGsc = new Set<string>();

  // Eligible = published before the previous window started (so both windows
  // had the post live) and on a site that has a GSC property configured.
  const eligible = posts.filter((p) => {
    const gsc = gscBySite.get(p.siteId);
    if (!gsc) {
      skipped.noGscSite++;
      if (p.siteLabel) sitesWithoutGsc.add(p.siteLabel);
      return false;
    }
    if (p.publishedAt && new Date(p.publishedAt) > prevStart) {
      skipped.tooNew++;
      return false;
    }
    return true;
  }).slice(0, maxPosts);

  const rows = await mapPool(eligible, 5, async (p): Promise<DecayRow | null> => {
    const siteUrl = gscBySite.get(p.siteId)!;
    try {
      const [before, after] = await Promise.all([
        gscTotals({ accessToken, siteUrl, pageUrl: p.link, startDate: window.previous[0], endDate: window.previous[1] }),
        gscTotals({ accessToken, siteUrl, pageUrl: p.link, startDate: window.recent[0], endDate: window.recent[1] }),
      ]);
      if (before.clicks < minClicksBefore) {
        skipped.lowTraffic++;
        return null;
      }
      const clicksPct = pct(before.clicks, after.clicks);
      if (clicksPct > -declinePct) return null; // not decaying enough
      return {
        runId: p.runId,
        title: p.title,
        url: p.link,
        siteLabel: p.siteLabel,
        clicksBefore: before.clicks,
        clicksAfter: after.clicks,
        clicksPct,
        impressionsBefore: before.impressions,
        impressionsAfter: after.impressions,
        impressionsPct: pct(before.impressions, after.impressions),
        positionBefore: Math.round(before.position * 10) / 10,
        positionAfter: Math.round(after.position * 10) / 10,
        recommendation: recommend(clicksPct, pct(before.impressions, after.impressions), before.position, after.position),
      };
    } catch {
      return null; // one page failing must not sink the whole scan
    }
  });

  const decaying = rows
    .filter((r): r is DecayRow => r !== null)
    .sort((a, b) => b.clicksBefore - b.clicksAfter - (a.clicksBefore - a.clicksAfter));

  return {
    googleConnected: true,
    scanned: eligible.length,
    window,
    decaying,
    skipped,
    sitesWithoutGsc: [...sitesWithoutGsc],
  };
}
