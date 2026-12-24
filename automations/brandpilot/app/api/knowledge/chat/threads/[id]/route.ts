import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { deleteChatThread, getChatMessages } from "@/lib/kb-chat";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/** All messages in one thread. */
export async function GET(_request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  return NextResponse.json({ messages: await getChatMessages(user.id, id) });
}

/** Delete a thread and its messages. */
export async function DELETE(_request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  await deleteChatThread(user.id, id);
  return NextResponse.json({ ok: true });
}
