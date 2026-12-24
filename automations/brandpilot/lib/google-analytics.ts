/**
 * Read-only GA4 (Analytics Data API) and Google Search Console (Search Analytics
 * API) clients, used to monitor how a published blog performs. Both take a
 * short-lived access token (see lib/google-oauth.ts getAccessToken). All parses
 * are defensive: partial data with an error note beats throwing.
 */

export interface GscMetrics {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  topQueries?: { query: string; clicks: number; impressions: number; position: number }[];
}

export interface Ga4Metrics {
  sessions: number;
  engagedSessions: number;
  engagementRate: number;
  avgEngagementTime: number;
  conversions: number;
}

/** GSC search performance for one exact page URL between two dates (YYYY-MM-DD). */
export async function fetchGscForUrl(opts: {
  accessToken: string;
  siteUrl: string;
  pageUrl: string;
  startDate: string;
  endDate: string;
}): Promise<GscMetrics> {
  const endpoint = `https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(
    opts.siteUrl,
  )}/searchAnalytics/query`;
  const headers = {
    Authorization: `Bearer ${opts.accessToken}`,
    "Content-Type": "application/json",
  };

  const post = async (body: unknown) => {
    const res = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`GSC ${res.status}: ${(await res.text()).slice(0, 160)}`);
    return (await res.json()) as {
      rows?: { keys?: string[]; clicks: number; impressions: number; ctr: number; position: number }[];
    };
  };

  const pageFilter = {
    dimensionFilterGroups: [
      { filters: [{ dimension: "page", operator: "equals", expression: opts.pageUrl }] },
    ],
  };

  // Aggregate row for the page.
  const totals = await post({
    startDate: opts.startDate,
    endDate: opts.endDate,
    ...pageFilter,
    rowLimit: 1,
  });
  const t = totals.rows?.[0];
  const metrics: GscMetrics = {
    clicks: t?.clicks ?? 0,
    impressions: t?.impressions ?? 0,
    ctr: t?.ctr ?? 0,
    position: t?.position ?? 0,
  };

  // Top queries the page ranks for.
  try {
    const q = await post({
      startDate: opts.startDate,
      endDate: opts.endDate,
      dimensions: ["query"],
      ...pageFilter,
      rowLimit: 10,
    });
    metrics.topQueries = (q.rows ?? []).map((r) => ({
      query: r.keys?.[0] ?? "",
      clicks: r.clicks,
      impressions: r.impressions,
      position: r.position,
    }));
  } catch {
    /* top queries are optional */
  }
  return metrics;
}

/** GA4 engagement metrics for one page path between two dates. */
export async function fetchGa4ForPath(opts: {
  accessToken: string;
  propertyId: string;
  pagePath: string;
  startDate: string;
  endDate: string;
}): Promise<Ga4Metrics> {
  const property = opts.propertyId.startsWith("properties/")
    ? opts.propertyId
    : `properties/${opts.propertyId}`;
  const res = await fetch(
    `https://analyticsdata.googleapis.com/v1beta/${property}:runReport`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${opts.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        dateRanges: [{ startDate: opts.startDate, endDate: opts.endDate }],
        dimensions: [{ name: "pagePath" }],
        metrics: [
          { name: "sessions" },
          { name: "engagedSessions" },
          { name: "engagementRate" },
          { name: "userEngagementDuration" },
          { name: "conversions" },
        ],
        dimensionFilter: {
          filter: {
            fieldName: "pagePath",
            stringFilter: { matchType: "EXACT", value: opts.pagePath },
          },
        },
        limit: 1,
      }),
    },
  );
  if (!res.ok) throw new Error(`GA4 ${res.status}: ${(await res.text()).slice(0, 160)}`);
  const data = (await res.json()) as {
    rows?: { metricValues?: { value?: string }[] }[];
  };
  const v = data.rows?.[0]?.metricValues?.map((m) => Number(m.value ?? 0)) ?? [];
  const sessions = v[0] ?? 0;
  const engagedSessions = v[1] ?? 0;
  const engagementRate = v[2] ?? 0;
  const engagementDuration = v[3] ?? 0;
  const conversions = v[4] ?? 0;
  return {
    sessions,
    engagedSessions,
    engagementRate,
    avgEngagementTime: sessions > 0 ? engagementDuration / sessions : 0,
    conversions,
  };
}

/** Lists GA4 properties the connected account can access (for the picker). */
export async function listGa4Properties(
  accessToken: string,
): Promise<{ id: string; name: string }[]> {
  const res = await fetch(
    "https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=200",
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  if (!res.ok) return [];
  const data = (await res.json()) as {
    accountSummaries?: {
      propertySummaries?: { property?: string; displayName?: string }[];
    }[];
  };
  const out: { id: string; name: string }[] = [];
  for (const acc of data.accountSummaries ?? []) {
    for (const p of acc.propertySummaries ?? []) {
      if (p.property) out.push({ id: p.property, name: p.displayName || p.property });
    }
  }
  return out;
}

/** Lists Search Console sites the connected account can access. */
export async function listGscSites(accessToken: string): Promise<string[]> {
  const res = await fetch("https://searchconsole.googleapis.com/webmasters/v3/sites", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return [];
  const data = (await res.json()) as { siteEntry?: { siteUrl: string }[] };
  return (data.siteEntry ?? []).map((s) => s.siteUrl);
}
