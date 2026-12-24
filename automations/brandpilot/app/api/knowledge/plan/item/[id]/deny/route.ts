import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { denyPlanItem } from "@/lib/content-planner";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/** Deny a topic: it will never be written and stays in the no-repeat avoid list. */
export async function POST(_request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  await denyPlanItem(user.id, id);
  return NextResponse.json({ ok: true });
}
