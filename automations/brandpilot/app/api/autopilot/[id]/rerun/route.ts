import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConfig, getRun } from "@/lib/store";
import { rerunAutopilotFromStep } from "@/lib/autopilot";
import type { AgentId } from "@/lib/types";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/**
 * Re-runs one autopilot step (and everything after it), optionally with human
 * feedback the agent must address. Fire-and-forget: returns immediately and the
 * work continues on the server; progress shows on this run's page.
 */
export async function POST(request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const run = await getRun(id, user.id);
  if (!run) return NextResponse.json({ error: "Run not found" }, { status: 404 });
  if (run.brief.track !== "autopilot") {
    return NextResponse.json(
      { error: "Re-run is available for Autopilot runs only." },
      { status: 400 },
    );
  }
  if (run.status === "running") {
    return NextResponse.json(
      { error: "This run is already in progress." },
      { status: 409 },
    );
  }

  const body = (await request.json().catch(() => ({}))) as {
    agentId?: AgentId;
    feedback?: string;
    publishNow?: boolean;
  };
  if (!body.agentId || !run.steps.some((s) => s.agentId === body.agentId)) {
    return NextResponse.json({ error: "Valid agentId is required." }, { status: 400 });
  }

  const config = await getConfig(user.id);
  // Default to publishing immediately; the "keep in review" button sends false.
  const publishNow = body.publishNow !== false;
  void rerunAutopilotFromStep(run, config, body.agentId, body.feedback, publishNow).catch(() => {
    /* errors are captured onto the run */
  });

  return NextResponse.json({ status: "started", agentId: body.agentId, publishNow });
}
