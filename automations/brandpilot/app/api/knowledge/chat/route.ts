import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConfig, hasAnyModelKey } from "@/lib/store";
import { askKb } from "@/lib/kb-chat";

export const runtime = "nodejs";
export const maxDuration = 300;

/** Ask a question answered strictly from the user's knowledge base. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { threadId?: string; question?: string };
  if (!body.question?.trim()) {
    return NextResponse.json({ error: "Ask a question." }, { status: 400 });
  }

  const config = await getConfig(user.id);
  if (!hasAnyModelKey(config)) {
    return NextResponse.json({ error: "No model API key set. Add one in Settings." }, { status: 400 });
  }

  try {
    const result = await askKb(user.id, config, body.threadId, body.question.trim());
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not answer." },
      { status: 500 },
    );
  }
}
