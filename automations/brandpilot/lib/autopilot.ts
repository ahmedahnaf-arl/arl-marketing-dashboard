import { executePipeline, executeStep } from "./pipeline";
import { query } from "./db";
import { buildKnowledgeBlock, selectUnits } from "./knowledge";
import { cosineSimilarity, embedText } from "./embeddings";
import { relatedPostsForText } from "./content-graph";
import { extractArticle, section, outputOf } from "./deliverable";
import { markdownToBlocks, type ResolvedMedia } from "./markdown";
import { createBlogImage } from "./magnific";
import { runAgent } from "./providers";
import {
  createPost,
  ensureTags,
  fetchCategories,
  fetchSiteIndex,
  findPostBySlug,
  getPostContent,
  matchCategory,
  publishDisabled,
  publishDryRun,
  updatePost,
  updatePostContent,
  uploadImage,
  uploadImageBuffer,
  type SitePage,
} from "./wordpress";
import { renderTitleOnTemplate } from "./template-image";
import { scoreArticleGeo } from "./geo-score";
import { buildSchemaBlockFor, parseFaqs } from "./schema-jsonld";
import { createPost as headlessCreatePost } from "./headless";
import {
  getGraphPages,
  listBrandLearnings,
  listRunSummaries,
  resolveBrandWithDocs,
  resolvePublishHeadlessSite,
  resolvePublishSite,
  saveRun,
} from "./store";
import { formatLearningsBlock } from "./performance";
import { listPublishedPosts, logRunActivity } from "./activity";
import type {
  AgentConfig,
  AgentId,
  AppConfig,
  AutopilotLogEntry,
  GeneratedImage,
  ReverseLink,
  Run,
  WordPressSite,
} from "./types";

/**
 * The autopilot agent roster: keyword research → SERP outline → write → on-page
 * SEO. No QC (the operator wants no gate) and no HERALD — re-emitting the whole
 * article through HERALD risks truncation on a small-output writing model, and
 * its jobs here are handled in code (publish, reverse links). SCRIBE writes the
 * body (with in-body internal links + image markers); POLISH supplies slug and
 * Rank Math meta, which extractArticle reads directly.
 */
export const AUTOPILOT_AGENT_IDS: AgentId[] = [
  "quarry",
  "recon",
  "strategist",
  "scribe",
  "polish",
];

const MAX_BODY_IMAGES = 5;
const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 60 * 60 * 1000; // 1 hour
/** Hard cap on publish attempts per run — a last-ditch rail against any
 * re-queue loop creating duplicate WordPress posts. */
const MAX_PUBLISH_ATTEMPTS = 3;
/** Topic dedup: cosine (semantic) and lexical thresholds, and how many times to
 * regenerate with a different angle before skipping the run. */
const DEDUP_SIM = 0.84;
const DEDUP_LEX = 0.72;
const MAX_DEDUP_TRIES = 3;

function log(run: Run, step: string, status: AutopilotLogEntry["status"], message: string) {
  const at = new Date().toISOString();
  run.autopilotLog = run.autopilotLog ?? [];
  run.autopilotLog.push({ at, step, status, message });

  // Mirror to the /logs panel. Agent-step outcomes are already logged by the
  // pipeline itself, so skip those to avoid duplicates. A successful publish is
  // its own category and carries the live link.
  if (AUTOPILOT_AGENT_IDS.includes(step as AgentId)) return;
  const isPublish = step === "publish" && status === "ok" && Boolean(run.published);
  void logRunActivity(
    run,
    isPublish ? "success" : status === "ok" ? "info" : status,
    isPublish ? "publish" : "autopilot",
    message,
    {
      at,
      link: isPublish ? run.published?.link : undefined,
      meta: {
        step,
        ...(isPublish
          ? { siteLabel: run.published?.siteLabel, keyword: run.brief.seedKeyword }
          : {}),
      },
    },
  );
}

/**
 * Schedule a failed run to auto-retry in 1 hour (up to MAX_RETRIES), so a
 * transient failure — API balance running out, a provider blip — recovers on its
 * own. Beyond the cap it gives up (no `at`, so the tick stops picking it).
 */
function scheduleRetry(run: Run, error?: string): void {
  const count = (run.retry?.count ?? 0) + 1;
  if (count > MAX_RETRIES) {
    run.retry = { count, lastError: error };
    log(run, "retry", "error", `Gave up after ${MAX_RETRIES} retries. Last error: ${error ?? "unknown"}`);
    return;
  }
  const at = new Date(Date.now() + RETRY_DELAY_MS).toISOString();
  run.retry = { at, count, lastError: error };
  log(run, "retry", "warn", `Will auto-retry (attempt ${count}/${MAX_RETRIES}) at ${at}.`);
}

/**
 * Resumes a failed run: re-runs from the first unfinished step (or retries
 * publish if the chain finished but publishing failed). Called by the scheduler
 * tick. "Unfinished" includes steps left running/pending by a crash, not just
 * errored ones — otherwise a crashed run would skip straight to publishing a
 * partial article.
 */
export async function retryAutopilot(run: Run, config: AppConfig): Promise<Run> {
  const unfinished = run.steps.find((s) => s.status !== "done");
  if (unfinished) {
    return rerunAutopilotFromStep(
      run,
      config,
      unfinished.agentId,
      undefined,
      reviewWindowHours(config) <= 0,
    );
  }
  if (run.pendingPublish && !run.published) return publishPrepared(run, config);
  return finishAutopilot(run, config, { publishNow: reviewWindowHours(config) <= 0 });
}

/**
 * Effective per-agent config for autopilot. Follows the operator's stated model
 * policy: DeepSeek for the writing steps (cheapest), and a web-search-capable
 * provider for the research steps (DeepSeek cannot search) — OpenAI first, then
 * Anthropic. Each choice degrades to a provider the operator actually has a key
 * for, so a missing key never silently breaks the run.
 */
