import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { clearKnowledge, getKnowledgeSummary } from "@/lib/knowledge";
import { getConfig } from "@/lib/store";

export const runtime = "nodejs";

/** Summary of the caller's knowledge base: unit count + per-product stats + the
 * GitLab sync status (for the client to poll while a background pull runs). */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const [summary, config] = await Promise.all([
    getKnowledgeSummary(user.id),
    getConfig(user.id),
  ]);
  const g = config.knowledgeGit;
  const h = config.knowledgeGitHub;
  return NextResponse.json({
    ...summary,
    git: g
      ? {
          repoUrl: g.repoUrl,
          status: g.syncStatus ?? "ok",
          error: g.syncError,
          lastSyncedAt: g.lastSyncedAt,
        }
      : null,
    github: h
      ? {
          repoUrl: h.repoUrl,
          status: h.syncStatus ?? "ok",
          error: h.syncError,
          lastSyncedAt: h.lastSyncedAt,
        }
      : null,
  });
}

/** Delete the caller's entire knowledge base. */
export async function DELETE() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  await clearKnowledge(user.id);
  return NextResponse.json({ ok: true });
}
