import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { rejectPlanItem } from "@/lib/content-planner";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/**
 * Reject a future (not-yet-published) item at any stage. A written blog awaiting
 * publish has its run cancelled so the tick will not post it; a published blog
 * cannot be rejected.
 */
export async function POST(_request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  try {
    await rejectPlanItem(user.id, id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not reject this item." },
      { status: 400 },
    );
  }
}
