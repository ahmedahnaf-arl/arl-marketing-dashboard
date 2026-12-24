import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConfig } from "@/lib/store";
import { startBackgroundSync } from "@/lib/knowledge-gitlab";

export const runtime = "nodejs";
export const maxDuration = 300;

/** Pull the latest from the connected GitLab repo in the background (skips if
 * nothing changed). The client polls GET /api/knowledge for syncStatus. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { force?: boolean };

  const config = await getConfig(user.id);
  if (!config.knowledgeGit?.repoUrl) {
    return NextResponse.json({ error: "No GitLab repo connected." }, { status: 400 });
  }

  await startBackgroundSync(user.id, config, { force: Boolean(body.force) });
  return NextResponse.json({ ok: true, started: true });
}
