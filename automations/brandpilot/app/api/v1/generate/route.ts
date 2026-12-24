import { NextResponse } from "next/server";
import { agentIdsFor } from "@/lib/agent-meta";
import { resolveApiKeyUser } from "@/lib/apikeys";
import { sortAgents } from "@/lib/outputs";
import { executePipeline } from "@/lib/pipeline";
import { getConfig, newRunId, resolveBrandWithDocs, saveRun } from "@/lib/store";
import type { Brief, Run } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 800;

/**
 * POST /api/v1/generate — create a run from a brief and start the pipeline.
 *
 * Returns immediately with a runId; the pipeline runs in the background (this
 * needs a persistent server, which is how the app is deployed). Poll
 * GET /api/v1/runs/{id} for status and the finished deliverable.
 */
export async function POST(request: Request) {
  const user = await resolveApiKeyUser(request);
  if (!user) {
    return NextResponse.json(
      { error: "Invalid or missing API key." },
      { status: 401 },
    );
  }

  const body = (await request.json().catch(() => ({}))) as Partial<Brief>;
  if (!body.objective?.trim()) {
    return NextResponse.json(
      { error: "objective is required." },
      { status: 400 },
    );
  }

  const config = await getConfig(user.id);
  const brief: Brief = {
    track: body.track ?? "social",
    title: body.title ?? "",
    contentLanguage: body.contentLanguage ?? "English",
    brandProfileId: body.brandProfileId ?? config.brandProfiles[0]?.id ?? "",
    objective: body.objective,
    audience: body.audience ?? "",
    product: body.product ?? "",
    offer: body.offer ?? "",
    platform: body.platform ?? "",
    format: body.format ?? "",
    deadline: body.deadline ?? "",
    extraContext: body.extraContext ?? "",
    geoLocation: body.geoLocation,
    seedKeyword: body.seedKeyword,
    targetUrl: body.targetUrl,
    wordCount: body.wordCount,
    ahrefsCountry: body.ahrefsCountry,
    wordpressSiteId: body.wordpressSiteId,
    headlessSiteId: body.headlessSiteId,
    mediaAssets: body.mediaAssets,
    outputs: body.outputs,
    agentIds: body.agentIds,
    services: body.services,
    channel: body.channel,
    campaignDurationDays: body.campaignDurationDays,
    leadMagnet: body.leadMagnet,
  };

  const now = new Date().toISOString();
  const run: Run = {
    id: newRunId(),
    ownerId: user.id,
    createdAt: now,
    updatedAt: now,
    status: "draft",
    brief,
    brand: await resolveBrandWithDocs(config, user.id, brief.brandProfileId),
    steps: (brief.agentIds?.length
      ? sortAgents(brief.agentIds)
      : agentIdsFor(brief.track)
    ).map((id) => ({ agentId: id, status: "pending" as const, output: "" })),
    approvedByHuman: false,
  };
  await saveRun(run);

  // Fire-and-forget: executePipeline persists the run after every step and sets
  // its final status, so we just drain it. Errors mark the run failed.
  void (async () => {
    try {
      for await (const _event of executePipeline(run, config)) {
        // drained — progress is persisted on the run itself
      }
    } catch {
      run.status = "failed";
      await saveRun(run).catch(() => {});
    }
  })();

  return NextResponse.json({
    runId: run.id,
    status: "running",
    track: brief.track,
    message:
      "Run started. Poll GET /api/v1/runs/{runId} for status and the deliverable.",
  });
}
