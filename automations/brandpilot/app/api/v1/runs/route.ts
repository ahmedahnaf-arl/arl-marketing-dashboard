import { NextResponse } from "next/server";
import { resolveApiKeyUser } from "@/lib/apikeys";
import { listRunSummaries } from "@/lib/store";

export const runtime = "nodejs";

/** GET /api/v1/runs — the caller's runs, most recent first (summary only). */
export async function GET(request: Request) {
  const user = await resolveApiKeyUser(request);
  if (!user) {
    return NextResponse.json(
      { error: "Invalid or missing API key." },
      { status: 401 },
    );
  }
  const runs = await listRunSummaries(user.id);
  return NextResponse.json({
    runs: runs.map((r) => ({
      runId: r.id,
      title: r.title || "Untitled",
      track: r.track,
      status: r.status,
      createdAt: r.createdAt,
      completedSteps: r.doneSteps,
      totalSteps: r.totalSteps,
    })),
  });
}
