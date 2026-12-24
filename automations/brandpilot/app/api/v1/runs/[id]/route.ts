import { NextResponse } from "next/server";
import { resolveApiKeyUser } from "@/lib/apikeys";
import { approvalLine, resolveDeliverable } from "@/lib/deliverable";
import { getRun } from "@/lib/store";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/**
 * GET /api/v1/runs/{id} — a run's status, per-step progress, and (once it has
 * run) the assembled deliverable. Owner-scoped via the API key.
 */
export async function GET(request: Request, { params }: Params) {
  const user = await resolveApiKeyUser(request);
  if (!user) {
    return NextResponse.json(
      { error: "Invalid or missing API key." },
      { status: 401 },
    );
  }
  const { id } = await params;
  const run = await getRun(id, user.id);
  if (!run) {
    return NextResponse.json({ error: "Run not found." }, { status: 404 });
  }

  const done = run.status === "completed" || run.status === "failed";
  const deliverable = done ? resolveDeliverable(run) : null;
  const verdict = done ? approvalLine(run) : null;

  return NextResponse.json({
    runId: run.id,
    title: run.brief.title || "Untitled",
    track: run.brief.track ?? "social",
    status: run.status,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    steps: run.steps.map((s) => ({
      agent: s.agentId,
      status: s.status,
      error: s.error ?? null,
    })),
    readyToPublish: verdict ? !verdict.blocked : null,
    verdict: verdict?.text ?? null,
    deliverable: deliverable && deliverable.source !== "none"
      ? { source: deliverable.source, markdown: deliverable.body }
      : null,
  });
}
