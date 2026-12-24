import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConfig, hasAnyModelKey } from "@/lib/store";
import { refinePlanItem } from "@/lib/content-planner";

export const runtime = "nodejs";
export const maxDuration = 300;

type Params = { params: Promise<{ id: string }> };

/** Refine a planned topic from feedback (regenerates the topic, not the blog). */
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
    const result = await refinePlanItem(user.id, config, id, body.feedback);
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not refine this topic." },
      { status: 500 },
    );
  }
}
