import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConfig, saveConfig } from "@/lib/store";

export const runtime = "nodejs";

/** Current publishing state for the signed-in user. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const config = await getConfig(user.id);
  return NextResponse.json({ paused: Boolean(config.publishingPaused) });
}

/** Pause or resume all WordPress auto-publishing for the signed-in user. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { paused?: boolean };
  if (typeof body.paused !== "boolean") {
    return NextResponse.json({ error: "paused (boolean) is required." }, { status: 400 });
  }
  const config = await getConfig(user.id);
  config.publishingPaused = body.paused;
  await saveConfig(user.id, config);
  return NextResponse.json({ ok: true, paused: body.paused });
}