export function autopilotAgents(config: AppConfig): Record<AgentId, AgentConfig> {
  const has = (p: "anthropic" | "openai" | "deepseek") =>
    p === "anthropic"
      ? Boolean(config.anthropicApiKey)
      : p === "deepseek"
        ? Boolean(config.deepseekApiKey)
        : Boolean(config.openaiApiKey);

  const writer: { provider: AgentConfig["provider"]; model: string } = has("deepseek")
    ? { provider: "deepseek", model: "deepseek-chat" }
    : has("openai")
      ? { provider: "openai", model: "gpt-5.4" }
      : { provider: "anthropic", model: "claude-sonnet-5" };

  const searcher: { provider: AgentConfig["provider"]; model: string; webSearch: boolean } =
    has("openai")
      ? { provider: "openai", model: "gpt-5.5", webSearch: true }
      : has("anthropic")
        ? { provider: "anthropic", model: "claude-opus-4-8", webSearch: true }
        : { provider: "deepseek", model: "deepseek-chat", webSearch: false };

  const base = config.agents;
  const mk = (
    id: AgentId,
    choice: { provider: AgentConfig["provider"]; model: string },
    effort: AgentConfig["effort"],
    webSearch: boolean,
  ): AgentConfig => ({
    ...base[id],
    provider: choice.provider,
    model: choice.model,
    effort,
    webSearch,
  });

  const effective: Record<AgentId, AgentConfig> = {
    ...base,
    quarry: mk("quarry", searcher, "high", searcher.webSearch),
    recon: mk("recon", searcher, "high", searcher.webSearch),
    strategist: mk("strategist", searcher, "high", searcher.webSearch),
    scribe: mk("scribe", writer, "high", false),
    polish: mk("polish", writer, "medium", false),
  };

  // Apply the operator's per-step overrides from the Autopilot settings, if any.
  // A DeepSeek pick forces webSearch off (it has no search tool).
  const overrides = config.autopilot?.agents;
  if (overrides) {
    for (const id of ["quarry", "recon", "strategist", "scribe", "polish"] as AgentId[]) {
      const o = overrides[id as keyof typeof overrides];
      if (o?.provider && o.model) {
        effective[id] = {
          ...effective[id],
          provider: o.provider,
          model: o.model,
          webSearch: o.provider === "deepseek" ? false : effective[id].webSearch,
        };
      }
    }
  }
  return effective;
}

/**
 * Runs the whole autopilot pipeline for one already-persisted run: the agent
 * chain, then image generation, then publish, then reverse linking. Never
 * throws — every failure is caught, logged onto the run, and surfaced via
 * run.status so a scheduled job can record the outcome and move on.
 */
/** Effective config for a run: autopilot model selection, template-mode note for
 * SCRIBE, and the brand's proven learnings injected into STRATEGIST + SCRIBE. */
function effectiveAutopilotConfig(run: Run, config: AppConfig, learningsBlock: string): AppConfig {
  const agents = autopilotAgents(config);
  const append = (id: AgentId, extra: string) => {
    if (!extra) return;
    agents[id] = {
      ...agents[id],
      extraInstructions: `${agents[id].extraInstructions ?? ""}\n${extra}`.trim(),
    };
  };
  if (run.brand.template?.imageDataUrl) {
    append(
      "scribe",
      "Do NOT include any [IMAGE: ...] markers or images in the article body — this post uses a single pre-made featured image only.",
    );
  }
  if (learningsBlock) {
    append("strategist", learningsBlock);
    append("scribe", learningsBlock);
  }
  // Token saver: when the operator supplied competitors, RECON and STRATEGIST
  // analyze those exact sites (see buildCompetitorBlock) rather than running
  // broad web searches to discover competitors — so turn their web search off.
  const hasCompetitors = Boolean(
    (run.brand as { competitors?: string }).competitors?.trim(),
  );
  if (hasCompetitors) {
    for (const id of ["recon", "strategist"] as AgentId[]) {
      if (agents[id]) agents[id] = { ...agents[id], webSearch: false };
    }
  }
  return { ...config, agents };
}

/** Loads the brand's learnings as a prompt block (empty string if none). */
async function learningsFor(run: Run): Promise<string> {
  try {
    const learnings = await listBrandLearnings(run.ownerId ?? "", run.brief.brandProfileId, 20);
    return formatLearningsBlock(learnings);
  } catch {
    return "";
  }
}

export async function executeAutopilot(run: Run, config: AppConfig): Promise<Run> {
  // Load the brand's knowledge-file text into the run snapshot (text lives in a
  // separate table, not the config blob).
  run.brand = await resolveBrandWithDocs(config, run.ownerId ?? "", run.brief.brandProfileId);

  // Ground the article in the company knowledge base for the chosen product, so
  // the agents write from real, product-specific facts (publish-safe units only).
  if (run.brief.knowledgeProduct?.trim()) {
    try {
      const units = await selectUnits(
        run.ownerId ?? "",
        config,
        run.brief.knowledgeProduct.trim(),
        run.brief.seedKeyword,
        22_000,
      );
      if (units.length) {
        run.brief.extraContext = buildKnowledgeBlock(run.brief.knowledgeProduct.trim(), units);
        log(run, "knowledge", "ok", `Grounded in ${units.length} knowledge unit(s) for "${run.brief.knowledgeProduct}".`);
      } else {
        log(run, "knowledge", "warn", `No publish-safe knowledge for "${run.brief.knowledgeProduct}" — writing without KB grounding.`);
      }
    } catch (error) {
      log(run, "knowledge", "warn", `Could not load KB (${error instanceof Error ? error.message : "error"}) — writing without it.`);
    }
    await saveRun(run);
  }

  // Pre-write dedup: check the PLANNED topic BEFORE spending a whole generation.
  // The plan is deduped when it is created, but a planned item can still become a
  // duplicate of a post published AFTER the plan was made — so without this gate
  // we would write the full article (and regenerate it 3× more) only to discard
  // it. Checking the seed topic here skips a known duplicate before any writing.
  const plannedTopic = run.brief.seedKeyword?.trim() ?? "";
  // A refresh re-writes an existing post on purpose, so it must NOT be treated
  // as a duplicate of that same post.
  if (plannedTopic && !run.brief.refreshPostId) {
    try {
      const dup = await findDuplicateTopic(run, config, plannedTopic);
      if (dup) {
        log(
          run,
          "dedup",
          "warn",
          `Planned topic "${plannedTopic}" is too similar to already-published "${dup}" — skipped before writing, so no generation was spent. Give this blog a clearly different topic/angle to publish it.`,
        );
        run.reviewStatus = "cancelled";
        run.status = "completed";
        await saveRun(run);
        return run;
      }
    } catch {
      /* pre-check is best-effort; a failure here must never block writing */
    }
  }

  const effective = effectiveAutopilotConfig(run, config, await learningsFor(run));

  // 1. Agent chain (QUARRY → RECON → SCRIBE → POLISH), drained headless. Each
  // step has provider auto-failover built in (see lib/pipeline.ts).
  try {
    for await (const event of executePipeline(run, effective)) {
      if (event.type === "step_error") {
        log(run, event.agentId, "error", event.message);
      }
    }
  } catch (error) {
    run.status = "failed";
    const msg = error instanceof Error ? error.message : "pipeline crashed";
    log(run, "pipeline", "error", msg);
    scheduleRetry(run, msg);
    await saveRun(run);
    return run;
  }

  if (run.status !== "completed") {
    const lastErr =
      run.steps.find((s) => s.status === "error")?.error ?? "Pipeline did not complete.";
    log(run, "pipeline", "error", "Pipeline did not complete; skipping publish.");
    scheduleRetry(run, lastErr);
    await saveRun(run);
    return run;
  }
  log(run, "pipeline", "ok", "Agent chain completed.");

  // Cross-run dedup: never publish the same — or the same kind of — blog twice.
  // Check the finished article's topic against already-published posts and past
  // runs; if too similar, regenerate with a forced-different angle, then skip the
  // run entirely rather than publish a near-duplicate. Skipped for a refresh,
  // which rewrites an existing post on the same topic by design.
  let title = extractArticle(run).title;
  for (let attempt = 0; !run.brief.refreshPostId && attempt <= MAX_DEDUP_TRIES; attempt++) {
    const match = await findDuplicateTopic(run, config, title);
    if (!match) {
      if (attempt > 0) log(run, "dedup", "ok", `Topic is unique after ${attempt} regeneration(s).`);
      break;
    }
    if (attempt === MAX_DEDUP_TRIES) {
      log(run, "dedup", "warn", `Still too similar to "${match}" after ${MAX_DEDUP_TRIES} tries — skipping publish to avoid a duplicate.`);
      run.reviewStatus = "cancelled";
      run.status = "completed";
      await saveRun(run);
      return run;
    }
    log(run, "dedup", "warn", `Topic too similar to "${match}" — regenerating with a different angle (try ${attempt + 1}/${MAX_DEDUP_TRIES}).`);
    const feedback = `IMPORTANT — AVOID A DUPLICATE: your topic/title "${title}" is too similar to an already-published article titled "${match}". Keep the same target keyword, but take a CLEARLY DIFFERENT angle and sub-topic: a distinct title, structure and focus, covering aspects the existing article does not. Do not reuse its framing or produce a near-duplicate.`;
    const ok = await regenerateArticle(run, effective, feedback);
    if (!ok) {
      scheduleRetry(run, "regeneration failed during dedup");
      await saveRun(run); // persist retry.at — other scheduleRetry sites all save
      return run;
    }
    title = extractArticle(run).title;
  }

  // Fresh runs honour the review window; a 0 window publishes immediately.
  return finishAutopilot(run, config, { publishNow: reviewWindowHours(config) <= 0 });
}

