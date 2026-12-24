import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConfig, getRun, saveRun } from "@/lib/store";
import { buildAutopilotRun } from "@/lib/scheduler";
import { executeAutopilot } from "@/lib/autopilot";

export const runtime = "nodejs";

/**
 * Refresh a decaying post: regenerate a fresh article from the original run's
 * settings and UPDATE the existing WordPress post in place (same URL), instead
 * of publishing a new one. Returns the new run's id right away; the pipeline and
 * the update continue on the server (watch it on the History page).
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await request.json().catch(() => ({}))) as { runId?: string };
  if (!body.runId) return NextResponse.json({ error: "runId is required." }, { status: 400 });

  const original = await getRun(body.runId, user.id);
  if (!original) return NextResponse.json({ error: "Original run not found." }, { status: 404 });
  const post = original.published;
  if (!post?.id || !post.siteId) {
    return NextResponse.json(
      { error: "This run has no live WordPress post to refresh." },
      { status: 400 },
    );
  }

  const seed = original.brief.seedKeyword?.trim() || original.brief.title?.trim();
  if (!seed) {
    return NextResponse.json(
      { error: "The original run has no keyword to regenerate from." },
      { status: 400 },
    );
  }

  const config = await getConfig(user.id);
  const fresh = buildAutopilotRun(config, user.id, {
    seedKeyword: seed,
    brandProfileId: original.brief.brandProfileId,
    // Update the post on the exact site it lives on.
    wordpressSiteId: post.siteId,
    knowledgeProduct: original.brief.knowledgeProduct,
    contentLanguage: original.brief.contentLanguage,
    geoLocation: original.brief.geoLocation,
    ahrefsCountry: original.brief.ahrefsCountry,
    wordCount: original.brief.wordCount,
    generateImages: original.brief.generateImages,
    autoReverseLink: original.brief.autoReverseLink,
    categoryId: original.brief.categoryId,
    categoryAuto: original.brief.categoryAuto,
  });
  // Mark it a refresh of the existing post: skips dedup, updates in place.
  fresh.brief.refreshPostId = post.id;
  await saveRun(fresh);

  // Fire and forget: regeneration + update continue on the server.
  void executeAutopilot(fresh, config).catch(() => {
    /* errors are captured onto the run itself */
  });

  return NextResponse.json({ runId: fresh.id, status: "refreshing" });
}
