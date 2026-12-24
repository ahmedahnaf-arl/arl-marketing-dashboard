import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConfig, getGraphMeta, resolveWordPressSite, saveGraphMeta } from "@/lib/store";
import { syncContentGraph } from "@/lib/content-graph";
import { logActivity } from "@/lib/activity";

export const runtime = "nodejs";

/**
 * Starts a content-graph sync for one site and returns immediately — the crawl +
 * embeddings run on the server. The dashboard polls GET /api/content-graph for
 * status, which flips from "syncing" to "ok" (or "error") when done.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { siteId?: string };
  if (!body.siteId) return NextResponse.json({ error: "siteId required" }, { status: 400 });

  const config = await getConfig(user.id);
  const site = resolveWordPressSite(config, body.siteId);
  if (!site) return NextResponse.json({ error: "WordPress site not found" }, { status: 404 });

  const existing = await getGraphMeta(user.id, site.id);
  if (existing?.status === "syncing") {
    return NextResponse.json({ status: "syncing" });
  }

  await saveGraphMeta({
    ownerId: user.id,
    siteId: site.id,
    lastSyncedAt: existing?.lastSyncedAt,
    pageCount: existing?.pageCount ?? 0,
    status: "syncing",
    health: existing?.health,
  });

  const siteName = site.label || site.siteUrl;
  await logActivity({
    ownerId: user.id,
    level: "info",
    category: "content-graph",
    message: `Link Health sync started for ${siteName}.`,
    meta: { siteId: site.id },
  });

  // Fire and forget: the crawl continues after we respond.
  void syncContentGraph(config, user.id, site)
    .then(() =>
      logActivity({
        ownerId: user.id,
        level: "success",
        category: "content-graph",
        message: `Link Health sync finished for ${siteName}.`,
        meta: { siteId: site.id },
      }),
    )
    .catch(async (error) => {
      const message = error instanceof Error ? error.message : "sync failed";
      await saveGraphMeta({
        ownerId: user.id,
        siteId: site.id,
        lastSyncedAt: existing?.lastSyncedAt,
        pageCount: existing?.pageCount ?? 0,
        status: `error: ${message}`,
        health: existing?.health,
      });
      await logActivity({
        ownerId: user.id,
        level: "error",
        category: "content-graph",
        message: `Link Health sync failed for ${siteName}: ${message}`,
        meta: { siteId: site.id },
      });
    });

  return NextResponse.json({ status: "syncing" });
}
