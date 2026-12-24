import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { approvePlanItem } from "@/lib/content-planner";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/** Approve a proposed topic so the batch writer may write its blog. */
export async function POST(_request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  await approvePlanItem(user.id, id);
  return NextResponse.json({ ok: true });
}
