import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConfig, hasAnyModelKey } from "@/lib/store";
import { competitorBlock, suggestBlogCount } from "@/lib/content-research";
import { listCompetitors } from "@/lib/competitors";
import { buildKnowledgeBlock, selectUnits } from "@/lib/knowledge";

export const runtime = "nodejs";
export const maxDuration = 300;

/** Suggest how many blogs to write this month for a product. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { product?: string };
  if (!body.product) return NextResponse.json({ error: "product is required." }, { status: 400 });

  const config = await getConfig(user.id);
  if (!hasAnyModelKey(config)) {
    return NextResponse.json({ error: "No model API key set. Add one in Settings." }, { status: 400 });
  }

  try {
    const units = await selectUnits(user.id, config, body.product, undefined, 18_000);
    if (!units.length) {
      return NextResponse.json(
        { error: `No publish-safe knowledge for "${body.product}".` },
        { status: 400 },
      );
    }
    const kbBlock = buildKnowledgeBlock(body.product, units);
    const compBlock = competitorBlock(await listCompetitors(user.id, body.product));
    const result = await suggestBlogCount(config, kbBlock, compBlock);
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not suggest a count." },
      { status: 500 },
    );
  }
}
