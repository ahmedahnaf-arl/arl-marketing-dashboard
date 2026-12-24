import { agentIdsFor, META_BY_ID } from "./agent-meta";
import { logRunActivity } from "./activity";
import { AGENT_BY_ID, type PipelineContext } from "./agents";
import { sortAgents } from "./outputs";
import { buildKeywordDataBlock } from "./keyword-research";
import { buildSiteIndex, formatSiteIndexBlock } from "./site-index";
import { MissingKeyError, runAgent } from "./providers";
import { resolvePublishSite, saveRun } from "./store";
import type {
  AgentConfig,
  AgentId,
  AppConfig,
  BrandGuidelines,
  Brief,
  ContentLanguage,
  Provider,
  Run,
} from "./types";

/* ── Provider auto-failover ──────────────────────────────────────── */

/** A sane default model per provider when we fail over from another one. */
const FAILOVER_MODEL: Record<Provider, string> = {
  deepseek: "deepseek-chat",
  openai: "gpt-5.4",
  anthropic: "claude-sonnet-5",
};

function keyFor(provider: Provider, config: AppConfig): string {
  return provider === "anthropic"
    ? config.anthropicApiKey
    : provider === "deepseek"
      ? config.deepseekApiKey
      : config.openaiApiKey;
}

/**
 * The ordered list of providers to try for one agent: its configured provider
 * first, then the others that have a key. A web-search agent that falls over to
 * DeepSeek loses search (DeepSeek has none). Only providers with a key are kept.
 */
function failoverAttempts(
  agentConfig: AgentConfig,
  config: AppConfig,
): { provider: Provider; model: string; webSearch: boolean }[] {
  const order: Provider[] =
    agentConfig.provider === "deepseek"
      ? ["deepseek", "openai", "anthropic"]
      : agentConfig.provider === "openai"
        ? ["openai", "anthropic", "deepseek"]
        : ["anthropic", "openai", "deepseek"];

  const attempts: { provider: Provider; model: string; webSearch: boolean }[] = [];
  for (const p of order) {
    if (!keyFor(p, config)) continue;
    attempts.push({
      provider: p,
      model: p === agentConfig.provider ? agentConfig.model : FAILOVER_MODEL[p],
      webSearch: agentConfig.webSearch && p !== "deepseek",
    });
  }
  return attempts;
}

/** Auth / credit / quota failures are worth retrying on another provider; a
 * content or transport error is not. */
function isFailoverError(error: unknown): boolean {
  if (error instanceof MissingKeyError) return true;
  const m = error instanceof Error ? error.message.toLowerCase() : "";
  return /\b401\b|\b402\b|authentication|unauthorized|invalid|payment required|insufficient|quota|credit|billing|exceeded/.test(
    m,
  );
}

/**
 * Operator-supplied competitors. When present the research agents analyze THESE
 * exact sites instead of burning searches to discover competitors — the operator
 * asked for this both for control and to keep token spend down.
 */
export function buildCompetitorBlock(brand: BrandGuidelines): string {
  const raw = (brand as { competitors?: string }).competitors?.trim();
  if (!raw) return "";
  const items = raw
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 25);
  if (!items.length) return "";
  return `\n\n=== COMPETITORS TO ANALYZE (operator-provided — use ONLY these) ===
For any competitor research, analyze exactly these sites/pages. If you have a web
tool, fetch and read them directly. Do NOT spend searches discovering other
competitors, and do not invent competitors beyond this list:
${items.map((c) => `- ${c}`).join("\n")}`;
}

/** The small structured fields (tone/dos/donts/…). Cheap enough to repeat. */
function structuredBrandBody(brand: BrandGuidelines, website: string | undefined): string {
  const rows: [string, string][] = [
    ["Brand", brand.brandName],
    ["Website", website ?? ""],
    ["Product / service", brand.productInfo],
    ["Tone of voice", brand.toneOfVoice],
    ["Do's", brand.dos],
    ["Don'ts", brand.donts],
    ["Audience notes", brand.audienceNotes],
  ];
  return rows
    .filter(([, v]) => v && v.trim())
    .map(([k, v]) => `${k}:\n${v.trim()}`)
    .join("\n\n");
}

