import { logActivity } from "./activity";
import { autoApprovePlanned, generateContentPlan, writePlanItem } from "./content-planner";
import { query } from "./db";
import { notifyTopicsReady } from "./plan-notify";
import { getConfig, getPlanSchedule, savePlanSchedule } from "./store";
import { localYmd, zonedTimeToUtc } from "./timezone";
import type { AppConfig, PlanSchedule } from "./types";

/**
 * Monthly content-plan scheduling. Mirrors lib/scheduler.ts: a next_run_at is
 * precomputed so the tick's due lookup stays a cheap indexed scan. When a
 * schedule fires it (re)generates the product's plan via the research planner;
 * writing + publishing of items stays a separate, per-item step.
 */

/** The next fire time (ISO) for a monthly plan schedule: the next occurrence of
 * `dayOfMonth` (clamped 1–28) at `timeOfDay` in the schedule's timezone. */
export function computeNextPlanRun(ps: PlanSchedule, from: Date = new Date()): string | undefined {
  const tz = ps.timezone || "Asia/Dhaka";
  const day = Math.max(1, Math.min(28, Math.round(ps.dayOfMonth || 1)));
  const [hh, mm] = (ps.timeOfDay || "09:00").split(":").map(Number);
  const hour = Number.isFinite(hh) ? hh : 9;
  const minute = Number.isFinite(mm) ? mm : 0;

  // Walk forward day by day until we hit the target day-of-month in the future.
  for (let i = 0; i < 40; i++) {
    const probe = new Date(from.getTime() + i * 24 * 60 * 60000);
    const { y, m, d } = localYmd(probe, tz);
    if (d !== day) continue;
    const candidate = zonedTimeToUtc(y, m, day, hour, minute, tz);
    if (candidate.getTime() <= from.getTime()) continue;
    return candidate.toISOString();
  }
  return undefined;
}

/** Fire one monthly plan schedule: generate a fresh plan and advance nextRunAt. */
export async function runPlanGeneration(
  ownerId: string,
  config: AppConfig,
  ps: PlanSchedule,
): Promise<void> {
  const tz = ps.timezone || "Asia/Dhaka";
  const now = localYmd(new Date(), tz);

  // Pre-planning: a run (e.g. on the 28th) prepares the NEXT month so that
  // day-1 publishing is ready. Opt-in — existing schedules keep planning from
  // today unless the daily engine is turned on.
  const forNextMonth = ps.planForNextMonth === true;
  let startY = now.y;
  let startM = now.m;
  let startD = now.d;
  if (forNextMonth) {
    startM = now.m + 1;
    if (startM > 12) {
      startM = 1;
      startY += 1;
    }
    startD = 1;
  }
  const startDate = `${startY}-${String(startM).padStart(2, "0")}-${String(startD).padStart(2, "0")}`;

  // Daily cadence: one topic per remaining calendar day of the target month.
  // (JS Date month is 0-based, so Date.UTC(y, m, 0) is the last day of month m.)
  const daysInTargetMonth = new Date(Date.UTC(startY, startM, 0)).getUTCDate();
  const daily = ps.dailyCadence === true;
  const count = daily ? daysInTargetMonth - (startD - 1) : ps.manualCount ?? 8;
  const cadencePerWeek = daily ? 7 : ps.cadencePerWeek ?? 3;
  const countMode = daily ? "manual" : ps.countMode ?? "auto";

  try {
    const { plan } = await generateContentPlan(ownerId, config, {
      product: ps.product,
      count,
      cadencePerWeek,
      startDate,
      contentLanguage: ps.contentLanguage,
      countMode,
      useResearch: true,
      webResearch: ps.webResearch ?? true,
    });
    ps.lastPlanId = plan.id;
    ps.lastError = undefined;
    await logActivity({
      ownerId,
      level: "success",
      category: "run",
      message: `Monthly content plan for ${ps.product}: ${plan.items.length} blogs planned.`,
    });
    // Let the team know topics are ready to approve before the deadline.
    await notifyTopicsReady(
      ownerId,
      config,
      ps.product,
      plan.items.length,
      Math.max(1, Math.min(28, ps.approvalDeadlineDay ?? 3)),
    );
  } catch (error) {
    ps.lastError = error instanceof Error ? error.message : "plan generation failed";
    await logActivity({
      ownerId,
      level: "error",
      category: "run",
      message: `Monthly plan for ${ps.product} failed: ${ps.lastError}`,
    });
  }

  ps.lastRunAt = new Date().toISOString();
  ps.nextRunAt = ps.enabled ? computeNextPlanRun(ps) : undefined;
  await savePlanSchedule(ps);
}

