import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { listActivity } from "@/lib/activity";

export const runtime = "nodejs";

/** The signed-in user's activity log, newest first, filterable + paginated. */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const p = new URL(request.url).searchParams;
  const result = await listActivity(user.id, {
    category: p.get("category") ?? undefined,
    level: p.get("level") ?? undefined,
    q: p.get("q") ?? undefined,
    before: p.get("before") ?? undefined,
    limit: Number(p.get("limit")) || 100,
  });
  return NextResponse.json(result);
}
