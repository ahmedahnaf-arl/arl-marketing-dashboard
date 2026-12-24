import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConfig, hasAnyModelKey } from "@/lib/store";
import { rewritePlanItem } from "@/lib/content-planner";

export const runtime = "nodejs";
export const maxDuration = 800;

type Params = { params: Promise<{ id: string }> };

/** Rewrite a written blog with human feedback (re-runs its own agent chain). */
export async function POST(request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as { feedback?: string };
  if (!body.feedback?.trim()) {
    return NextResponse.json({ error: "Feedback is required." }, { status: 400 });
  }

  const config = await getConfig(user.id);
  if (!hasAnyModelKey(config)) {
    return NextResponse.json({ error: "No model API key set. Add one in Settings." }, { status: 400 });
  }

  try {
    const result = await rewritePlanItem(user.id, config, id, body.feedback);
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not rewrite this blog." },
      { status: 500 },
    );
  }
}
