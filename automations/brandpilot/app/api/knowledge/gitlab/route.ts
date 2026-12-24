import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConfig, saveConfig } from "@/lib/store";
import { parseRepoUrl, startBackgroundSync } from "@/lib/knowledge-gitlab";

export const runtime = "nodejs";
export const maxDuration = 300;

/** Connect (or update) the GitLab knowledge source and pull it immediately. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await request.json().catch(() => ({}))) as {
    repoUrl?: string;
    branch?: string;
    subdir?: string;
    token?: string;
    autoSync?: boolean;
  };
  if (!body.repoUrl?.trim()) {
    return NextResponse.json({ error: "Enter a GitLab repo URL." }, { status: 400 });
  }
  try {
    parseRepoUrl(body.repoUrl); // validate early
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Bad URL" }, { status: 400 });
  }

  const config = await getConfig(user.id);
  const prev = config.knowledgeGit;
  // "__SET__" means keep the stored token; empty means public (no token).
  const token =
    body.token === undefined || body.token === "__SET__"
      ? prev?.token
      : body.token.trim() || undefined;

  config.knowledgeGit = {
    repoUrl: body.repoUrl.trim(),
    branch: body.branch?.trim() || undefined,
    subdir: body.subdir?.trim() || undefined,
    token,
    autoSync: Boolean(body.autoSync),
    connectedAt: prev?.connectedAt ?? new Date().toISOString(),
    lastSha: undefined, // force a fresh ingest on connect
    syncStatus: "syncing",
    syncError: undefined,
  };
  await saveConfig(user.id, config);

  // The pull (archive download + embedding hundreds of units) runs in the
  // background so this request returns before any gateway timeout. The client
  // polls GET /api/knowledge for syncStatus.
  await startBackgroundSync(user.id, config, { force: true });
  return NextResponse.json({ ok: true, started: true });
}

/** Disconnect the GitLab source (keeps already-ingested units). */
export async function DELETE() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const config = await getConfig(user.id);
  config.knowledgeGit = undefined;
  await saveConfig(user.id, config);
  return NextResponse.json({ ok: true });
}
