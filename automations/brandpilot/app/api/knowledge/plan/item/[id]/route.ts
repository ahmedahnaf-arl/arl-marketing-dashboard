import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConfig, hasAnyModelKey } from "@/lib/store";
import { writePlanItem } from "@/lib/content-planner";
import type { ContentLanguage } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 800;

type Params = { params: Promise<{ id: string }> };

/** Write the blog for one plan item (reuses KB-grounded generation). */
export async function POST(request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as {
    contentLanguage?: ContentLanguage;
    wordCount?: number;
    webResearch?: boolean;
    wordpressSiteId?: string;
    headlessSiteId?: string;
    brandProfileId?: string;
    autoPublish?: boolean;
    publishTime?: string;
    timezone?: string;
  };

  const config = await getConfig(user.id);
  if (!hasAnyModelKey(config)) {
    return NextResponse.json({ error: "No model API key set. Add one in Settings." }, { status: 400 });
  }

  try {
    const result = await writePlanItem(user.id, config, id, {
      contentLanguage: body.contentLanguage,
      wordCount: body.wordCount,
      webResearch: body.webResearch,
      wordpressSiteId: body.headlessSiteId ? "" : body.wordpressSiteId,
      headlessSiteId: body.headlessSiteId,
      brandProfileId: body.brandProfileId,
      autoPublish: body.autoPublish,
      publishTime: body.publishTime,
      timezone: body.timezone,
    });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not write this blog." },
      { status: 500 },
    );
  }
}
