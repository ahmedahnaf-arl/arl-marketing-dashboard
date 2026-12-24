import { NextResponse } from "next/server";
import { agentIdsFor } from "@/lib/agent-meta";
import { getCurrentUser } from "@/lib/auth";
import { sortAgents } from "@/lib/outputs";
import {
  getConfig,
  listRunSummaries,
  newRunId,
  resolveBrandWithDocs,
  saveRun,
} from "@/lib/store";
import { logRunActivity } from "@/lib/activity";
import type { Brief, Run } from "@/lib/types";

export const runtime = "nodejs";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  // Summaries are projected in SQL — the detail page fetches the full run.
  const runs = await listRunSummaries(user.id);
  return NextResponse.json(
    runs.map((r) => ({
      id: r.id,
      createdAt: r.createdAt,
      status: r.status,
      approvedByHuman: r.approvedByHuman,
      brief: {
        title: r.title,
        platform: r.platform,
        format: r.format,
        track: r.track,
      },
      completedSteps: r.doneSteps,
      totalSteps: r.totalSteps,
    })),
  );
}

export async function POST(request: Request) {
  const body = (await request.json()) as Brief;
  // Older clients / saved briefs may predate the language and track options.
  const brief: Brief = {
    ...body,
    contentLanguage: body.contentLanguage ?? "English",
    track: body.track ?? "social",
  };
  if (!brief.objective?.trim()) {
    return NextResponse.json(
      { error: "Objective ছাড়া pipeline চালানো যাবে না।" },
      { status: 400 },
    );
  }

  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const config = await getConfig(user.id);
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
    ).map((id) => ({
      agentId: id,
      status: "pending" as const,
      output: "",
    })),
    approvedByHuman: false,
  };

  await saveRun(run);
  await logRunActivity(
    run,
    "info",
    "run",
    `New ${brief.track} run created: "${brief.title || "Untitled"}" (${run.steps.length} agents).`,
  );
  return NextResponse.json(run, { status: 201 });
}
