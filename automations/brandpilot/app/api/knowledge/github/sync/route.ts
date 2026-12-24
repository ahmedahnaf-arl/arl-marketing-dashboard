import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConfig } from "@/lib/store";
import { startBackgroundGitHubSync } from "@/lib/knowledge-github";

export const runtime = "nodejs";
export const maxDuration = 300;

/** Pull the latest from the connected GitHub repo in the background. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { force?: boolean };

  const config = await getConfig(user.id);
  if (!config.knowledgeGitHub?.repoUrl) {
    return NextResponse.json({ error: "No GitHub repo connected." }, { status: 400 });
  }

  await startBackgroundGitHubSync(user.id, config, { force: Boolean(body.force) });
  return NextResponse.json({ ok: true, started: true });
}