/**
 * Auto-approve topics once the approval window closes. For each plan that still
 * has 'planned' items, the deadline is day `approvalDeadlineDay` (default 3) of
 * the plan's publish month (the month of its earliest item) in the schedule's
 * timezone; once that day has fully passed, the remaining planned items flip to
 * 'approved' so the batch writer may write them. Idempotent — safe every tick.
 */
export async function runDueApprovals(
  now: Date = new Date(),
): Promise<{ planId: string; approved: number }[]> {
  const groups = await query<{
    plan_id: string;
    owner_id: string;
    product: string;
    first_date: string | null;
  }>(
    `SELECT plan_id, owner_id, product, min(scheduled_date) AS first_date
       FROM content_plan_items WHERE status = 'planned'
       GROUP BY plan_id, owner_id, product`,
  );
  const results: { planId: string; approved: number }[] = [];
  for (const g of groups.rows) {
    if (!g.first_date) continue;
    const [y, m] = g.first_date.split("-").map(Number);
    if (!y || !m) continue;
    const ps = await getPlanSchedule(g.owner_id, g.product);
    // ONLY the opted-in daily engine auto-approves, and ONLY while the schedule
    // is enabled. Manual/legacy plans keep the approve-each-topic workflow — never
    // bulk-approve (which would feed the batch writer and auto-publish a whole
    // plan). Disabling a schedule must stop the approve→write→publish pipeline, not
    // just new plan generation.
    if (!ps?.dailyCadence || !ps.enabled) continue;
    // Auto-approve ONLY the plan this daily schedule currently owns. Schedules are
    // keyed by owner+product, so without this a legacy/manual plan that merely
    // shares the product name would get swept up and auto-published. Skip entirely
    // until the daily schedule has generated its own plan.
    if (!ps.lastPlanId || g.plan_id !== ps.lastPlanId) continue;
    const tz = ps.timezone || "Asia/Dhaka";
    const deadlineDay = Math.max(1, Math.min(28, ps.approvalDeadlineDay ?? 3));
    // End of the deadline day (23:59 local) in tz, as a UTC instant.
    const deadline = zonedTimeToUtc(y, m, deadlineDay, 23, 59, tz);
    if (now.getTime() < deadline.getTime()) continue;
    const approved = await autoApprovePlanned(g.owner_id, g.plan_id);
    if (approved > 0) {
      results.push({ planId: g.plan_id, approved });
      await logActivity({
        ownerId: g.owner_id,
        level: "info",
        category: "run",
        message: `Auto-approved ${approved} topic(s) for ${g.product} (approval window closed).`,
      });
    }
  }
  return results;
}

const ymd = (d: { y: number; m: number; d: number }) =>
  `${d.y}-${String(d.m).padStart(2, "0")}-${String(d.d).padStart(2, "0")}`;

/**
 * Keep a rolling written-ahead buffer so one blog publishes per day without a
 * burst. For each plan with 'approved' (unwritten) items whose schedule has a
 * WordPress site, we count the "runway" — written-but-unpublished, future-dated
 * items — and, while it is below `bufferDays` (default 10), write the next
 * approved item (earliest date first) and auto-schedule its publish on its date.
 * Only a few are written per tick (writing a blog is slow); the buffer tops up
 * over successive ticks, and a failed write simply stays 'approved' to retry
 * next tick — so a single failure never gaps the daily publish.
 */
