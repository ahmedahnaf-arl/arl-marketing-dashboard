import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConfig, getRun, resolvePublishHeadlessSite, saveRun } from "@/lib/store";
import { createPost } from "@/lib/headless";
import { extractPolishTaxonomy } from "@/lib/autopilot";
import { extractArticle } from "@/lib/deliverable";
import type { ResolvedMedia } from "@/lib/markdown";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/**
 * Pushes a finished run to a headless/custom target (Strapi, Sanity-style REST,
 * or a Next.js / Laravel / PHP receiver endpoint). Like the WordPress route this
 * only fires on an explicit click, and the post is created unpublished.
 *
 * Images are referenced at their original URLs rather than re-uploaded — a
 * headless CMS has no universal media endpoint, so the client keeps the pictures
 * wherever they already live.
 */
export async function POST(request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const run = await getRun(id, user.id);
  if (!run) {
    return NextResponse.json({ error: "Run পাওয়া যায়নি" }, { status: 404 });
  }

  const body = (await request.json().catch(() => ({}))) as { siteId?: string };
  const config = await getConfig(user.id);
  const site = resolvePublishHeadlessSite(config, body.siteId || run.brief.headlessSiteId);
  if (!site) {
    return NextResponse.json(
      {
        error:
          "এই blog-এর জন্য কোনো headless/custom site বেছে নেওয়া হয়নি (একাধিক থাকায় প্রথমটিতে পাঠানো হবে না)। সঠিক site সিলেক্ট করুন।",
      },
      { status: 400 },
    );
  }

  if (run.headlessDraft) {
    return NextResponse.json(
      {
        error: `এই run ইতিমধ্যে ${run.headlessDraft.siteLabel}-এ push করা হয়েছে। দুইবার এড়াতে থামানো হলো।`,
      },
      { status: 409 },
    );
  }

  // Resolve the human's media to their original URLs; nothing is re-hosted.
  const media = new Map<number, ResolvedMedia>();
  for (const asset of run.brief.mediaAssets ?? []) {
    if (!asset.url.trim()) continue;
    media.set(asset.slot, {
      type: asset.type,
      url: asset.url.trim(),
      description: asset.description,
    });
  }

  const article = extractArticle(run);
  if (!article.markdown.trim()) {
    return NextResponse.json(
      { error: "এই run-এ publish করার মতো কোনো article পাওয়া যায়নি।" },
      { status: 400 },
    );
  }

  // Category + first tag from POLISH, for sites that have those fields mapped.
  const tax = extractPolishTaxonomy(run);

  try {
    const result = await createPost(site, article, media, {
      category: tax.categoryName,
      tag: tax.tagNames[0],
    });
    run.headlessDraft = {
      id: result.id,
      status: result.status,
      siteId: site.id,
      siteLabel: site.label || site.apiUrl,
      createdAt: new Date().toISOString(),
    };
    await saveRun(run);
    return NextResponse.json(run.headlessDraft);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "অজানা error" },
      { status: 502 },
    );
  }
}
