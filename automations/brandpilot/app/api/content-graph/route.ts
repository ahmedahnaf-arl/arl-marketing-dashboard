import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getGraphMeta } from "@/lib/store";

export const runtime = "nodejs";

/** Returns the cached graph meta + health snapshot for one site. */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const siteId = new URL(request.url).searchParams.get("siteId");
  if (!siteId) return NextResponse.json({ error: "siteId required" }, { status: 400 });
  const meta = await getGraphMeta(user.id, siteId);
  return NextResponse.json(meta ?? { ownerId: user.id, siteId, pageCount: 0 });
}
