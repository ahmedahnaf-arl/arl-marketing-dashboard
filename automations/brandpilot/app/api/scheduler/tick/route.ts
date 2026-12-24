import { NextResponse } from "next/server";
import {
  claimPlanSchedule,
  claimRunForPublish,
  claimRunForRetry,
  claimSchedule,
  dueForPerfCheckRuns,
  dueForPublishRuns,
  dueForRetryRuns,
  duePlanSchedules,
  dueSchedules,
  getConfig,
  reclaimStalePublishingRuns,
} from "@/lib/store";
import { runSchedule } from "@/lib/scheduler";
import { runDueApprovals, runDueBatchWrites, runPlanGeneration } from "@/lib/plan-scheduler";
import { runDueApprovalReminders } from "@/lib/plan-notify";
import { publishPrepared, retryAutopilot } from "@/lib/autopilot";
import { publishDisabled } from "@/lib/wordpress";
import { runMonitoringCheck } from "@/lib/performance";
import { logRunActivity, pruneActivity } from "@/lib/activity";
import { runDueDigests } from "@/lib/email-digest";
import { runDueGitSyncs } from "@/lib/knowledge-gitlab";
import { runDueGitHubSyncs } from "@/lib/knowledge-github";

export const runtime = "nodejs";

/**
 * The heartbeat that makes schedules fire with no browser open. A k8s CronJob
 * (or any external cron) POSTs here every minute with the shared secret; we find
 * every due schedule, atomically claim each so a second tick or replica cannot
 * double-run it, load its owner's config, and run it. Bounded per tick so one
 * invocation cannot run forever — anything still due is picked up next minute.
 *
 * Secured by the SCHEDULER_SECRET env var (header `x-scheduler-secret` or
 * `?secret=`). Without it configured the endpoint refuses to run.
 */
