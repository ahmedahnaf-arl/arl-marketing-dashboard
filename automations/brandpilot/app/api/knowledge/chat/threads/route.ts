import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { listChatThreads } from "@/lib/kb-chat";

export const runtime = "nodejs";

/** List the caller's KB chat threads (history). */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json({ threads: await listChatThreads(user.id) });
}
