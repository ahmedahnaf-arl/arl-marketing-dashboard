import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConfig, hasAnyModelKey } from "@/lib/store";
import { discoverCompetitors } from "@/lib/content-research";
import { buildKnowledgeBlock, selectUnits } from "@/lib/knowledge";

export const runtime = "nodejs";
export const maxDuration = 300;

/** Auto-discover competitors for a product — from the web, or from the KB only. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as {
    product?: string;
    mode?: "web" | "kb";
    region?: string;
  };
  if (!body.product) return NextResponse.json({ error: "product is required." }, { status: 400 });
  const mode = body.mode === "kb" ? "kb" : "web";

  const config = await getConfig(user.id);
  if (!hasAnyModelKey(config)) {
    return NextResponse.json({ error: "No model API key set. Add one in Settings." }, { status: 400 });
  }

  try {
    // Bias KB retrieval toward competitor/market docs when extracting from the KB.
    const angle = mode === "kb" ? "competitors alternatives vendors comparison market" : undefined;
    const units = await selectUnits(user.id, config, body.product, angle, mode === "kb" ? 22_000 : 18_000);
    if (mode === "kb" && !units.length) {
      return NextResponse.json(
        { error: `No knowledge base found for "${body.product}". Upload it first.` },
        { status: 400 },
      );
    }
    const kbBlock = units.length ? buildKnowledgeBlock(body.product, units) : `Product: ${body.product}`;
    const competitors = await discoverCompetitors(
      user.id,
      config,
      body.product,
      kbBlock,
      mode,
      mode === "web" ? body.region : undefined,
    );
    return NextResponse.json({ competitors });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Discovery failed." },
      { status: 500 },
    );
  }
}