/* ── Cross-run topic dedup ───────────────────────────────────────────── */

function dedupWords(s: string): Set<string> {
  return new Set(
    String(s).toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length > 2),
  );
}
function lexicalSim(a: string, b: string): number {
  const sa = dedupWords(a), sb = dedupWords(b);
  if (!sa.size || !sb.size) return 0;
  let inter = 0;
  for (const w of sa) if (sb.has(w)) inter++;
  return Math.max(inter / (sa.size + sb.size - inter), inter / Math.min(sa.size, sb.size));
}

/** The title of an already-published post whose topic is too close to `title`,
 * or null. Semantic match reuses the content-graph's stored embeddings (only the
 * new title is embedded); lexical match covers BrandPilot-published titles and
 * recent run keywords (so pending/not-yet-crawled runs are caught too). */
async function findDuplicateTopic(run: Run, config: AppConfig, title: string): Promise<string | null> {
  if (!title.trim()) return null;
  const owner = run.ownerId ?? "";
  const siteId = run.brief.wordpressSiteId ?? "";

  if (config.openaiApiKey && siteId) {
    try {
      const pages = (await getGraphPages(owner, siteId)).filter(
        (p) => p.type === "post" && Array.isArray(p.embedding) && p.embedding.length,
      );
      if (pages.length) {
        const qv = await embedText(config.openaiApiKey, title);
        let best = { score: 0, title: "" };
        for (const p of pages) {
          const s = cosineSimilarity(qv, p.embedding as number[]);
          if (s > best.score) best = { score: s, title: p.title };
        }
        if (best.score >= DEDUP_SIM) return best.title || "an existing post";
      }
    } catch {
      /* fall through to lexical */
    }
  }

  const titles: string[] = [];
  try {
    for (const p of await listPublishedPosts(owner, { limit: 1000 })) titles.push(p.title);
  } catch {
    /* none */
  }
  try {
    for (const r of await listRunSummaries(owner)) if (r.id !== run.id && r.title) titles.push(r.title);
  } catch {
    /* none */
  }
  for (const t of titles) if (lexicalSim(title, t) >= DEDUP_LEX) return t;
  return null;
}

/** Re-run SCRIBE and everything after it with feedback, WITHOUT publishing (the
 * dedup gate re-checks and decides). Returns false if a step fails. */
async function regenerateArticle(run: Run, effective: AppConfig, feedback: string): Promise<boolean> {
  let idx = run.steps.findIndex((s) => s.agentId === "scribe");
  if (idx === -1) idx = 0;
  for (let i = idx; i < run.steps.length; i++) {
    run.steps[i] = { agentId: run.steps[i].agentId, status: "pending", output: "" };
  }
  run.steps[idx].feedback = feedback;
  run.status = "running";
  await saveRun(run);
  for (let i = idx; i < run.steps.length; i++) {
    for await (const _ of executeStep(run, effective, i)) void _;
    if (run.steps[i].status !== "done") {
      run.status = "failed";
      await saveRun(run);
      return false;
    }
  }
  run.status = "completed";
  await saveRun(run);
  return true;
}

function reviewWindowHours(config: AppConfig): number {
  const h = config.autopilot?.reviewWindowHours;
  return typeof h === "number" && h >= 0 ? h : 5;
}

/**
 * Re-runs one agent step (and everything after it), then finishes the run. Used
 * by the "re-run this step" action — e.g. SCRIBE failed on a bad key, fix the
 * key and re-run just SCRIBE onward, optionally with human feedback that the
 * agent must address.
 */
