import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConfig } from "@/lib/store";
import { publishPlanItemNow } from "@/lib/content-planner";

export const runtime = "nodejs";
export const maxDuration = 300;

type Params = { params: Promise<{ id: string }> };

/** Publish a written blog to WordPress immediately (instead of its scheduled date). */
export async function POST(_request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;

  const config = await getConfig(user.id);
  try {
    const result = await publishPlanItemNow(user.id, config, id);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not publish now." },
      { status: 500 },
    );
  }
}
