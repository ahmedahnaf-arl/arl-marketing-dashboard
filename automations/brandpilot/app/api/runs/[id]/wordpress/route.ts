import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConfig, getRun, resolvePublishSite, saveRun } from "@/lib/store";
import { createDraft, uploadImage } from "@/lib/wordpress";
import { extractArticle, extractDraftFields } from "@/lib/deliverable";
import { buildSchemaBlockFor } from "@/lib/schema-jsonld";
import type { ResolvedMedia } from "@/lib/markdown";
import { logRunActivity } from "@/lib/activity";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/**
 * Creates a WordPress DRAFT from a finished run. Triggered only by an explicit
 * click on the run page — never automatically at the end of a pipeline.
 */
export async function POST(request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const run = await getRun(id, user.id);
  if (!run) {
    return NextResponse.json({ error: "Run পাওয়া যায়নি" }, { status: 404 });
  }

  // The brief may predate site selection, so allow the caller to name one.
  const body = (await request.json().catch(() => ({}))) as { siteId?: string };
  const config = await getConfig(user.id);
  const site = resolvePublishSite(
    config,
    body.siteId || run.brief.wordpressSiteId,
  );
  if (!site) {
    return NextResponse.json(
      {
        error:
          "এই blog-এর জন্য কোনো site বেছে নেওয়া হয়নি (একাধিক site থাকায় প্রথমটিতে পাঠানো হবে না)। সঠিক site সিলেক্ট করুন।",
      },
      { status: 400 },
    );
  }

  if (run.wordpressDraft) {
    return NextResponse.json(
      {
        error: `এই run থেকে ইতিমধ্যে draft তৈরি হয়েছে (post #${run.wordpressDraft.id}). দুইবার তৈরি এড়াতে থামানো হলো।`,
      },
      { status: 409 },
    );
  }

  // Upload the client's images first: the article body needs their library
  // URLs, and the featured image needs an attachment id.
  const media = new Map<number, ResolvedMedia>();
  const mediaErrors: string[] = [];
  let featuredMediaId: number | undefined;

  for (const asset of run.brief.mediaAssets ?? []) {
    if (!asset.url.trim()) continue;

    if (asset.type === "video") {
      media.set(asset.slot, {
        type: "video",
        url: asset.url.trim(),
        description: asset.description,
      });
      continue;
    }

    try {
      const uploaded = await uploadImage(site, asset);
      media.set(asset.slot, {
        type: "image",
        url: uploaded.sourceUrl,
        description: asset.description,
        id: uploaded.id,
      });
      // First image the human supplied becomes the featured image.
      featuredMediaId ??= uploaded.id;
    } catch (error) {
      // One bad link must not cost the whole draft; the marker stays visible as
      // a placeholder and we report what failed.
      mediaErrors.push(
        `#${asset.slot}: ${error instanceof Error ? error.message : "upload failed"}`,
      );
    }
  }

  const fields = extractDraftFields(run, media);
  if (!fields.content.trim()) {
    return NextResponse.json(
      { error: "এই run-এ publish করার মতো কোনো article পাওয়া যায়নি।" },
      { status: 400 },
    );
  }

  // Append BlogPosting + FAQPage JSON-LD so the draft carries structured data.
  const schemaBlock = buildSchemaBlockFor({
    article: extractArticle(run),
    brandName: run.brand.brandName || run.brand.name,
    siteUrl: run.brand.websiteUrl || site.siteUrl,
    authorName: run.brand.brandName || run.brand.name,
    datePublished: new Date().toISOString(),
  });

  try {
    const draft = await createDraft(site, {
      ...fields,
      content: fields.content + schemaBlock,
      featuredMediaId,
    });
    run.wordpressDraft = {
      ...draft,
      siteId: site.id,
      siteLabel: site.label || site.siteUrl,
      createdAt: new Date().toISOString(),
      mediaUploaded: media.size,
      // Surfaced rather than swallowed: a missing picture is the human's to fix.
      mediaErrors: mediaErrors.length ? mediaErrors : undefined,
    };
    await saveRun(run);
    void logRunActivity(
      run,
      "success",
      "wordpress",
      `WordPress draft created on ${run.wordpressDraft.siteLabel} (post #${run.wordpressDraft.id}).`,
      { link: run.wordpressDraft.editUrl },
    );
    return NextResponse.json(run.wordpressDraft);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "অজানা error" },
      { status: 502 },
    );
  }
}
