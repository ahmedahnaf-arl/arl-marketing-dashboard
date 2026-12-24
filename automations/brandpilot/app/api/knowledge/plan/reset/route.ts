import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { cancelPendingRuns, getConfig, saveConfig } from "@/lib/store";

export const runtime = "nodejs";

/**
 * Hard reset of a user's planning + scheduling, so they can set it up fresh.
 * Deletes, for the signed-in owner only:
 *   - content plans + their items  (content_plans / content_plan_items)
 *   - monthly plan schedules        (plan_schedules)
 *   - autopilot keyword schedules   (schedules)
 * KEEPS generated blog runs (History) and the competitor store, and does NOT
 * touch anything already published to WordPress.
 *
 * Also turns ON the persisted publishing pause so nothing can auto-publish while
 * the new setup is being built — the user resumes publishing from the app when
 * ready. Requires an explicit { confirm: "RESET" } body so it can't fire by
 * accident.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await request.json().catch(() => ({}))) as { confirm?: string };
  if (body.confirm !== "RESET") {
    return NextResponse.json(
      { error: 'Confirmation required: send { "confirm": "RESET" }.' },
      { status: 400 },
    );
  }

  const owner = user.id;

  // content_plan_items first (FK-free but keep the dependent rows gone first).
  const items = await query("DELETE FROM content_plan_items WHERE owner_id = $1", [owner]);
  const plans = await query("DELETE FROM content_plans WHERE owner_id = $1", [owner]);
  const planSchedules = await query("DELETE FROM plan_schedules WHERE owner_id = $1", [owner]);
  const schedules = await query("DELETE FROM schedules WHERE owner_id = $1", [owner]);

  // Neutralize the publish queue too: deleting plans/schedules does NOT stop runs
  // that were already written and are sitting in reviewStatus='pending' with a
  // future publish date — the publish loop selects them by date alone, so they
  // would keep auto-publishing (to whatever site was baked in at write time) even
  // after a reset. Cancel them so a reset is a true clean slate.
  const cancelledRuns = await cancelPendingRuns(owner);

  // Safety rail: hold all auto-publishing until the user resumes it.
  const config = await getConfig(owner);
  config.publishingPaused = true;
  await saveConfig(owner, config);

  return NextResponse.json({
    ok: true,
    publishingPaused: true,
    deleted: {
      contentPlanItems: items.rowCount ?? 0,
      contentPlans: plans.rowCount ?? 0,
      planSchedules: planSchedules.rowCount ?? 0,
      autopilotSchedules: schedules.rowCount ?? 0,
    },
    cancelledRuns,
  });
}
