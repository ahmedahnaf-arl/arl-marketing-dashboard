import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConfig, hasAnyModelKey } from "@/lib/store";
import {
  addReplacementItem,
  suggestReplacementTopics,
  type ReplacementCandidate,
} from "@/lib/content-planner";

export const runtime = "nodejs";
export const maxDuration = 300;

type Params = { params: Promise<{ id: string }> };

/**
 * Auto-suggest, team confirms. POST with no body → return replacement topic
 * candidates for a rejected item. POST with `{ candidate }` → persist the chosen
 * replacement into the freed slot (status 'approved'); publish dates do not shift.
 */
export async function POST(request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as {
    candidate?: ReplacementCandidate;
    count?: number;
  };

  const config = await getConfig(user.id);
  if (!hasAnyModelKey(config)) {
    return NextResponse.json({ error: "No model API key set. Add one in Settings." }, { status: 400 });
  }

  try {
    if (body.candidate) {
      const result = await addReplacementItem(user.id, config, id, body.candidate);
      return NextResponse.json(result);
    }
    const result = await suggestReplacementTopics(user.id, config, id, body.count ?? 3);
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not produce a replacement." },
      { status: 500 },
    );
  }
}