/**
 * The brand context every agent gets. `compact` (used for every step after the
 * first) keeps the small structured fields + competitors but ships only a short
 * excerpt of the uploaded knowledge files instead of the full up-to-60k text —
 * the earlier steps already read the docs and their outputs carry them forward,
 * so re-sending the whole thing to all 5 agents just burns tokens.
 */
export function buildBrandBlock(
  brand: BrandGuidelines,
  opts: { compact?: boolean } = {},
): string {
  const website = (brand as { websiteUrl?: string }).websiteUrl?.trim();
  const docs = (brand as { documents?: { name: string; text: string }[] }).documents ?? [];
  const usableDocs = docs.filter((d) => d.text?.trim());
  const raw = (brand as { rawMarkdown?: string }).rawMarkdown?.trim();
  // Competitors are a structured field that must survive in every branch/mode.
  const competitors = buildCompetitorBlock(brand);
  const header = "=== BRAND GUIDELINES (binding for every agent) ===";

  if (opts.compact) {
    // Downstream steps: structured fields (tiny) + a capped doc excerpt.
    const COMPACT_DOC_BUDGET = 8_000;
    const parts: string[] = [];
    const structured = structuredBrandBody(brand, website);
    if (structured) parts.push(structured);
    if (usableDocs.length) {
      let used = 0;
      const chunks: string[] = [];
      for (const d of usableDocs) {
        if (used >= COMPACT_DOC_BUDGET) break;
        const t = (d.text ?? "").trim();
        const slice = t.slice(0, COMPACT_DOC_BUDGET - used);
        chunks.push(`## ${d.name}\n${slice}`);
        used += slice.length;
      }
      parts.push(
        `Brand knowledge (excerpt — earlier steps received the full files):\n${chunks.join(
          "\n\n---\n\n",
        )}\n[…truncated…]`,
      );
    } else if (raw) {
      parts.push(
        `Brand brief (excerpt — earlier steps received the full brief):\n${raw.slice(
          0,
          COMPACT_DOC_BUDGET,
        )}${raw.length > COMPACT_DOC_BUDGET ? "\n[…truncated…]" : ""}`,
      );
    }
    const body = parts.join("\n\n") || "(Brand guidelines were given to the earlier steps.)";
    return `${header}\n${body}${
      website && !body.includes(website) ? `\n\nWebsite: ${website}` : ""
    }${competitors}`;
  }

  // Full brand block (first step). Uploaded documents (or the legacy single .md)
  // outrank the structured fields and are injected verbatim, capped so many/large
  // docs don't overflow a model's context window.
  if (usableDocs.length) {
    // Budget split evenly across docs; a doc shorter than its share hands the
    // leftover to the rest, so one big early upload can't crowd out the others.
    const TOTAL_BUDGET = 60_000;
    const texts = usableDocs.map((d) => (d.text ?? "").trim());
    const allowance = new Array<number>(texts.length).fill(0);
    let remaining = TOTAL_BUDGET;
    const byLength = texts.map((_, i) => i).sort((a, b) => texts[a].length - texts[b].length);
    byLength.forEach((i, k) => {
      const share = Math.floor(remaining / (texts.length - k));
      allowance[i] = Math.min(texts[i].length, share);
      remaining -= allowance[i];
    });
    const body = usableDocs
      .map((d, i) => {
        const t = texts[i];
        const slice =
          t.length > allowance[i] ? `${t.slice(0, allowance[i])}\n[…truncated…]` : t;
        return `## ${d.name}\n${slice}`;
      })
      .join("\n\n---\n\n");
    return `${header}\n${body}${
      website && !body.includes(website) ? `\n\nWebsite: ${website}` : ""
    }${competitors}`;
  }
  if (raw) {
    return `${header}\n${raw}${
      website && !raw.includes(website) ? `\n\nWebsite: ${website}` : ""
    }${competitors}`;
  }

  const body = structuredBrandBody(brand, website);
  return `${header}\n${
    body || "(No brand guidelines configured yet — use neutral, professional defaults.)"
  }${competitors}`;
}