export async function POST(request: Request) {
  const secret = process.env.SCHEDULER_SECRET;
  if (!secret) {
    return NextResponse.json(
      { error: "SCHEDULER_SECRET is not configured on the server." },
      { status: 503 },
    );
  }
  const provided =
    request.headers.get("x-scheduler-secret") ??
    new URL(request.url).searchParams.get("secret");
  if (provided !== secret) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const MAX_PER_TICK = 3;
  const BUDGET_MS = 8 * 60 * 1000;
  const startedAt = Date.now();

  // Daily email reports go first: they are quick, and a long autopilot run
  // later in this tick must not push the 09:00 email back.
  let emails: { ownerId: string; status: string; error?: string }[] = [];
  try {
    emails = await runDueDigests();
  } catch (error) {
    emails = [{ ownerId: "*", status: "error", error: error instanceof Error ? error.message : "failed" }];
  }

  const due = await dueSchedules();
  const ran: { id: string; runId?: string; status: string; error?: string }[] = [];

  for (const schedule of due) {
    if (ran.length >= MAX_PER_TICK || Date.now() - startedAt > BUDGET_MS) break;
    const claimed = await claimSchedule(schedule);
    if (!claimed) continue; // another tick/replica got it first

    try {
      const config = await getConfig(schedule.ownerId);
      const run = await runSchedule(schedule, config);
      ran.push({
        id: schedule.id,
        runId: run?.id,
        status: run?.status ?? "skipped",
        error: schedule.lastError,
      });
    } catch (error) {
      ran.push({
        id: schedule.id,
        status: "error",
        error: error instanceof Error ? error.message : "tick failed",
      });
    }
  }

  // Monthly content-plan generations (Knowledge tab): plan a fresh calendar of
  // topics per enabled product. Writing + publishing stay per-item.
  const duePlans = await duePlanSchedules();
  const plansGenerated: { id: string; product: string; status: string; error?: string }[] = [];
  for (const ps of duePlans) {
    if (plansGenerated.length >= MAX_PER_TICK || Date.now() - startedAt > BUDGET_MS) break;
    const claimed = await claimPlanSchedule(ps);
    if (!claimed) continue;
    try {
      const config = await getConfig(ps.ownerId ?? "");
      await runPlanGeneration(ps.ownerId ?? "", config, ps);
      plansGenerated.push({
        id: ps.id,
        product: ps.product,
        status: ps.lastError ? "error" : "planned",
        error: ps.lastError,
      });
    } catch (error) {
      plansGenerated.push({
        id: ps.id,
        product: ps.product,
        status: "error",
        error: error instanceof Error ? error.message : "plan failed",
      });
    }
  }

  // Auto-approve plan topics whose approval window (day 1–approvalDeadlineDay of
  // the publish month) has closed, so the batch writer may write them.
  let approvals: { planId: string; approved: number }[] = [];
  try {
    approvals = await runDueApprovals();
  } catch {
    approvals = [];
  }

  // Approval reminders: nudge the team the day before the deadline if topics
  // still await approval.
  let approvalReminders: { product: string; pending: number }[] = [];
  try {
    approvalReminders = await runDueApprovalReminders();
  } catch {
    approvalReminders = [];
  }

  // Recover any run stranded in reviewStatus='publishing' (process died mid-publish,
  // or the kill switch flipped between the claim and publishPrepared) back to
  // 'pending' so it can publish — re-publish is idempotent via findPostBySlug.
  let reclaimed = 0;
  try {
    reclaimed = await reclaimStalePublishingRuns();
  } catch {
    reclaimed = 0;
  }

  // Auto-publish autopilot runs whose review window has elapsed.
  // Global kill switch: when publishing is disabled, skip this loop entirely so
  // pending runs stay queued (nothing is posted to WordPress).
  const duePosts = publishDisabled() ? [] : await dueForPublishRuns();
  const published: { runId: string; status: string; error?: string }[] = [];
  for (const run of duePosts) {
    if (published.length >= MAX_PER_TICK || Date.now() - startedAt > BUDGET_MS) break;
    // Per-user pause: hold publishing WITHOUT claiming the run, so it stays
    // queued (reviewStatus 'pending') and posts once publishing is resumed.
    const config = await getConfig(run.ownerId ?? "");
    if (config.publishingPaused) continue;
    const claimed = await claimRunForPublish(run.id);
    if (!claimed) continue;
    try {
      const result = await publishPrepared(run, config);
      published.push({
        runId: run.id,
        status: result.published ? "published" : "failed",
      });
    } catch (error) {
      published.push({
        runId: run.id,
        status: "error",
        error: error instanceof Error ? error.message : "publish failed",
      });
    }
  }

  // Keep the rolling written-ahead buffer topped up (one blog/day, no burst).
  // Runs after publishing so the daily publish always gets budget first; skipped
  // when publishing is globally disabled.
  let batchWrites: { itemId: string; status: string; error?: string }[] = [];
  if (!publishDisabled()) {
    try {
      batchWrites = await runDueBatchWrites({ startedAt });
    } catch (error) {
      batchWrites = [{ itemId: "*", status: "error", error: error instanceof Error ? error.message : "failed" }];
    }
  }

  // Auto-retry failed runs (e.g. API balance ran out) after their retry delay.
  const dueRetries = await dueForRetryRuns();
  const retried: { runId: string; status: string }[] = [];
  for (const run of dueRetries) {
    if (retried.length >= MAX_PER_TICK || Date.now() - startedAt > BUDGET_MS) break;
    const claimed = await claimRunForRetry(run.id);
    if (!claimed) continue;
    try {
      const config = await getConfig(run.ownerId ?? "");
      const result = await retryAutopilot(run, config);
      retried.push({ runId: run.id, status: result.status });
    } catch (error) {
      retried.push({
        runId: run.id,
        status: `error: ${error instanceof Error ? error.message : "failed"}`,
      });
    }
  }

  // Post-publish performance checks (GA4 + GSC → learnings).
  const dueChecks = await dueForPerfCheckRuns();
  const monitored: { runId: string; status: string }[] = [];
  for (const run of dueChecks) {
    if (monitored.length >= MAX_PER_TICK || Date.now() - startedAt > BUDGET_MS) break;
    try {
      const config = await getConfig(run.ownerId ?? "");
      await runMonitoringCheck(run, config);
      monitored.push({ runId: run.id, status: "checked" });
      await logRunActivity(run, "info", "monitor", "Performance check completed (GA4 + Search Console).", {
        link: run.published?.link,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "failed";
      monitored.push({ runId: run.id, status: `error: ${message}` });
      await logRunActivity(run, "error", "monitor", `Performance check failed: ${message}`);
    }
  }

  // Auto-pull GitLab- and GitHub-backed knowledge bases (SHA-gated, ~daily each).
  let knowledgeSyncs: { ownerId: string; status: string }[] = [];
  try {
    const [gl, gh] = await Promise.all([
      runDueGitSyncs().catch(() => []),
      runDueGitHubSyncs().catch(() => []),
    ]);
    knowledgeSyncs = [...gl, ...gh];
  } catch {
    knowledgeSyncs = [];
  }

  // Keep the activity log bounded (once an hour is plenty).
  if (new Date().getUTCMinutes() === 0) await pruneActivity(90);

  return NextResponse.json({
    checkedAt: new Date().toISOString(),
    emails,
    knowledgeSyncs,
    due: due.length,
    ran,
    duePlans: duePlans.length,
    plansGenerated,
    approvals,
    approvalReminders,
    reclaimed,
    duePosts: duePosts.length,
    published,
    batchWrites,
    dueRetries: dueRetries.length,
    retried,
    dueChecks: dueChecks.length,
    monitored,
  });
}

/** A GET is handy for a health check / manual browser hit (still secret-gated). */
export async function GET(request: Request) {
  return POST(request);
}