export async function runDueBatchWrites(
  opts: { maxWrites?: number; budgetMs?: number; startedAt?: number } = {},
): Promise<{ itemId: string; status: string; error?: string }[]> {
  const maxWrites = opts.maxWrites ?? 2;
  const budgetMs = opts.budgetMs ?? 7 * 60 * 1000;
  const startedAt = opts.startedAt ?? Date.now();

  const approved = await query<{
    id: string;
    owner_id: string;
    product: string;
    plan_id: string;
    scheduled_date: string | null;
  }>(
    `SELECT id, owner_id, product, plan_id, scheduled_date
       FROM content_plan_items
      WHERE status = 'approved'
      ORDER BY scheduled_date ASC NULLS LAST, position ASC`,
  );
  if (!approved.rows.length) return [];

  const results: { itemId: string; status: string; error?: string }[] = [];
  const scheduleCache = new Map<string, PlanSchedule | null>();
  const todayByTz = new Map<string, string>();
  const runwayByPlan = new Map<string, number>();

  for (const item of approved.rows) {
    if (results.length >= maxWrites || Date.now() - startedAt > budgetMs) break;

    const key = `${item.owner_id}::${item.product}`;
    let schedule = scheduleCache.get(key);
    if (schedule === undefined) {
      schedule = await getPlanSchedule(item.owner_id, item.product);
      scheduleCache.set(key, schedule);
    }
    // ONLY the opted-in daily engine auto-writes + auto-publishes, only when a
    // WordPress site is set, and only while enabled. Without the daily engine,
    // approved items stay as-is and are written/published manually from the plan
    // table — never swept here.
    if (
      (!schedule?.wordpressSiteId && !schedule?.headlessSiteId) ||
      !schedule.dailyCadence ||
      !schedule.enabled
    )
      continue;
    // Write + auto-publish ONLY items from the plan this daily schedule owns —
    // never a legacy/manual plan's (possibly hand-approved) items under the same
    // product name.
    if (!schedule.lastPlanId || item.plan_id !== schedule.lastPlanId) continue;

    const bufferDays = Math.max(1, schedule.bufferDays ?? 10);
    const tz = schedule.timezone || "Asia/Dhaka";
    let today = todayByTz.get(tz);
    if (!today) {
      today = ymd(localYmd(new Date(), tz));
      todayByTz.set(tz, today);
    }

    // Never backfill past-dated items in a burst — the daily engine writes only
    // today/future days (one per day). A past-dated approved item is skipped, not
    // published immediately (which is what caused the morning publish flood).
    if (item.scheduled_date && item.scheduled_date < today) continue;

    // Runway = written, not-yet-published, future-or-today-dated items on this plan.
    let runway = runwayByPlan.get(item.plan_id);
    if (runway === undefined) {
      const w = await query<{ n: string }>(
        `SELECT count(*) AS n FROM content_plan_items
          WHERE plan_id = $1 AND status = 'written'
            AND (publish_status IS NULL OR publish_status = 'scheduled')
            AND scheduled_date >= $2`,
        [item.plan_id, today],
      );
      runway = Number(w.rows[0]?.n ?? 0);
      runwayByPlan.set(item.plan_id, runway);
    }
    if (runway >= bufferDays) continue; // buffer healthy — nothing to write yet

    try {
      const config = await getConfig(item.owner_id);
      await writePlanItem(item.owner_id, config, item.id, {
        contentLanguage: schedule.contentLanguage,
        wordCount: schedule.wordCount,
        webResearch: schedule.webResearch,
        wordpressSiteId: schedule.headlessSiteId ? "" : schedule.wordpressSiteId,
        headlessSiteId: schedule.headlessSiteId,
        brandProfileId: schedule.brandProfileId,
        autoPublish: true,
        publishTime: schedule.publishTime,
        timezone: schedule.timezone,
      });
      runwayByPlan.set(item.plan_id, runway + 1);
      results.push({ itemId: item.id, status: "written" });
    } catch (error) {
      results.push({
        itemId: item.id,
        status: "error",
        error: error instanceof Error ? error.message : "write failed",
      });
      await logActivity({
        ownerId: item.owner_id,
        level: "error",
        category: "run",
        message: `Batch write failed for a ${item.product} blog — will retry next tick.`,
      });
    }
  }
  return results;
}
