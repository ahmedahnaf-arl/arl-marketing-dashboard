import { AUTOPILOT_AGENT_IDS, executeAutopilot } from "./autopilot";
import { logActivity } from "./activity";
import { newRunId, resolveBrand, saveRun, saveSchedule } from "./store";
import { localYmd, zonedTimeToUtc } from "./timezone";
import type {
  AppConfig,
  Brief,
  ContentLanguage,
  Run,
  Schedule,
} from "./types";

/* ── Next-run computation ────────────────────────────────────────── */

/**
 * The next fire time for a schedule, as an ISO string. Daily/weekly resolve the
 * next matching wall-clock time in the schedule's timezone; interval just adds
 * the minutes. Returns undefined if the schedule can never fire (e.g. weekly
 * with no days).
 */
export function computeNextRun(
  schedule: Schedule,
  from: Date = new Date(),
): string | undefined {
  const tz = schedule.timezone || "Asia/Dhaka";

  if (schedule.frequency === "interval") {
    const minutes = Math.max(15, schedule.intervalMinutes ?? 1440);
    return new Date(from.getTime() + minutes * 60000).toISOString();
  }

  const [hh, mm] = (schedule.timeOfDay || "09:00").split(":").map(Number);
  const hour = Number.isFinite(hh) ? hh : 9;
  const minute = Number.isFinite(mm) ? mm : 0;
  const allowedDays =
    schedule.frequency === "weekly"
      ? new Set(schedule.daysOfWeek?.length ? schedule.daysOfWeek : [1])
      : null;

  // Walk forward day by day until a candidate is in the future and allowed.
  for (let i = 0; i < 15; i++) {
    const probe = new Date(from.getTime() + i * 24 * 60 * 60000);
    const { y, m, d } = localYmd(probe, tz);
    const candidate = zonedTimeToUtc(y, m, d, hour, minute, tz);
    if (candidate.getTime() <= from.getTime()) continue;
    if (allowedDays) {
      // Weekday of the candidate in the schedule's own timezone.
      const wd = new Date(candidate).toLocaleDateString("en-US", {
        timeZone: tz,
        weekday: "short",
      });
      const dayIdx = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(wd);
      if (!allowedDays.has(dayIdx)) continue;
    }
    return candidate.toISOString();
  }
  return undefined;
}

/* ── Run building & execution ────────────────────────────────────── */

export interface AutopilotRunInput {
  seedKeyword: string;
  brandProfileId: string;
  wordpressSiteId: string;
  /** Headless (Next.js / custom API) target; set this OR wordpressSiteId. */
  headlessSiteId?: string;
  /** Company KB product to ground the article in. */
  knowledgeProduct?: string;
  contentLanguage?: ContentLanguage;
  geoLocation?: string;
  ahrefsCountry?: string;
  wordCount?: number;
  generateImages?: boolean;
  autoReverseLink?: boolean;
  categoryId?: number;
  categoryAuto?: boolean;
  scheduleId?: string;
}

