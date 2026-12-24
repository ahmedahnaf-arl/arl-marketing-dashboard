import { extractArticle } from "./deliverable";
import { fetchGa4ForPath, fetchGscForUrl } from "./google-analytics";
import { getAccessToken } from "./google-oauth";
import { runAgent } from "./providers";
import { addBrandLearnings, newLearningId, saveRun } from "./store";
import { buildBrandBlock } from "./pipeline";
import type {
  AppConfig,
  BrandLearning,
  PerformanceCheck,
  Provider,
  Run,
} from "./types";

const ymd = (d: Date) => d.toISOString().slice(0, 10);

const keyFor = (config: AppConfig, p: Provider) =>
  p === "anthropic"
    ? config.anthropicApiKey
    : p === "deepseek"
      ? config.deepseekApiKey
      : config.openaiApiKey;

/** The ANALYST model: the operator's override if set (and keyed), else a capable
 * default — OpenAI, then Anthropic, then DeepSeek. */
function analystProvider(config: AppConfig): { provider: Provider; model: string; key: string } {
  const o = config.autopilot?.agents?.analyst;
  if (o?.provider && o.model && keyFor(config, o.provider)) {
    return { provider: o.provider, model: o.model, key: keyFor(config, o.provider) };
  }
  if (config.openaiApiKey) return { provider: "openai", model: "gpt-5.4", key: config.openaiApiKey };
  if (config.anthropicApiKey)
    return { provider: "anthropic", model: "claude-sonnet-5", key: config.anthropicApiKey };
  return { provider: "deepseek", model: "deepseek-chat", key: config.deepseekApiKey };
}

/**
 * Runs the next due performance checkpoint for a run: pulls GSC + GA4 for the
 * published URL, has the ANALYST diagnose it, saves distilled learnings for the
 * brand, records the check, and schedules the next checkpoint (or marks done).
 */
export async function runMonitoringCheck(run: Run, config: AppConfig): Promise<Run> {
  const m = run.monitoring;
  if (!m || !run.published) return run;

  const idx = m.checks.length;
  const dayOffset = m.checkpointsDays[idx] ?? m.checkpointsDays.at(-1) ?? 10;

  const check = await gatherAndAnalyze(run, config, dayOffset).catch(
    (error): PerformanceCheck => ({
      at: new Date().toISOString(),
      dayOffset,
      errors: [error instanceof Error ? error.message : "check failed"],
    }),
  );
  m.checks.push(check);

  const nextIdx = m.checks.length;
  if (nextIdx < m.checkpointsDays.length) {
    const base = new Date(run.published.createdAt).getTime();
    m.nextCheckAt = new Date(base + m.checkpointsDays[nextIdx] * 86_400_000).toISOString();
  } else {
    m.nextCheckAt = undefined;
    m.done = true;
  }
  await saveRun(run);
  return run;
}

async function gatherAndAnalyze(
  run: Run,
  config: AppConfig,
  dayOffset: number,
): Promise<PerformanceCheck> {
  const errors: string[] = [];
  const check: PerformanceCheck = { at: new Date().toISOString(), dayOffset };

  const site = config.wordpressSites.find((s) => s.id === run.published!.siteId);
  const pageUrl = run.published!.link;
  const startDate = ymd(new Date(run.published!.createdAt));
  const endDate = ymd(new Date());

  let accessToken = "";
  try {
    accessToken = await getAccessToken(config);
  } catch (error) {
    errors.push(error instanceof Error ? error.message : "Google not connected");
  }

  if (accessToken && site?.gscSiteUrl) {
    try {
      check.gsc = await fetchGscForUrl({
        accessToken,
        siteUrl: site.gscSiteUrl,
        pageUrl,
        startDate,
        endDate,
      });
    } catch (error) {
      errors.push(`GSC: ${error instanceof Error ? error.message : "failed"}`);
    }
  }
  if (accessToken && site?.ga4PropertyId) {
    try {
      const pagePath = new URL(pageUrl).pathname;
      check.ga4 = await fetchGa4ForPath({
        accessToken,
        propertyId: site.ga4PropertyId,
        pagePath,
        startDate,
        endDate,
      });
    } catch (error) {
      errors.push(`GA4: ${error instanceof Error ? error.message : "failed"}`);
    }
  }
  if (errors.length) check.errors = errors;

  // Heuristic verdict as a fallback / prior for the LLM.
  const pos = check.gsc?.position ?? 0;
  const impr = check.gsc?.impressions ?? 0;
  check.verdict =
    pos > 0 && pos <= 10 && (check.gsc?.clicks ?? 0) > 0
      ? "good"
      : (pos > 0 && pos <= 25) || impr > 50
        ? "average"
        : "poor";

  // If we have no data at all, skip the LLM — nothing to diagnose yet.
  if (!check.gsc && !check.ga4) {
    check.analysis =
      "No GA4/GSC data available yet (not connected, or the page has no data for this window).";
    return check;
  }

  await diagnoseAndLearn(run, config, check).catch((error) => {
    check.errors = [...(check.errors ?? []), `analysis: ${error instanceof Error ? error.message : "failed"}`];
  });
  return check;
}

