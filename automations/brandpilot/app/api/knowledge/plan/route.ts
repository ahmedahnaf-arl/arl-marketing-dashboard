import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConfig, hasAnyModelKey } from "@/lib/store";
import { generateContentPlan, listContentPlans } from "@/lib/content-planner";
import { logActivity } from "@/lib/activity";
import type { ContentLanguage } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 800;

/** List the caller's content plans (optionally for one product). */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const product = new URL(request.url).searchParams.get("product") ?? undefined;
  return NextResponse.json({ plans: await listContentPlans(user.id, product) });
}

/** Generate a new, de-duplicated content plan from the knowledge base. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await request.json().catch(() => ({}))) as {
    product?: string;
    count?: number;
    cadencePerWeek?: number;
    startDate?: string;
    theme?: string;
    contentLanguage?: ContentLanguage;
    countMode?: "auto" | "manual";
    useResearch?: boolean;
    webResearch?: boolean;
  };
  if (!body.product?.trim()) {
    return NextResponse.json({ error: "Pick a product." }, { status: 400 });
  }

  const config = await getConfig(user.id);
  if (!hasAnyModelKey(config)) {
    return NextResponse.json({ error: "No model API key set. Add one in Settings." }, { status: 400 });
  }

  const today = new Date().toISOString().slice(0, 10);
  try {
    const { plan, deduped } = await generateContentPlan(user.id, config, {
      product: body.product.trim(),
      count: body.count ?? 8,
      cadencePerWeek: body.cadencePerWeek ?? 3,
      startDate: body.startDate || today,
      theme: body.theme,
      contentLanguage: body.contentLanguage,
      countMode: body.countMode,
      useResearch: body.useResearch,
      webResearch: body.webResearch,
    });
    await logActivity({
      ownerId: user.id,
      level: "success",
      category: "run",
      message: `Content plan for ${plan.product}: ${plan.items.length} unique blogs (${deduped} duplicate ideas rejected).`,
    });
    return NextResponse.json({ plan, deduped });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Could not generate a plan.";
    // Log it so a failure is diagnosable from /logs (the request may also have
    // been cut by the proxy before this response reaches the browser).
    await logActivity({
      ownerId: user.id,
      level: "error",
      category: "run",
      message: `Content plan for ${body.product.trim()} failed: ${reason}`,
    });
    return NextResponse.json({ error: reason }, { status: 500 });
  }
}
