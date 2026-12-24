import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getPlanSchedule, savePlanSchedule } from "@/lib/store";
import { computeNextPlanRun } from "@/lib/plan-scheduler";
import type { ContentLanguage, PlanSchedule } from "@/lib/types";

export const runtime = "nodejs";

/** The monthly plan schedule for one product (or null if none set). */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const product = new URL(request.url).searchParams.get("product");
  if (!product) return NextResponse.json({ schedule: null });
  return NextResponse.json({ schedule: await getPlanSchedule(user.id, product) });
}

/** Create or update a product's monthly plan schedule. */
export async function PUT(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as Partial<PlanSchedule> & {
    product?: string;
    contentLanguage?: ContentLanguage;
  };
  if (!body.product) return NextResponse.json({ error: "product is required." }, { status: 400 });

  const existing = await getPlanSchedule(user.id, body.product);
  const now = new Date().toISOString();
  const ps: PlanSchedule = {
    id: existing?.id ?? `plsc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    ownerId: user.id,
    product: body.product,
    enabled: body.enabled ?? false,
    dayOfMonth: Math.max(1, Math.min(28, Math.round(body.dayOfMonth ?? 1))),
    timeOfDay: body.timeOfDay || "09:00",
    timezone: body.timezone || "Asia/Dhaka",
    countMode: body.countMode === "manual" ? "manual" : "auto",
    manualCount: body.manualCount,
    cadencePerWeek: body.cadencePerWeek ?? 3,
    wordpressSiteId: body.headlessSiteId ? "" : body.wordpressSiteId,
    headlessSiteId: body.headlessSiteId || undefined,
    contentLanguage: body.contentLanguage,
    webResearch: body.webResearch ?? true,
    publishTime: body.publishTime || "09:00",
    // Daily publishing engine.
    dailyCadence: body.dailyCadence ?? false,
    planForNextMonth: body.planForNextMonth ?? false,
    approvalDeadlineDay:
      body.approvalDeadlineDay == null
        ? undefined
        : Math.max(1, Math.min(28, Math.round(body.approvalDeadlineDay))),
    bufferDays: body.bufferDays == null ? undefined : Math.max(1, Math.round(body.bufferDays)),
    minBufferDays: body.minBufferDays == null ? undefined : Math.max(1, Math.round(body.minBufferDays)),
    brandProfileId: body.brandProfileId,
    wordCount: body.wordCount,
    lastReminderMonth: existing?.lastReminderMonth,
    lastRunAt: existing?.lastRunAt,
    lastPlanId: existing?.lastPlanId,
    lastError: existing?.lastError,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  ps.nextRunAt = ps.enabled ? computeNextPlanRun(ps) : undefined;
  await savePlanSchedule(ps);
  return NextResponse.json({ schedule: ps });
}