/** ANALYST: turns the metrics into a verdict, a short analysis, and learnings. */
async function diagnoseAndLearn(
  run: Run,
  config: AppConfig,
  check: PerformanceCheck,
): Promise<void> {
  const article = extractArticle(run);
  const { provider, model, key } = analystProvider(config);
  if (!key) return;

  const system = `You are the ANALYST in an SEO content pipeline. Given a published blog post's real Search Console + GA4 metrics, judge how it is performing and extract concrete, reusable lessons for FUTURE posts of this brand.

Return ONLY JSON (no prose, no code fences) of exactly this shape:
{"verdict":"good|average|poor","analysis":"2-4 sentences on how it's doing and WHY","learnings":[{"kind":"do|avoid","text":"one specific, actionable lesson for future posts"}]}

Rules for diagnosis:
- High impressions + low CTR (< ~2%) → title/meta not compelling or intent mismatch → an "avoid"/"do" about titles/meta.
- Average position 11–25 → close to page 1; usually needs more depth/coverage or stronger internal links.
- Position > 25 or ~0 impressions → topic/keyword too competitive or intent mismatch.
- Good position but low GA4 engagement → intro/structure/readability problem.
- Good all round → identify WHAT worked (format, angle, depth) as a "do" to repeat.
Give 1–4 learnings, each specific enough to change how the next post is written. No generic fluff.`;

  const user = `POST: "${article.title}"
Primary keyword: ${article.focusKeyword ?? "(unknown)"}
Days since publish: ${check.dayOffset}

SEARCH CONSOLE: ${
    check.gsc
      ? `clicks=${check.gsc.clicks}, impressions=${check.gsc.impressions}, ctr=${(check.gsc.ctr * 100).toFixed(2)}%, avgPosition=${check.gsc.position.toFixed(1)}${
          check.gsc.topQueries?.length
            ? `\nTop queries: ${check.gsc.topQueries
                .slice(0, 8)
                .map((q) => `"${q.query}" (pos ${q.position.toFixed(0)}, ${q.impressions} impr, ${q.clicks} clk)`)
                .join("; ")}`
            : ""
        }`
      : "(no GSC data)"
  }
GA4: ${
    check.ga4
      ? `sessions=${check.ga4.sessions}, engagedSessions=${check.ga4.engagedSessions}, engagementRate=${(check.ga4.engagementRate * 100).toFixed(1)}%, avgEngagementTime=${check.ga4.avgEngagementTime.toFixed(0)}s, conversions=${check.ga4.conversions}`
      : "(no GA4 data)"
  }

${buildBrandBlock(run.brand)}`;

  let text = "";
  try {
    const res = await runAgent({
      config: { provider, model, effort: "medium", webSearch: false, extraInstructions: "" },
      system,
      user,
      apiKey: key,
      onDelta: () => {},
    });
    text = res.text.trim();
  } catch {
    return;
  }

  const parsed = safeParse(text);
  if (!parsed) return;
  if (parsed.verdict) check.verdict = parsed.verdict;
  if (parsed.analysis) check.analysis = parsed.analysis;

  const learnings: BrandLearning[] = (parsed.learnings ?? [])
    .filter((l) => l?.text?.trim())
    .slice(0, 4)
    .map((l) => ({
      id: newLearningId(),
      ownerId: run.ownerId ?? "",
      brandProfileId: run.brief.brandProfileId,
      text: (l.text ?? "").trim(),
      kind: l.kind === "avoid" ? "avoid" : "do",
      source: `${article.title} (day ${check.dayOffset})`,
      createdAt: new Date().toISOString(),
    }));
  if (learnings.length) await addBrandLearnings(learnings);
}

interface AnalystResult {
  verdict?: "good" | "average" | "poor";
  analysis?: string;
  learnings?: { kind?: string; text?: string }[];
}

function safeParse(text: string): AnalystResult | null {
  const cleaned = text.replace(/```[a-z]*\n?/gi, "").replace(/```/g, "").trim();
  try {
    return JSON.parse(cleaned) as AnalystResult;
  } catch {
    const m = /\{[\s\S]*\}/.exec(cleaned);
    if (m) {
      try {
        return JSON.parse(m[0]) as AnalystResult;
      } catch {
        return null;
      }
    }
    return null;
  }
}

/** Formats a brand's learnings as a prompt block for STRATEGIST / SCRIBE. */
export function formatLearningsBlock(learnings: BrandLearning[]): string {
  if (!learnings.length) return "";
  const dos = learnings.filter((l) => l.kind === "do").slice(0, 10);
  const avoids = learnings.filter((l) => l.kind === "avoid").slice(0, 10);
  const lines = ["=== PROVEN LEARNINGS FROM THIS BRAND'S OWN PUBLISHED POSTS (apply them) ==="];
  if (dos.length) {
    lines.push("DO (these have worked before):");
    for (const l of dos) lines.push(`- ${l.text}`);
  }
  if (avoids.length) {
    lines.push("AVOID (these hurt performance before):");
    for (const l of avoids) lines.push(`- ${l.text}`);
  }
  return lines.join("\n");
}