const LANGUAGE_RULES: Record<ContentLanguage, string> = {
  English: `Write ALL customer-facing copy in ENGLISH.`,
  Bangla: `Write ALL customer-facing copy in BANGLA using the Bengali script (বাংলা লিপি).
Every headline, card, script line, caption sentence and CTA must be in Bengali
characters. Do NOT romanise. Do NOT write Banglish/transliterated Bangla — a
sentence like "Demo book korun" is WRONG; it must be "ডেমো বুক করুন".
Brand names, product names and established English technical terms with no natural
Bangla equivalent may stay in Latin script. Hashtags may be English.
Write the way Bangladeshi people actually write Bangla — not stiff, formal,
textbook Bangla, and never a word-for-word translation of English.`,
  Banglish: `Write ALL customer-facing copy in BANGLISH — Bangla written in Roman/Latin
letters, the way Bangladeshi people actually type on social media
(e.g. "Demo book korun", "Ei bhul shudhu Excel problem na").
Do NOT use Bengali script, and do NOT write plain English.`,
};

/** Loud, standalone block — every agent keys off this for deliverable language. */
export function buildLanguageBlock(brief: Brief): string {
  const lang = brief.contentLanguage ?? "English";
  return `=== OUTPUT LANGUAGE (binding) ===
Requested language: ${lang}
${LANGUAGE_RULES[lang] ?? LANGUAGE_RULES.English}

This applies to customer-facing deliverables only. Section headings, analysis,
research notes and internal commentary stay in English.`;
}

export function buildBriefBlock(brief: Brief): string {
  const rows: [string, string][] = [
    ["Campaign title", brief.title],
    ["Objective", brief.objective],
    ["Target audience", brief.audience],
    ["Target location / market", brief.geoLocation ?? ""],
    ["Product", brief.product],
    ["Offer", brief.offer],
    ["Service lines / offerings", brief.services ?? ""],
    ["Advertising channel(s)", (brief.channel ?? []).join(", ")],
    [
      "Campaign duration",
      brief.campaignDurationDays ? `${brief.campaignDurationDays} days` : "",
    ],
    ["Lead magnet type(s)", (brief.leadMagnet ?? []).join(", ")],
    ["Platform", brief.platform],
    ["Preferred format", brief.format],
    ["Seed keyword", brief.seedKeyword ?? ""],
    ["Existing URL to refresh", brief.targetUrl ?? ""],
    [
      "Target article length",
      brief.wordCount ? `${brief.wordCount} words (hard requirement)` : "",
    ],
    ["Deadline", brief.deadline],
    ["Extra context", brief.extraContext],
  ];
  const body = rows
    .filter(([, v]) => v && v.trim())
    .map(([k, v]) => `${k}: ${v.trim()}`)
    .join("\n");
  return `=== INITIAL BRIEF (from the human Brief Provider) ===\n${body}\n\n${buildGeoBlock(brief)}${buildMediaBlock(brief)}${buildLanguageBlock(brief)}`;
}

/**
 * A binding localisation directive when the human named a target market. Research
 * agents scope their search to this place; writing agents localise examples,
 * competitors, currency, regulations, seasonality and phrasing to it.
 */
export function buildGeoBlock(brief: Brief): string {
  const geo = brief.geoLocation?.trim();
  if (!geo) return "";
  return `=== TARGET MARKET (binding) ===
This content is for: ${geo}
Everything must be localised to this market:
- Research, competitors and SERP analysis target ${geo} — not a generic global audience.
- Examples, statistics, prices/currency, regulations, seasonality and cultural
  references must fit ${geo}. Do not invent a US default.
- Where a claim depends on location, say it is for ${geo}.

`;
}

/**
 * The human's own images and videos. Slot numbers are the contract with SCRIBE:
 * it places `[IMAGE:#2]`, and the WordPress push resolves that back to this URL.
 * Matching on the description instead would break the moment an agent reworded
 * it.
 */