export async function rerunAutopilotFromStep(
  run: Run,
  config: AppConfig,
  agentId: AgentId,
  feedback?: string,
  publishNow = true,
): Promise<Run> {
  const effective = effectiveAutopilotConfig(run, config, await learningsFor(run));
  const idx = run.steps.findIndex((s) => s.agentId === agentId);
  if (idx === -1) {
    log(run, "rerun", "error", `Step ${agentId} not found on this run.`);
    await saveRun(run);
    return run;
  }

  // Reset this step and everything downstream; keep earlier outputs so the
  // re-run builds on them. Attach feedback to the target step.
  for (let i = idx; i < run.steps.length; i++) {
    run.steps[i] = { agentId: run.steps[i].agentId, status: "pending", output: "" };
  }
  if (feedback?.trim()) run.steps[idx].feedback = feedback.trim();
  run.status = "running";
  log(run, "rerun", "ok", `Re-running from ${agentId}${feedback?.trim() ? " with feedback" : ""}.`);
  await saveRun(run);

  for (let i = idx; i < run.steps.length; i++) {
    for await (const _ of executeStep(run, effective, i)) {
      void _;
    }
    if (run.steps[i].status !== "done") {
      run.status = "failed";
      const err = run.steps[i].error ?? "step failed";
      log(run, run.steps[i].agentId, "error", err);
      scheduleRetry(run, err);
      await saveRun(run);
      return run;
    }
  }
  run.status = "completed";
  await saveRun(run);
  // The caller chooses: publish the re-run immediately, or hold it back in the
  // review window (auto-publishes when the window elapses).
  return finishAutopilot(run, config, { publishNow });
}

/**
 * After the agent chain: build the featured image + rendered content, then
 * either hold the run for review (auto-publish after the window) or publish now.
 * Safe to call again — an already-published run is not published twice.
 */
export async function finishAutopilot(
  run: Run,
  config: AppConfig,
  opts: { publishNow?: boolean } = {},
): Promise<Run> {
  if (run.published) {
    log(run, "publish", "warn", "Run is already published; skipping re-publish.");
    await saveRun(run);
    return run;
  }

  // Headless target (Next.js / custom API): no WordPress image/schema prep — the
  // headless publisher builds the post straight from the article. Score GEO,
  // then publish now or hold for the review window (the tick routes the deferred
  // publish back through publishPrepared, which also handles headless).
  if (run.brief.headlessSiteId?.trim() && !run.brief.wordpressSiteId?.trim()) {
    const hsite = resolvePublishHeadlessSite(config, run.brief.headlessSiteId);
    if (!hsite) {
      log(run, "publish", "error", `Headless site "${run.brief.headlessSiteId}" is not configured; cannot publish.`);
      run.reviewStatus = "failed";
      run.status = "failed";
      await saveRun(run);
      return run;
    }
    const hArticle = extractArticle(run);
    if (!hArticle.markdown.trim()) {
      log(run, "publish", "error", "No article body was produced; nothing to publish.");
      await saveRun(run);
      return run;
    }
    try {
      run.geoScore = scoreArticleGeo(hArticle);
      log(run, "geo", "ok", `AI-citation readiness ${run.geoScore.overall}/100.`);
    } catch {
      /* best-effort */
    }
    if (opts.publishNow) return publishPrepared(run, config);
    const hHours = reviewWindowHours(config);
    run.reviewStatus = "pending";
    run.publishAfter = new Date(Date.now() + hHours * 3600_000).toISOString();
    run.status = "completed";
    log(run, "review", "ok", `Ready — held for review; auto-publishes to ${hsite.label || hsite.apiUrl} at ${run.publishAfter}.`);
    await saveRun(run);
    return run;
  }

  const site = resolvePublishSite(config, run.brief.wordpressSiteId);
  if (!site) {
    log(
      run,
      "publish",
      "error",
      run.brief.wordpressSiteId?.trim()
        ? `Publish site "${run.brief.wordpressSiteId}" is not one of your configured WordPress sites; refusing to publish (will not fall back to another site).`
        : "No publish site is set for this blog, and more than one WordPress site exists — refusing to guess. Set the correct site for this product and re-write it.",
    );
    run.reviewStatus = "failed";
    run.status = "failed";
    await saveRun(run);
    return run;
  }

  const article = extractArticle(run);
  if (!article.markdown.trim()) {
    log(run, "publish", "error", "No article body was produced; nothing to publish.");
    await saveRun(run);
    return run;
  }

  await buildPendingPublish(run, config, site, article);

  if (opts.publishNow) {
    return publishPrepared(run, config);
  }

  // Hold for review; the scheduler tick publishes it when the window elapses.
  const hours = reviewWindowHours(config);
  run.reviewStatus = "pending";
  run.publishAfter = new Date(Date.now() + hours * 3600_000).toISOString();
  run.status = "completed";
  log(
    run,
    "review",
    "ok",
    `Ready — held for review; auto-publishes at ${run.publishAfter} (in ${hours}h) unless you publish, cancel, or give feedback.`,
  );
  await saveRun(run);
  return run;
}

/**
 * Builds the featured image (brand template first, Magnific fallback) and the
 * rendered post content, and stores them on the run as `pendingPublish` so the
 * publish step (now or after the review window) is a single WordPress call.
 */