/** Builds (but does not save) an autopilot run for one keyword. */
export function buildAutopilotRun(
  config: AppConfig,
  userId: string,
  input: AutopilotRunInput,
): Run {
  const brand = resolveBrand(config, input.brandProfileId);
  const now = new Date().toISOString();
  const brief: Brief = {
    track: "autopilot",
    title: input.seedKeyword,
    contentLanguage: input.contentLanguage ?? "English",
    brandProfileId: input.brandProfileId,
    objective: `Publish an SEO-optimized blog post targeting "${input.seedKeyword}".`,
    audience: "",
    product: brand.productInfo || "",
    offer: "",
    platform: "WordPress blog",
    format: "Blog article",
    deadline: "",
    geoLocation: input.geoLocation,
    seedKeyword: input.seedKeyword,
    // Bound article length: explicit input → the operator's autopilot default →
    // 1200. Without any target SCRIBE follows RECON's recommendation, which on
    // competitive terms can run very long.
    wordCount: input.wordCount ?? config.autopilot?.defaultWordCount ?? 1200,
    ahrefsCountry: input.ahrefsCountry ?? "bd",
    wordpressSiteId: input.wordpressSiteId,
    headlessSiteId: input.headlessSiteId,
    extraContext: "",
    autoPublish: true,
    generateImages: input.generateImages ?? true,
    autoReverseLink: input.autoReverseLink ?? true,
    categoryId: input.categoryId,
    categoryAuto: input.categoryAuto ?? false,
    scheduleId: input.scheduleId,
    knowledgeProduct: input.knowledgeProduct,
    agentIds: AUTOPILOT_AGENT_IDS,
  };
  return {
    id: newRunId(),
    ownerId: userId,
    createdAt: now,
    updatedAt: now,
    status: "draft",
    brief,
    brand,
    steps: [],
    approvedByHuman: false,
  };
}

/** Builds, saves, and fully executes one autopilot run. */
export async function runAutopilotOnce(
  config: AppConfig,
  userId: string,
  input: AutopilotRunInput,
): Promise<Run> {
  const run = buildAutopilotRun(config, userId, input);
  await saveRun(run);
  return executeAutopilot(run, config);
}

/**
 * Fires one schedule: runs the next keyword in the rotation, then advances the
 * rotation and reschedules. The caller must have already claimed the schedule
 * (see claimSchedule) so two ticks cannot run it at once.
 */
export async function runSchedule(
  schedule: Schedule,
  config: AppConfig,
): Promise<Run | null> {
  const keywords = schedule.keywords.filter((k) => k.trim());
  if (!keywords.length) {
    schedule.lastError = "No keywords configured.";
    schedule.nextRunAt = computeNextRun(schedule);
    await saveSchedule(schedule);
    await logActivity({
      ownerId: schedule.ownerId,
      level: "warn",
      category: "schedule",
      message: `Schedule "${schedule.name}" fired but has no keywords — skipped.`,
      meta: { scheduleId: schedule.id },
    });
    return null;
  }

  const index = schedule.nextKeywordIndex % keywords.length;
  const keyword = keywords[index];
  await logActivity({
    ownerId: schedule.ownerId,
    level: "info",
    category: "schedule",
    message: `Schedule "${schedule.name}" fired — keyword "${keyword}" (${index + 1}/${keywords.length}).`,
    meta: { scheduleId: schedule.id, keyword },
  });

  let run: Run | null = null;
  try {
    run = await runAutopilotOnce(config, schedule.ownerId, {
      seedKeyword: keyword,
      brandProfileId: schedule.brandProfileId,
      wordpressSiteId: schedule.headlessSiteId ? "" : schedule.wordpressSiteId,
      headlessSiteId: schedule.headlessSiteId,
      knowledgeProduct: schedule.knowledgeProduct,
      contentLanguage: schedule.contentLanguage,
      geoLocation: schedule.geoLocation,
      ahrefsCountry: schedule.ahrefsCountry,
      wordCount: schedule.wordCount,
      generateImages: schedule.generateImages,
      autoReverseLink: schedule.autoReverseLink,
      categoryId: schedule.categoryId,
      categoryAuto: schedule.categoryAuto,
      scheduleId: schedule.id,
    });
    schedule.lastError =
      run.status === "failed"
        ? run.autopilotLog?.filter((l) => l.status === "error").at(-1)?.message ??
          "Run failed."
        : undefined;
    schedule.lastRunId = run.id;
  } catch (error) {
    schedule.lastError = error instanceof Error ? error.message : "Run crashed.";
  }

  schedule.lastRunAt = new Date().toISOString();
  schedule.nextKeywordIndex = (index + 1) % keywords.length;
  schedule.nextRunAt = schedule.enabled ? computeNextRun(schedule) : undefined;
  await saveSchedule(schedule);
  return run;
}