export function buildMediaBlock(brief: Brief): string {
  const assets = (brief.mediaAssets ?? []).filter((a) => a.url.trim());
  if (!assets.length) return "";

  const lines = assets
    .map(
      (a) =>
        `#${a.slot} (${a.type}): ${a.description.trim() || "no description given"}`,
    )
    .join("\n");

  return (
    `=== MEDIA THE CLIENT HAS SUPPLIED ===\n${lines}\n\n` +
    `Place each of these in the article where it genuinely helps, using a marker ` +
    `on its own line: [IMAGE:#1] for an image, [VIDEO:#2] for a video. Use every ` +
    `slot exactly once, and never invent a slot number that is not listed above. ` +
    `Where the article needs a picture you have not been given, fall back to the ` +
    `descriptive [IMAGE: what it should show] form.\n\n`
  );
}

/**
 * Pulled once before the loop so every agent shares the same figures and we
 * spend keyword-provider credit once per run rather than once per agent. For the
 * SEO and Autopilot tracks this is the keyword block (Ahrefs with an OpenSEO
 * fallback); Autopilot additionally appends the live WordPress site inventory so
 * the linking agents target real, existing URLs.
 */
async function buildDataBlock(run: Run, config: AppConfig): Promise<string> {
  const isSeoLike = run.brief.track === "seo" || run.brief.track === "autopilot";
  if (!isSeoLike) return "";
  const seed = run.brief.seedKeyword?.trim();
  if (!seed) return "";

  const keywordBlock = await buildKeywordDataBlock({
    ahrefsApiKey: config.ahrefsApiKey || undefined,
    openseoApiKey: config.openseoApiKey || undefined,
    seedKeyword: seed,
    country: run.brief.ahrefsCountry ?? "bd",
    domain: run.brand.websiteUrl || undefined,
  });

  if (run.brief.track !== "autopilot") return keywordBlock;

  // Autopilot links against the real site, so pull its post/page inventory.
  const site = resolvePublishSite(config, run.brief.wordpressSiteId);
  if (!site) return keywordBlock;
  try {
    const pages = await buildSiteIndex(site);
    return `${keywordBlock}\n\n${formatSiteIndexBlock(pages)}`;
  } catch {
    return keywordBlock;
  }
}

export type PipelineEvent =
  | { type: "step_start"; agentId: AgentId; provider: string; model: string }
  | { type: "delta"; agentId: AgentId; text: string }
  | { type: "step_done"; agentId: AgentId; step: Run["steps"][number] }
  | { type: "step_error"; agentId: AgentId; message: string }
  | { type: "step_paused"; agentId: AgentId; nextIndex: number }
  | { type: "run_done"; status: Run["status"] };

/** The AI agents this brief needs, in pipeline order. Custom (Studio) runs carry
 * their own resolved agent set; the fixed tracks fall back to their roster —
 * a blog run skips FORGE/ECHO, a social run skips SCRIBE. */
function definitionsFor(run: Run) {
  const ids = run.brief.agentIds?.length
    ? sortAgents(run.brief.agentIds)
    : agentIdsFor(run.brief.track);
  return ids.map((id) => AGENT_BY_ID[id]);
}

/** Populate the step list once, without clobbering outputs on a re-entry. Manual
 * (step-by-step) mode calls the runner once per request, so this must be safe to
 * call repeatedly on the same run. */
export function ensureSteps(run: Run): void {
  const defs = definitionsFor(run);
  if (run.steps?.length === defs.length) return;
  run.steps = defs.map((a) => ({
    agentId: a.id,
    status: "pending" as const,
    output: "",
  }));
}

/** The Ahrefs block is expensive (spends units, adds latency), so compute it
 * once per run and cache it on the run for every later step to reuse. */
async function resolveDataBlock(run: Run, config: AppConfig): Promise<string> {
  if (run.dataBlock != null) return run.dataBlock;
  run.dataBlock = await buildDataBlock(run, config);
  return run.dataBlock;
}

/** Rebuild the shared context from the run's already-completed steps. Reading
 * `step.output` (not an in-memory accumulator) is what lets a human edit an
 * earlier step and have the next agent pick up the edited text. Only steps
 * before `upto` feed the agent at `upto`. */