export async function buildPendingPublish(
  run: Run,
  config: AppConfig,
  site: WordPressSite,
  article: ReturnType<typeof extractArticle>,
): Promise<void> {
  const media = new Map<number, ResolvedMedia>();
  let featuredMediaId: number | undefined;
  let markdown = article.markdown;
  const template = run.brand.template;

  if (template?.imageDataUrl) {
    // Template mode: one featured image (title rendered on the template), no
    // body images. Body [IMAGE:...] markers are stripped below.
    try {
      const rendered = await renderTitleOnTemplate(template, article.title);
      const filename = `${slugify(article.title)}-featured.${rendered.ext}`;
      const uploaded = await uploadImageBuffer(site, {
        bytes: rendered.bytes,
        contentType: rendered.contentType,
        filename,
        alt: article.title,
      });
      featuredMediaId = uploaded.id;
      run.generatedImages = [
        {
          role: "featured",
          prompt: "brand template",
          description: article.title,
          filename,
          wpMediaId: uploaded.id,
          wpSourceUrl: uploaded.sourceUrl,
        },
      ];
      log(run, "images", "ok", "Featured image made from the brand template.");
    } catch (error) {
      log(
        run,
        "images",
        "warn",
        `Template image failed: ${error instanceof Error ? error.message : "unknown"} — publishing without a featured image.`,
      );
    }
  } else if (run.brief.generateImages !== false && config.magnificApiKey) {
    const result = await generateAndUploadImages(run, config, site, article.title, markdown);
    markdown = result.markdown;
    featuredMediaId = result.featuredMediaId;
    for (const [slot, m] of result.media) media.set(slot, m);
    run.generatedImages = result.images;
  } else {
    log(run, "images", "warn", "No brand template and no Magnific key — publishing without images.");
  }

  // Drop any unresolved [IMAGE:/VIDEO:] markers (descriptive, no upload) so no
  // placeholder reaches the live post. Slot refs [IMAGE:#1] are kept.
  markdown = markdown
    .split("\n")
    .filter((l) => !/^\[(IMAGE|VIDEO):\s*(?!#\d)/i.test(l.trim()))
    .join("\n");

  // Resolve category + tags. Category: fixed id, or AI-picked from existing
  // categories (POLISH suggests one), falling back to the fixed id. Tags: from
  // POLISH's suggestions, created if missing.
  const { categoryName, tagNames } = extractPolishTaxonomy(run);
  let categoryIds: number[] | undefined;
  if (run.brief.categoryAuto) {
    const cats = await fetchCategories(site).catch(() => []);
    const matched = matchCategory(cats, categoryName);
    const id = matched ?? run.brief.categoryId;
    if (id) {
      categoryIds = [id];
      log(run, "category", "ok", `Category: ${matched ? `matched "${categoryName}"` : "fell back to default"} (#${id}).`);
    } else {
      log(run, "category", "warn", "No matching category; post uses the site default.");
    }
  } else if (run.brief.categoryId) {
    categoryIds = [run.brief.categoryId];
  }
  const tagIds = await ensureTags(site, tagNames).catch(() => []);
  if (tagIds.length) log(run, "tags", "ok", `Applied ${tagIds.length} tag(s).`);

  // Structured data: a BlogPosting + FAQPage JSON-LD block appended to the post,
  // so Google rich results and AI answer engines read the post structurally.
  const schemaBlock = buildSchemaBlockFor({
    article,
    brandName: run.brand.brandName || run.brand.name,
    siteUrl: run.brand.websiteUrl || site.siteUrl,
    authorName: run.brand.brandName || run.brand.name,
    imageUrl: run.generatedImages?.find((i) => i.role === "featured")?.wpSourceUrl,
    datePublished: new Date().toISOString(),
  });
  if (schemaBlock) {
    const faqs = parseFaqs(article.markdown).length;
    log(run, "schema", "ok", `Added JSON-LD: BlogPosting${faqs >= 2 ? ` + FAQPage (${faqs} Q&A)` : ""}.`);
  }

  run.pendingPublish = {
    siteId: site.id,
    siteLabel: site.label || site.siteUrl,
    title: article.title,
    content: markdownToBlocks(markdown, media) + schemaBlock,
    // Always carry a slug: it is the idempotency key publishPrepared uses to
    // adopt an already-created post after a timed-out create. POLISH sometimes
    // omits the URL slug (no HERALD in the autopilot roster), so fall back to a
    // deterministic slug from the title — otherwise an empty slug skips the
    // duplicate guard and a retry re-creates the post.
    slug: article.slug || slugify(article.title),
    metaTitle: article.metaTitle,
    metaDescription: article.metaDescription,
    focusKeyword: article.focusKeyword,
    featuredMediaId,
    categoryIds,
    tagIds: tagIds.length ? tagIds : undefined,
  };

  // GEO/AEO citation-readiness score for the finished article, so every
  // published post carries a quotability signal we can show and learn from.
  try {
    run.geoScore = scoreArticleGeo(article);
    log(
      run,
      "geo",
      "ok",
      `AI-citation readiness ${run.geoScore.overall}/100 (AI Overview ${run.geoScore.engines.aiOverview}, Perplexity ${run.geoScore.engines.perplexity}, ChatGPT ${run.geoScore.engines.chatgpt}).`,
    );
  } catch {
    /* scoring is best-effort; never block a publish on it */
  }

  await saveRun(run);
}

/** Pulls the suggested category name + tag names from POLISH's output. */
export function extractPolishTaxonomy(run: Run): {
  categoryName?: string;
  tagNames: string[];
} {
  const block = section(outputOf(run, "polish"), "CATEGORY & TAGS", "polish");
  if (!block) return { tagNames: [] };
  const clean = (s: string) =>
    s.replace(/\*\*/g, "").replace(/^[-*\s]+/, "").replace(/[`"']/g, "").trim();
  const categoryName = clean(
    /category\s*:?\**\s*:?\s*(.+)/i.exec(block)?.[1]?.split("\n")[0] ?? "",
  ) || undefined;
  const tagsRaw = /tags\s*:?\**\s*:?\s*(.+)/i.exec(block)?.[1]?.split("\n")[0] ?? "";
  const tagNames = tagsRaw
    .split(/,|·|\||;/)
    .map((t) => clean(t).replace(/^#/, ""))
    .filter(Boolean);
  return { categoryName, tagNames };
}

/**
 * Publishes the prepared payload to WordPress and adds reverse internal links.
 * Called by finishAutopilot (immediate), the "Publish now" action, and the
 * scheduler tick when a review window elapses.
 */
/**
 * Publish an autopilot run to a headless (Next.js / custom API) target. Mirrors
 * publishPrepared's safety rails (kill switch, pause, attempt cap) but publishes
 * straight from the article via the configured field mapping — no WordPress
 * image upload, categories or pending payload.
 */
async function publishHeadlessRun(run: Run, config: AppConfig): Promise<Run> {
  if (run.published || run.reviewStatus === "published") return run;

  if (publishDisabled()) {
    if (run.reviewStatus === "publishing") run.reviewStatus = "pending";
    log(run, "publish", "warn", "Publishing is disabled (WP_PUBLISH_DISABLED) — skipped, no post created.");
    await saveRun(run);
    return run;
  }
  if (config.publishingPaused) {
    if (run.reviewStatus === "publishing") run.reviewStatus = "pending";
    log(run, "publish", "warn", "Publishing is paused in BrandPilot — skipped. Resume publishing to let it post.");
    await saveRun(run);
    return run;
  }

  const attempts = (run.publishAttempts ?? 0) + 1;
  run.publishAttempts = attempts;
  if (attempts > MAX_PUBLISH_ATTEMPTS) {
    log(run, "publish", "error", `Reached the ${MAX_PUBLISH_ATTEMPTS}-attempt publish cap — refusing to publish again.`);
    run.reviewStatus = "failed";
    run.status = "failed";
    await saveRun(run);
    return run;
  }

  const site = resolvePublishHeadlessSite(config, run.brief.headlessSiteId);
  if (!site) {
    log(run, "publish", "error", "Headless site not found; cannot publish.");
    run.reviewStatus = "failed";
    await saveRun(run);
    return run;
  }

  const article = extractArticle(run);
  if (!article.markdown.trim()) {
    log(run, "publish", "error", "No article body to publish.");
    run.reviewStatus = "failed";
    await saveRun(run);
    return run;
  }

  const tax = extractPolishTaxonomy(run);
  try {
    const result = await headlessCreatePost(site, article, new Map(), {
      category: tax.categoryName,
      tag: tax.tagNames[0],
    });
    const link =
      site.canonicalBase && article.slug
        ? `${site.canonicalBase.replace(/\/$/, "")}/${article.slug}`
        : site.apiUrl;
    run.published = {
      id: Number(result.id) || 0,
      link,
      editUrl: link,
      status: result.status || "published",
      rankMathApplied: false,
      siteId: site.id,
      siteLabel: site.label || site.apiUrl,
      createdAt: new Date().toISOString(),
    };
    run.reviewStatus = "published";
    if (run.brief.planItemId) {
      await query(
        "UPDATE content_plan_items SET publish_status = 'published' WHERE run_id = $1",
        [run.id],
      ).catch(() => {});
    }
    log(run, "publish", "ok", `Published to ${site.label || site.apiUrl}: ${link}`);
    await saveRun(run);
    return run;
  } catch (error) {
    const msg = error instanceof Error ? error.message : "headless publish failed";
    log(run, "publish", "error", msg);
    scheduleRetry(run, msg);
    await saveRun(run);
    return run;
  }
}

export async function publishPrepared(run: Run, config: AppConfig): Promise<Run> {
  // Already live — never re-create. (Terminal states also stop here.)
  if (run.published || run.reviewStatus === "published") return run;

  // Headless target: publish via the custom API, not WordPress. Covers the
  // immediate publish and the scheduler tick's deferred publish alike.
  if (run.brief.headlessSiteId?.trim() && !run.brief.wordpressSiteId?.trim()) {
    return publishHeadlessRun(run, config);
  }

  const pp = run.pendingPublish;
  if (!pp) {
    log(run, "publish", "error", "Nothing prepared to publish.");
    run.reviewStatus = "failed";
    await saveRun(run);
    return run;
  }

  // Global kill switch — never create a live post while set. Non-destructive:
  // the run stays queued (the scheduler tick also skips the publish loop while
  // disabled), so it publishes normally once re-enabled.
  if (publishDisabled()) {
    // If a tick already claimed this run (pending→publishing) and the switch
    // flipped mid-flight, restore it to 'pending' so it is not stranded in
    // 'publishing' (which neither the publish nor retry loop would ever re-select).
    if (run.reviewStatus === "publishing") run.reviewStatus = "pending";
    log(run, "publish", "warn", "Publishing is disabled (WP_PUBLISH_DISABLED) — skipped, no post created.");
    await saveRun(run);
    return run;
  }

  // Persisted, user-controllable pause (set while re-setting up schedules).
  // Non-destructive: the run stays queued (not marked failed), so it publishes
  // normally once publishing is resumed in the app.
  if (config.publishingPaused) {
    if (run.reviewStatus === "publishing") run.reviewStatus = "pending";
    log(run, "publish", "warn", "Publishing is paused in BrandPilot — skipped, no post created. Resume publishing to let it post.");
    await saveRun(run);
    return run;
  }

  // Hard safety rail: never attempt to publish one run more than a few times.
  // This alone stops any re-queue loop from flooding WordPress.
  const attempts = (run.publishAttempts ?? 0) + 1;
  run.publishAttempts = attempts;
  if (attempts > MAX_PUBLISH_ATTEMPTS) {
    log(
      run,
      "publish",
      "error",
      `Reached the ${MAX_PUBLISH_ATTEMPTS}-attempt publish cap — refusing to publish again (prevents duplicate flooding).`,
    );
    run.reviewStatus = "failed";
    run.status = "failed";
    await saveRun(run);
    return run;
  }

  const site =
    resolvePublishSite(config, pp.siteId) ??
    resolvePublishSite(config, run.brief.wordpressSiteId);
  if (!site) {
    log(
      run,
      "publish",
      "error",
      "Publish site not found (or ambiguous with multiple sites); refusing to publish to avoid posting to the wrong site.",
    );
    run.reviewStatus = "failed";
    await saveRun(run);
    return run;
  }

  // Idempotency guard: if a post with this slug already exists on the site, a
  // previous attempt already created it (e.g. WordPress created it but the
  // response timed out) — adopt it instead of creating a duplicate. Skipped for
  // a refresh, where the slug intentionally matches the post we are updating.
  if (pp.slug && !run.brief.refreshPostId) {
    try {
      const existing = await findPostBySlug(site, pp.slug);
      if (existing) {
        run.published = {
          id: existing.id,
          status: existing.status,
          link: existing.link,
          editUrl: existing.link,
          rankMathApplied: false,
          siteId: site.id,
          siteLabel: pp.siteLabel,
          createdAt: new Date().toISOString(),
        };
        run.reviewStatus = "published";
        if (run.brief.planItemId) {
          await query(
            "UPDATE content_plan_items SET publish_status = 'published' WHERE run_id = $1",
            [run.id],
          ).catch(() => {});
        }
        log(run, "publish", "ok", `Post already exists (id ${existing.id}, slug "${pp.slug}") — skipped create, adopted it.`);
        await saveRun(run);
        return run;
      }
    } catch (error) {
      // Lookup failed (network/auth). Do NOT create blindly — fail safe so we
      // never risk a duplicate when we cannot verify existence.
      log(run, "publish", "error", `Could not verify whether the post already exists (${error instanceof Error ? error.message : "lookup failed"}); not creating to avoid a duplicate.`);
      run.reviewStatus = "failed";
      run.status = "failed";
      scheduleRetry(run, "slug existence check failed");
      await saveRun(run);
      return run;
    }
  }

  // Dry-run: log exactly what WOULD be created, create nothing.
  if (publishDryRun()) {
    log(
      run,
      "publish",
      "ok",
      `DRY-RUN: would create post "${pp.title}" (slug "${pp.slug ?? "—"}") on ${pp.siteLabel}. No WordPress call made.`,
    );
    run.reviewStatus = "failed";
    await saveRun(run);
    return run;
  }

  try {
    const draftInput = {
      title: pp.title,
      content: pp.content,
      slug: pp.slug,
      metaTitle: pp.metaTitle,
      metaDescription: pp.metaDescription,
      focusKeyword: pp.focusKeyword,
      featuredMediaId: pp.featuredMediaId,
    };
    // A refresh UPDATES the existing post in place (same URL); otherwise create.
    const post = run.brief.refreshPostId
      ? await updatePost(site, run.brief.refreshPostId, draftInput, {
          categories: pp.categoryIds,
          tags: pp.tagIds,
        })
      : await createPost(site, draftInput, "publish", {
          categories: pp.categoryIds,
          tags: pp.tagIds,
        });
    if (run.brief.refreshPostId) log(run, "publish", "ok", `Refreshed existing post #${run.brief.refreshPostId}.`);
    run.published = {
      ...post,
      siteId: site.id,
      siteLabel: pp.siteLabel,
      createdAt: new Date().toISOString(),
    };
    run.reviewStatus = "published";
    // Reconcile a Knowledge-tab content-plan item, if this run came from one.
    if (run.brief.planItemId) {
      await query(
        "UPDATE content_plan_items SET publish_status = 'published' WHERE run_id = $1",
        [run.id],
      ).catch(() => {});
    }
    log(run, "publish", "ok", `Published live: ${post.link}`);

    // Schedule post-publish performance monitoring when Google is connected.
    if (config.google?.refreshToken && !run.monitoring) {
      const days = (
        config.autopilot?.monitorCheckpointsDays?.length
          ? config.autopilot.monitorCheckpointsDays
          : [10, 30, 60]
      )
        .filter((d) => d > 0)
        .sort((a, b) => a - b);
      if (days.length) {
        run.monitoring = {
          checkpointsDays: days,
          nextCheckAt: new Date(Date.now() + days[0] * 86_400_000).toISOString(),
          checks: [],
        };
        log(run, "monitor", "ok", `Performance monitoring scheduled: +${days.join("/+")} days.`);
      }
    }
    await saveRun(run);
  } catch (error) {
    const msg = error instanceof Error ? error.message : "publish failed";
    run.status = "failed";
    // CRITICAL: mark the review terminal so the scheduler's dueForPublishRuns
    // (which selects reviewStatus='pending') cannot re-select and re-POST this
    // run every tick. Re-attempts, if any, go through the bounded retry path,
    // which is idempotency-guarded above. Leaving this 'pending' is exactly what
    // flooded the site with duplicates.
    run.reviewStatus = "failed";
    if (run.brief.planItemId) {
      await query(
        "UPDATE content_plan_items SET publish_status = 'failed' WHERE run_id = $1",
        [run.id],
      ).catch(() => {});
    }
    log(run, "publish", "error", msg);
    scheduleRetry(run, msg);
    await saveRun(run);
    return run;
  }

  if (run.brief.autoReverseLink !== false && run.published) {
    try {
      run.reverseLinks = await addReverseLinks(run, config, site);
      const applied = run.reverseLinks.filter((r) => r.applied).length;
      log(run, "reverse-links", applied ? "ok" : "warn", `Added ${applied} reverse link(s).`);
    } catch (error) {
      log(run, "reverse-links", "warn", error instanceof Error ? error.message : "reverse linking failed");
    }
    await saveRun(run);
  }
  return run;
}

/** Marks a pending-review run as cancelled so it will not auto-publish. */
export async function cancelAutopilot(run: Run): Promise<Run> {
  if (run.published) return run;
  run.reviewStatus = "cancelled";
  run.publishAfter = undefined;
  log(run, "review", "ok", "Publishing cancelled by a human.");
  await saveRun(run);
  return run;
}

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "post";

/* ── Image generation ────────────────────────────────────────────── */

const DESCRIPTIVE_IMAGE = /^\[IMAGE:\s*(?!#\d)(.+?)\]\s*$/i;

async function generateAndUploadImages(
  run: Run,
  config: AppConfig,
  site: WordPressSite,
  title: string,
  markdown: string,
): Promise<{
  markdown: string;
  media: Map<number, ResolvedMedia>;
  featuredMediaId?: number;
  images: GeneratedImage[];
}> {
  const media = new Map<number, ResolvedMedia>();
  const images: GeneratedImage[] = [];
  const brandName = run.brand.brandName || "the brand";
  const styleSuffix =
    "Professional editorial blog illustration, clean modern flat style, high detail, no text, no words, no watermark, no logos.";

  let slot = 0;
  let featuredMediaId: number | undefined;

  const makeImage = async (
    role: GeneratedImage["role"],
    description: string,
  ): Promise<GeneratedImage> => {
    const prompt = `${description}. Context: article titled "${title}" for ${brandName}. ${styleSuffix}`;
    const img: GeneratedImage = {
      role,
      prompt,
      description,
      filename: "",
    };
    try {
      const { finalUrl, upscaled, upscaleError } = await createBlogImage(config.magnificApiKey, {
        prompt,
        aspectRatio: "widescreen_16_9",
        resolution: "2k",
        model: "realism",
        upscale: true,
        upscaleFor: "films_n_photography",
      });
      img.magnificUrl = finalUrl;
      img.upscaledUrl = upscaled ? finalUrl : undefined;
      if (upscaleError) log(run, "images", "warn", `Upscale skipped: ${upscaleError}`);

      const uploaded = await uploadImage(site, {
        slot: role === "featured" ? 0 : ++slot,
        type: "image",
        url: finalUrl,
        description,
      });
      img.wpMediaId = uploaded.id;
      img.wpSourceUrl = uploaded.sourceUrl;
      if (role === "featured") {
        featuredMediaId = uploaded.id;
      } else {
        img.slot = slot;
        media.set(slot, { type: "image", url: uploaded.sourceUrl, description, id: uploaded.id });
      }
    } catch (error) {
      img.error = error instanceof Error ? error.message : "image failed";
      log(run, "images", "warn", `Image failed (${role}): ${img.error}`);
    }
    return img;
  };

  // Featured image — from HERALD's brief if present, else the title.
  const featuredBrief =
    firstMeaningfulLine(section(outputOf(run, "herald"), "FEATURED IMAGE BRIEF", "herald")) ||
    `Hero image representing: ${title}`;
  images.push(await makeImage("featured", featuredBrief));

  // Body images — one per descriptive [IMAGE: …] marker, rewritten to a slot ref.
  const lines = markdown.split("\n");
  const outLines: string[] = [];
  let bodyCount = 0;
  for (const line of lines) {
    const m = DESCRIPTIVE_IMAGE.exec(line.trim());
    if (m && bodyCount < MAX_BODY_IMAGES) {
      bodyCount++;
      const before = slot;
      const image = await makeImage("body", m[1].trim());
      images.push(image);
      // Only rewrite the marker if the upload actually produced a slot.
      if (slot > before && image.slot) {
        outLines.push(`[IMAGE:#${image.slot}]`);
      } else {
        outLines.push(line); // leave the descriptive marker → visible placeholder
      }
    } else {
      outLines.push(line);
    }
  }

  return { markdown: outLines.join("\n"), media, featuredMediaId, images };
}

function firstMeaningfulLine(block: string | null | undefined): string | undefined {
  if (!block) return undefined;
  const line = block
    .split("\n")
    .map((l) => l.replace(/^[-*#>\s]+/, "").trim())
    .find((l) => l.length > 8);
  return line;
}

/* ── Reverse internal linking ────────────────────────────────────── */

const MAX_REVERSE_LINKS = 2;

/**
 * Adds a natural contextual link from up to two related existing posts to the
 * new one. Candidate ranking is keyword/title overlap; the insertion itself is
 * done by a cheap model that must return the post's content unchanged except for
 * one added `<a>` link, or NO_SPOT. Guardrails reject any edit that mangles the
 * post (wrong length, missing/duplicate link). Revisions are captured for
 * rollback, and every attempt is recorded — matching the blueprint's audit-log
 * and conservative-edit requirements.
 */
async function addReverseLinks(
  run: Run,
  config: AppConfig,
  site: WordPressSite,
): Promise<ReverseLink[]> {
  const newUrl = run.published!.link;
  const primary =
    extractArticle(run).focusKeyword || run.brief.seedKeyword || run.brief.title;
  const keywordWords = new Set(
    primary.toLowerCase().split(/\s+/).filter((w) => w.length > 3),
  );

  // Prefer the semantic content graph (embeddings); fall back to lexical overlap
  // when there is no graph/embeddings yet.
  const ownerId = run.ownerId ?? "";
  const queryText = `${extractArticle(run).title}\n${primary}`;
  let candidates =
    (await relatedPostsForText(config, ownerId, site.id, queryText, newUrl, MAX_REVERSE_LINKS).catch(
      () => null,
    )) ?? null;
  if (!candidates) {
    const index = await fetchSiteIndex(site).catch(() => [] as SitePage[]);
    candidates = index
      .filter((p) => p.type === "post" && p.url !== newUrl)
      .map((p) => ({ page: p, score: overlapScore(p, keywordWords) }))
      .filter((c) => c.score >= 2)
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_REVERSE_LINKS)
      .map((c) => c.page);
  }

  const writer = autopilotAgents(config);
  const writerCfg = writer.scribe; // whatever provider the writing step uses
  const apiKey =
    writerCfg.provider === "anthropic"
      ? config.anthropicApiKey
      : writerCfg.provider === "deepseek"
        ? config.deepseekApiKey
        : config.openaiApiKey;

  const results: ReverseLink[] = [];
  for (const page of candidates) {
    const result: ReverseLink = {
      sourceId: page.id,
      sourceUrl: page.url,
      sourceTitle: page.title,
      anchor: primary,
      applied: false,
    };
    try {
      const existing = await getPostContent(site, page.id);
      if (!existing || !existing.content.trim()) {
        result.error = "could not read post content";
        results.push(result);
        continue;
      }
      result.revisionId = existing.revisionId;

      const edited = await insertContextualLink({
        content: existing.content,
        targetUrl: newUrl,
        targetTitle: extractArticle(run).title,
        anchorHint: primary,
        apiKey,
        agent: writerCfg,
      });

      if (!edited) {
        result.error = "no natural spot found";
        results.push(result);
        continue;
      }
      const ok = await updatePostContent(site, page.id, edited.content);
      result.applied = ok;
      result.anchor = edited.anchor;
      if (!ok) result.error = "WordPress rejected the update";
    } catch (error) {
      result.error = error instanceof Error ? error.message : "failed";
    }
    results.push(result);
  }
  return results;
}

function overlapScore(page: SitePage, keywordWords: Set<string>): number {
  const hay = `${page.title} ${page.excerpt}`.toLowerCase();
  let score = 0;
  for (const w of keywordWords) if (hay.includes(w)) score++;
  return score;
}

/**
 * Asks the writing model to add exactly one contextual link to the given target
 * inside the post's existing content. Returns null when there is no natural spot
 * or the edit fails validation.
 */
async function insertContextualLink(opts: {
  content: string;
  targetUrl: string;
  targetTitle: string;
  anchorHint: string;
  apiKey: string;
  agent: AgentConfig;
}): Promise<{ content: string; anchor: string } | null> {
  const system = `You edit existing HTML blog posts to add ONE internal link. Rules:
- Return the FULL post content back, byte-for-byte identical EXCEPT for adding exactly one <a href="TARGET">…</a> around a short, descriptive, already-existing phrase where the link is genuinely relevant and helpful.
- The anchor must be natural existing text (2–6 words), never "click here"/"read more", never keyword-stuffed. Do not add new sentences or paragraphs. Do not touch any other markup.
- If there is no genuinely relevant, natural spot, output exactly: NO_SPOT
Output ONLY the edited content (or NO_SPOT). No commentary, no code fences.`;

  const user = `TARGET URL: ${opts.targetUrl}
TARGET ARTICLE: ${opts.targetTitle}
SUGGESTED TOPIC/ANCHOR: ${opts.anchorHint}

POST CONTENT:
${opts.content}`;

  let out = "";
  try {
    const res = await runAgent({
      config: { ...opts.agent, webSearch: false, effort: "low" },
      system,
      user,
      apiKey: opts.apiKey,
      onDelta: () => {},
    });
    out = res.text.trim();
  } catch {
    return null;
  }

  if (!out || /^NO_SPOT$/i.test(out)) return null;
  out = out.replace(/^```[a-z]*\n?/i, "").replace(/```$/i, "").trim();

  // Guardrails: the target must appear exactly once, and the body must not have
  // been rewritten wholesale (length within 40% of the original + the anchor).
  const linkCount = (out.match(new RegExp(escapeRegExp(opts.targetUrl), "g")) ?? []).length;
  if (linkCount !== 1) return null;
  const ratio = out.length / Math.max(1, opts.content.length);
  if (ratio < 0.85 || ratio > 1.25) return null;

  const anchor =
    /<a[^>]*href=["']?[^"'>]*["']?[^>]*>(.*?)<\/a>/i
      .exec(out.slice(out.indexOf(opts.targetUrl) - 200, out.indexOf(opts.targetUrl) + 200))?.[1]
      ?.replace(/<[^>]*>/g, "")
      .trim() || opts.anchorHint;

  return { content: out, anchor };
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
