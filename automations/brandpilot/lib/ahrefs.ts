/**
 * Ahrefs API v3 client — read-only, used to give QUARRY and RECON real numbers
 * instead of estimates. Verified working on a Lite plan; each call costs ~50
 * units, so a full SEO run spends roughly 200–300 of the monthly budget.
 */
const BASE = "https://api.ahrefs.com/v3";

export interface AhrefsKeyword {
  keyword: string;
  volume: number | null;
  difficulty: number | null;
  cpc?: number | null;
}

export interface SerpPosition {
  position: number;
  url: string | null;
  title: string | null;
}

export interface RankingKeyword {
  keyword: string;
  best_position: number | null;
  best_position_url: string | null;
  volume: number | null;
}

export interface AhrefsData {
  seed: AhrefsKeyword | null;
  ideas: AhrefsKeyword[];
  serp: SerpPosition[];
  ownRankings: RankingKeyword[];
  errors: string[];
  unitsRemaining: number | null;
}

async function call<T>(
  path: string,
  params: Record<string, string>,
  apiKey: string,
): Promise<T> {
  const url = `${BASE}${path}?${new URLSearchParams(params).toString()}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`${path} → ${res.status} ${(await res.text()).slice(0, 200)}`);
  }
  return (await res.json()) as T;
}

/**
 * Gathers everything the SEO agents need in one pass. Individual failures are
 * collected rather than thrown — partial Ahrefs data is far better than none,
 * and the agents are told exactly what is missing.
 */
export async function fetchSeoData(opts: {
  apiKey: string;
  seedKeyword: string;
  country: string;
  domain?: string;
}): Promise<AhrefsData> {
  const { apiKey, seedKeyword, country, domain } = opts;
  const data: AhrefsData = {
    seed: null,
    ideas: [],
    serp: [],
    ownRankings: [],
    errors: [],
    unitsRemaining: null,
  };
  const today = new Date().toISOString().slice(0, 10);

  const tasks: Promise<void>[] = [
    call<{ keywords: AhrefsKeyword[] }>(
      "/keywords-explorer/overview",
      {
        select: "keyword,volume,difficulty,cpc",
        country,
        keywords: seedKeyword,
      },
      apiKey,
    )
      .then((r) => {
        data.seed = r.keywords?.[0] ?? null;
      })
      .catch((e) => {
        data.errors.push(`keyword overview: ${e.message}`);
      }),

    call<{ keywords: AhrefsKeyword[] }>(
      "/keywords-explorer/matching-terms",
      {
        select: "keyword,volume,difficulty",
        country,
        keywords: seedKeyword,
        match_mode: "terms",
        limit: "40",
        order_by: "volume:desc",
      },
      apiKey,
    )
      .then((r) => {
        data.ideas = r.keywords ?? [];
      })
      .catch((e) => {
        data.errors.push(`matching terms: ${e.message}`);
      }),

    call<{ positions: SerpPosition[] }>(
      "/serp-overview/serp-overview",
      {
        select: "url,title,position",
        country,
        keyword: seedKeyword,
        top_positions: "10",
      },
      apiKey,
    )
      .then((r) => {
        // The API repeats position 1 for SERP features with a null url.
        data.serp = (r.positions ?? []).filter((p) => p.url);
      })
      .catch((e) => {
        data.errors.push(`serp overview: ${e.message}`);
      }),

    call<{ limits_and_usage: { units_limit_workspace: number; units_usage_workspace: number } }>(
      "/subscription-info/limits-and-usage",
      {},
      apiKey,
    )
      .then((r) => {
        const l = r.limits_and_usage;
        data.unitsRemaining = l.units_limit_workspace - l.units_usage_workspace;
      })
      .catch(() => {}),
  ];

  if (domain) {
    tasks.push(
      call<{ keywords: RankingKeyword[] }>(
        "/site-explorer/organic-keywords",
        {
          select: "keyword,best_position,best_position_url,volume",
          target: hostOf(domain),
          country,
          date: today,
          mode: "subdomains",
          limit: "100",
          order_by: "volume:desc",
        },
        apiKey,
      )
        .then((r) => {
          data.ownRankings = r.keywords ?? [];
        })
        .catch((e) => {
        data.errors.push(`organic keywords: ${e.message}`);
      }),
    );
  }

  await Promise.all(tasks);
  return data;
}

function hostOf(url: string): string {
  try {
    return new URL(url.startsWith("http") ? url : `https://${url}`).hostname;
  } catch {
    return url.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  }
}

const num = (n: number | null | undefined) =>
  n === null || n === undefined ? "—" : String(n);

/** Formats the data as a prompt block the SEO agents can read directly. */
export function formatAhrefsBlock(
  data: AhrefsData,
  seedKeyword: string,
  domain?: string,
): string {
  const lines: string[] = [
    "=== AHREFS DATA (authoritative — do not contradict or re-estimate these numbers) ===",
  ];

  lines.push(
    `\nSeed keyword: ${seedKeyword}`,
    data.seed
      ? `  volume=${num(data.seed.volume)}  difficulty=${num(data.seed.difficulty)}  cpc=${num(data.seed.cpc)}`
      : "  (no data returned)",
  );

  if (data.ideas.length) {
    lines.push("\nRelated keywords (volume / difficulty):");
    for (const k of data.ideas.slice(0, 30)) {
      lines.push(`  ${k.keyword} — ${num(k.volume)} / ${num(k.difficulty)}`);
    }
  }

  if (data.serp.length) {
    lines.push("\nCurrent top-ranking pages for the seed keyword:");
    data.serp.slice(0, 10).forEach((p, i) => {
      lines.push(`  ${i + 1}. ${p.title ?? "(untitled)"} — ${p.url}`);
    });
  }

  if (domain) {
    const relevant = matchOwnRankings(data.ownRankings, seedKeyword);
    lines.push(`\nPages already ranking on ${hostOf(domain)} for related terms:`);
    if (relevant.length) {
      for (const k of relevant.slice(0, 15)) {
        lines.push(
          `  "${k.keyword}" → position ${num(k.best_position)} — ${k.best_position_url}`,
        );
      }
      lines.push(
        "  ⚠ If one of these already targets the seed keyword, recommend REFRESH rather than a new article.",
      );
    } else {
      lines.push("  None found — a new article will not cannibalize existing pages.");
    }
  }

  if (data.errors.length) {
    lines.push(
      "\nData that could NOT be retrieved (say so explicitly rather than guessing):",
      ...data.errors.map((e) => `  - ${e}`),
    );
  }

  return lines.join("\n");
}

/** Loose overlap on significant words — enough to surface cannibalization risk. */
function matchOwnRankings(
  rankings: RankingKeyword[],
  seedKeyword: string,
): RankingKeyword[] {
  const seedWords = seedKeyword
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 3);
  if (!seedWords.length) return [];
  return rankings.filter((k) => {
    const kw = k.keyword.toLowerCase();
    return seedWords.filter((w) => kw.includes(w)).length >= Math.min(2, seedWords.length);
  });
}
