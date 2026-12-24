import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { deleteContentPlan } from "@/lib/content-planner";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/** Delete a content plan and its items. */
export async function DELETE(_request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  await deleteContentPlan(user.id, id);
  return NextResponse.json({ ok: true });
}
