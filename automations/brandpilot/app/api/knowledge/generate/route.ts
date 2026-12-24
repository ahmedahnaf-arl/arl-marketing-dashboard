import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConfig, hasAnyModelKey } from "@/lib/store";
import {
  runKnowledgeGeneration,
  type KnowledgeGenerateInput,
} from "@/lib/knowledge";
import { logRunActivity } from "@/lib/activity";

export const runtime = "nodejs";
export const maxDuration = 800;

/**
 * Generate content grounded in the knowledge base — the operator gives only a
 * product + output type(s) + an optional angle; the brief is derived from the KB.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await request.json().catch(() => ({}))) as Partial<KnowledgeGenerateInput>;
  if (!body.product?.trim()) {
    return NextResponse.json({ error: "Pick a product." }, { status: 400 });
  }
  if (!body.outputs?.length) {
    return NextResponse.json({ error: "Pick at least one output type." }, { status: 400 });
  }

  const config = await getConfig(user.id);
  if (!hasAnyModelKey(config)) {
    return NextResponse.json(
      { error: "No model API key set. Add one in Settings." },
      { status: 400 },
    );
  }

  try {
    const { run, deliverable } = await runKnowledgeGeneration(user.id, config, {
      product: body.product.trim(),
      outputs: body.outputs,
      angle: body.angle,
      contentLanguage: body.contentLanguage,
      brandProfileId: body.brandProfileId,
      intent: body.intent,
      keyword: body.keyword,
      wordCount: body.wordCount,
      webResearch: body.webResearch,
      wordpressSiteId: body.wordpressSiteId,
    });
    await logRunActivity(
      run,
      run.status === "completed" ? "success" : "error",
      "run",
      `Knowledge-base ${run.brief.format} for ${run.brief.product}: ${run.status}.`,
    );
    return NextResponse.json({
      runId: run.id,
      status: run.status,
      deliverable,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Generation failed." },
      { status: 500 },
    );
  }
}
