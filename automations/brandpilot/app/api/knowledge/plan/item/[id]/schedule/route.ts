import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConfig } from "@/lib/store";
import { schedulePlanItemPublish } from "@/lib/content-planner";

export const runtime = "nodejs";
export const maxDuration = 300;

type Params = { params: Promise<{ id: string }> };

/** Schedule a written blog to auto-publish on its planned calendar date. */
export async function POST(request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as {
    publishTime?: string;
    timezone?: string;
  };

  const config = await getConfig(user.id);
  try {
    const result = await schedulePlanItemPublish(user.id, config, id, {
      publishTime: body.publishTime,
      timezone: body.timezone,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not schedule publishing." },
      { status: 500 },
    );
  }
}
