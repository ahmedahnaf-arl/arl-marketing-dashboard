import { fetchSeoData, formatAhrefsBlock, type AhrefsData } from "./ahrefs";
import { fetchOpenSeoKeywords, formatOpenSeoBlock } from "./openseo";

/**
 * Unified keyword data for the SEO/autopilot tracks. Two providers are wired up
 * — Ahrefs and OpenSEO — and the operator only needs credit on one: we try the
 * preferred provider, and fall back to the other when it has no key, no credit,
 * or fails outright. The result is a single prompt block the agents read.
 */

export interface KeywordSourceOpts {
  ahrefsApiKey?: string;
  openseoApiKey?: string;
  seedKeyword: string;
  country: string;
  domain?: string;
}

/** True when Ahrefs came back with nothing useful or is out of units. */
function ahrefsExhausted(data: AhrefsData): boolean {
  const outOfUnits =
    data.unitsRemaining !== null && data.unitsRemaining <= 0;
  const noData = !data.seed && data.ideas.length === 0 && data.serp.length === 0;
  const quotaError = data.errors.some((e) =>
    /unit|quota|limit|credit|402|429|forbidden|403/i.test(e),
  );
  return outOfUnits || quotaError || (noData && data.errors.length > 0);
}

/**
 * Builds the authoritative keyword block. Order of preference: Ahrefs (richest —
 * volume, difficulty, SERP, own-domain rankings), then OpenSEO. Whichever
 * actually returns data wins; if both are missing/empty the agents are told to
 * label every figure as an estimate.
 */
export async function buildKeywordDataBlock(
  opts: KeywordSourceOpts,
): Promise<string> {
  const { ahrefsApiKey, openseoApiKey, seedKeyword, country, domain } = opts;

  if (!ahrefsApiKey && !openseoApiKey) {
    return "=== KEYWORD DATA ===\nNo Ahrefs or OpenSEO key configured. Every volume and difficulty figure you give must be labelled as an estimate.";
  }

  const notes: string[] = [];

  // 1. Ahrefs first when a key exists.
  if (ahrefsApiKey) {
    try {
      const data = await fetchSeoData({ apiKey: ahrefsApiKey, seedKeyword, country, domain });
      if (!ahrefsExhausted(data)) {
        return formatAhrefsBlock(data, seedKeyword, domain);
      }
      notes.push("Ahrefs returned no usable data or is out of units — fell back to OpenSEO.");
    } catch (error) {
      notes.push(
        `Ahrefs lookup failed (${error instanceof Error ? error.message : "unknown"}) — fell back to OpenSEO.`,
      );
    }
  }

  // 2. OpenSEO fallback (or primary, if it is the only key set).
  if (openseoApiKey) {
    try {
      const data = await fetchOpenSeoKeywords({ apiKey: openseoApiKey, seedKeyword, country });
      if (data.keywords.length || data.raw.trim()) {
        const block = formatOpenSeoBlock(data, seedKeyword);
        return notes.length ? `${block}\n\nProvider note: ${notes.join(" ")}` : block;
      }
      notes.push("OpenSEO returned no keyword data.");
    } catch (error) {
      notes.push(
        `OpenSEO lookup failed (${error instanceof Error ? error.message : "unknown"}).`,
      );
    }
  }

  return `=== KEYWORD DATA ===\nNo live keyword data could be retrieved (${
    notes.join(" ") || "no provider succeeded"
  }). Label every volume and difficulty figure as an estimate and say so plainly.`;
}
