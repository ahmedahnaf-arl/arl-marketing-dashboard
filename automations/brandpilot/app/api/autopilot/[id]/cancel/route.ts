import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getRun } from "@/lib/store";
import { cancelAutopilot } from "@/lib/autopilot";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/** Cancels a pending-review autopilot run so it will not auto-publish. */
export async function POST(_request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const run = await getRun(id, user.id);
  if (!run) return NextResponse.json({ error: "Run not found" }, { status: 404 });
  if (run.published) return NextResponse.json({ error: "Already published." }, { status: 409 });
  await cancelAutopilot(run);
  return NextResponse.json({ status: "cancelled" });
}
