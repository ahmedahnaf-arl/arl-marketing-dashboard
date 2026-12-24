import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConfig, getSchedule, saveRun, saveSchedule } from "@/lib/store";
import { buildAutopilotRun, type AutopilotRunInput } from "@/lib/scheduler";
import { executeAutopilot } from "@/lib/autopilot";
import type { Run } from "@/lib/types";

export const runtime = "nodejs";

/**
 * Starts one autopilot run immediately and returns its id right away — the
 * pipeline, image generation and publish then continue on the server without the
 * page needing to stay open. Progress is followed on the History page. Accepts
 * either a scheduleId (runs that schedule's next keyword) or explicit fields.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await request.json().catch(() => ({}))) as {
    scheduleId?: string;
  } & Partial<AutopilotRunInput>;

  const config = await getConfig(user.id);

  let input: AutopilotRunInput | null = null;
  let scheduleToAdvance: Awaited<ReturnType<typeof getSchedule>> = null;

  if (body.scheduleId) {
    const schedule = await getSchedule(body.scheduleId, user.id);
    if (!schedule) return NextResponse.json({ error: "Schedule not found" }, { status: 404 });
    const keywords = schedule.keywords.filter((k) => k.trim());
    if (!keywords.length)
      return NextResponse.json({ error: "Schedule has no keywords." }, { status: 400 });
    const idx = schedule.nextKeywordIndex % keywords.length;
    input = {
      seedKeyword: keywords[idx],
      brandProfileId: schedule.brandProfileId,
      wordpressSiteId: schedule.wordpressSiteId,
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
    };
    scheduleToAdvance = schedule;
  } else {
    if (!body.seedKeyword?.trim())
      return NextResponse.json({ error: "A keyword is required." }, { status: 400 });
    if (!body.brandProfileId)
      return NextResponse.json({ error: "A brand profile is required." }, { status: 400 });
    if (!body.wordpressSiteId && !body.headlessSiteId)
      return NextResponse.json({ error: "A publish site is required." }, { status: 400 });
    input = {
      seedKeyword: body.seedKeyword.trim(),
      brandProfileId: body.brandProfileId,
      wordpressSiteId: body.headlessSiteId ? "" : (body.wordpressSiteId ?? ""),
      headlessSiteId: body.headlessSiteId,
      knowledgeProduct: body.knowledgeProduct,
      contentLanguage: body.contentLanguage,
      geoLocation: body.geoLocation,
      ahrefsCountry: body.ahrefsCountry,
      wordCount: body.wordCount,
      generateImages: body.generateImages,
      autoReverseLink: body.autoReverseLink,
      categoryId: body.categoryId,
      // Ad-hoc runs let the AI pick a category by default unless a fixed one is given.
      categoryAuto: body.categoryAuto ?? body.categoryId === undefined,
    };
  }

  if (!config.magnificApiKey && input.generateImages !== false) {
    // Not fatal — just publish without images — but tell the caller.
  }

  const run: Run = buildAutopilotRun(config, user.id, input);
  await saveRun(run);

  // Advance the schedule's keyword rotation for a manual "run now" without
  // shifting its scheduled cadence (nextRunAt is left untouched).
  if (scheduleToAdvance) {
    const keywords = scheduleToAdvance.keywords.filter((k) => k.trim());
    scheduleToAdvance.nextKeywordIndex =
      (scheduleToAdvance.nextKeywordIndex + 1) % keywords.length;
    scheduleToAdvance.lastRunId = run.id;
    scheduleToAdvance.lastRunAt = new Date().toISOString();
    await saveSchedule(scheduleToAdvance);
  }

  // Fire and forget: the run continues on the server after we respond.
  void executeAutopilot(run, config).catch(() => {
    /* errors are captured onto the run itself */
  });

  return NextResponse.json({ runId: run.id, status: "started" });
}