function hydrateOutputs(run: Run, upto: number): PipelineContext["outputs"] {
  const outputs: PipelineContext["outputs"] = {};
  for (let i = 0; i < upto && i < run.steps.length; i++) {
    const s = run.steps[i];
    if (s.status === "done" && s.output) outputs[s.agentId] = s.output;
  }
  return outputs;
}

/**
 * Runs a single agent (the one at `index`), streaming its output and persisting
 * the run when it finishes. It builds context from the persisted outputs of the
 * steps before it, so human edits made between steps are honoured. It never
 * emits `run_done` — the caller decides whether the run is finished, paused for
 * review, or failed, based on the resulting step status.
 */
export async function* executeStep(
  run: Run,
  config: AppConfig,
  index: number,
  signal?: AbortSignal,
): AsyncGenerator<PipelineEvent> {
  ensureSteps(run);
  const definitions = definitionsFor(run);
  const def = definitions[index];
  const agentConfig = config.agents[def.id];
  const step = run.steps[index];

  const ctx: PipelineContext = {
    briefBlock: buildBriefBlock(run.brief),
    // Full brand block for the first step; a compact one for the rest — the big
    // knowledge-file text does not need re-sending to every agent in the chain.
    brandBlock: buildBrandBlock(run.brand, { compact: index > 0 }),
    dataBlock: await resolveDataBlock(run, config),
    outputs: hydrateOutputs(run, index),
  };

  run.status = "running";
  step.status = "running";
  step.output = "";
  step.error = undefined;
  step.edited = false;
  step.provider = agentConfig.provider;
  step.model = agentConfig.model;
  step.startedAt = new Date().toISOString();
  await saveRun(run);

  yield {
    type: "step_start",
    agentId: def.id,
    provider: agentConfig.provider,
    model: agentConfig.model,
  };

  const baseSystem = agentConfig.extraInstructions.trim()
    ? `${def.systemPrompt}\n\nADDITIONAL INSTRUCTIONS FROM THE TEAM:\n${agentConfig.extraInstructions.trim()}`
    : def.systemPrompt;
  // Human feedback from a previous attempt (re-run with feedback) is addressed
  // by the agent on this run.
  const system = step.feedback?.trim()
    ? `${baseSystem}\n\nHUMAN FEEDBACK ON THE PREVIOUS ATTEMPT — ADDRESS IT DIRECTLY:\n${step.feedback.trim()}`
    : baseSystem;

  // The provider streams into this queue; the generator drains it between awaits.
  const pending: string[] = [];
  let resolveDelta: (() => void) | null = null;
  const push = (text: string) => {
    pending.push(text);
    resolveDelta?.();
    resolveDelta = null;
  };

  const userInput = def.buildInput(ctx);
  const attempts = failoverAttempts(agentConfig, config);
  // Track which provider actually produced the output so the UI reflects it.
  let used = attempts[0] ?? {
    provider: agentConfig.provider,
    model: agentConfig.model,
    webSearch: agentConfig.webSearch,
  };

  // Try each provider in turn; a 401/credit/quota failure falls through to the
  // next one that has a key. A 401 throws before any token streams, so resetting
  // the buffer between attempts cannot drop real output.
  const work = (async () => {
    let lastError: unknown;
    for (const attempt of attempts) {
      used = attempt;
      pending.length = 0;
      step.output = "";
      try {
        return await runAgent({
          config: {
            ...agentConfig,
            provider: attempt.provider,
            model: attempt.model,
            webSearch: attempt.webSearch,
          },
          system,
          user: userInput,
          apiKey: keyFor(attempt.provider, config),
          onDelta: push,
          signal,
        });
      } catch (error) {
        lastError = error;
        if (!isFailoverError(error)) throw error;
        // else: try the next provider
      }
    }
    throw (
      lastError ??
      new MissingKeyError(
        `${def.name} has no usable provider key. Add a Claude, OpenAI or DeepSeek key in Settings.`,
      )
    );
  })();

  type Settled =
    | { ok: true; value: Awaited<typeof work> }
    | { ok: false; error: unknown };
  // Held in an object so TypeScript does not narrow it away — it is only ever
  // assigned from inside the promise callbacks.
  const box: { settled: Settled | null } = { settled: null };
  work.then(
    (value) => {
      box.settled = { ok: true, value };
      resolveDelta?.();
      resolveDelta = null;
    },
    (error) => {
      box.settled = { ok: false, error };
      resolveDelta?.();
      resolveDelta = null;
    },
  );

  while (!box.settled || pending.length) {
    if (pending.length) {
      const text = pending.splice(0, pending.length).join("");
      step.output += text;
      yield { type: "delta", agentId: def.id, text };
      continue;
    }
    await new Promise<void>((resolve) => {
      resolveDelta = resolve;
    });
  }

  const result: Settled = box.settled;

  // An empty deliverable is a failure, not a pass — downstream agents would
  // otherwise build on nothing and the run would look successful.
  if (result.ok && !result.value.text.trim()) {
    const message = `${def.name} returned an empty response. Re-run this agent; if it repeats, lower this agent's reasoning effort in Settings.`;
    step.status = "error";
    step.error = message;
    step.finishedAt = new Date().toISOString();
    run.status = "failed";
    await saveRun(run);
    void logRunActivity(run, "error", "agent", `${META_BY_ID[def.id]?.codename ?? def.name}: ${message}`);
    yield { type: "step_error", agentId: def.id, message };
    return;
  }

  if (!result.ok) {
    // The provider reports a cancelled request as a bare "Request was
    // aborted.", which reads like a server fault. The only thing that aborts
    // us is the browser going away, so say that instead.
    const cancelled =
      signal?.aborted ||
      (result.error instanceof Error &&
        (result.error.name === "AbortError" ||
          /request was aborted/i.test(result.error.message)));

    const message = cancelled
      ? `${def.name} was cut off because the connection to the page dropped — it was closed, reloaded, or navigated away mid-run. The pipeline only runs while its page stays open; start it again and leave the tab in place.`
      : result.error instanceof MissingKeyError
        ? result.error.message
        : result.error instanceof Error
          ? result.error.message
          : "অজানা error";
    step.status = "error";
    step.error = message;
    step.finishedAt = new Date().toISOString();
    run.status = "failed";
    await saveRun(run);
    void logRunActivity(run, cancelled ? "warn" : "error", "agent", `${META_BY_ID[def.id]?.codename ?? def.name}: ${message}`);
    yield { type: "step_error", agentId: def.id, message };
    return;
  }

  step.output = result.value.text;
  step.citations = result.value.citations;
  step.usage = result.value.usage;
  // Reflect the provider that actually produced the output (may differ from the
  // configured one after a failover).
  step.provider = used.provider;
  step.model = used.model;
  step.failedOver = used.provider !== agentConfig.provider;
  step.status = "done";
  step.finishedAt = new Date().toISOString();
  await saveRun(run);

  void logRunActivity(
    run,
    step.failedOver ? "warn" : "info",
    "agent",
    `${META_BY_ID[def.id]?.codename ?? def.name} finished on ${used.provider}/${used.model}${
      step.failedOver ? ` (failed over from ${agentConfig.provider})` : ""
    }.`,
    { meta: { agentId: def.id } },
  );
  yield { type: "step_done", agentId: def.id, step };
}

/** How many AI agents this run's track will execute. */
export function stepCountFor(run: Run): number {
  return definitionsFor(run).length;
}

/**
 * Runs every agent back to back (the "Run all" path), each one receiving the
 * outputs of everyone before it. Emits events for the dashboard as it goes and
 * persists after every step so a crash never loses completed work.
 */
export async function* executePipeline(
  run: Run,
  config: AppConfig,
  signal?: AbortSignal,
): AsyncGenerator<PipelineEvent> {
  ensureSteps(run);
  const total = run.steps.length;

  for (let i = 0; i < total; i++) {
    yield* executeStep(run, config, i, signal);
    if (run.steps[i].status !== "done") {
      yield { type: "run_done", status: "failed" };
      return;
    }
  }

  run.status = "completed";
  await saveRun(run);
  yield { type: "run_done", status: "completed" };
}
