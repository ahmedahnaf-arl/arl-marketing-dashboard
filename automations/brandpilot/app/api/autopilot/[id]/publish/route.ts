import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConfig, getRun } from "@/lib/store";
import { publishPrepared } from "@/lib/autopilot";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/** Publishes a pending-review autopilot run now (skips the rest of the window). */
export async function POST(_request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const run = await getRun(id, user.id);
  if (!run) return NextResponse.json({ error: "Run not found" }, { status: 404 });
  if (run.published) return NextResponse.json({ error: "Already published." }, { status: 409 });
  if (!run.pendingPublish) {
    return NextResponse.json({ error: "Nothing prepared to publish." }, { status: 400 });
  }

  const config = await getConfig(user.id);
  // Reverse-linking runs an LLM call, so this can take a bit — fire and forget.
  void publishPrepared(run, config).catch(() => {});
  return NextResponse.json({ status: "publishing" });
}
