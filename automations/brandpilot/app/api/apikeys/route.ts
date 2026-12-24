import { NextResponse } from "next/server";
import { createApiKey, listApiKeys, revokeApiKey } from "@/lib/apikeys";
import { getCurrentUser } from "@/lib/auth";

export const runtime = "nodejs";

// A user manages their OWN API keys (session-authenticated, from Settings).

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json({ keys: await listApiKeys(user.id) });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { label } = (await request.json().catch(() => ({}))) as {
    label?: string;
  };
  const { token, info } = await createApiKey(user.id, label);
  // The plaintext token is returned exactly once.
  return NextResponse.json({ token, key: info });
}

export async function DELETE(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = (await request.json().catch(() => ({}))) as { id?: string };
  if (!id) {
    return NextResponse.json({ error: "id দিন।" }, { status: 400 });
  }
  const ok = await revokeApiKey(id, user.id);
  if (!ok) return NextResponse.json({ error: "Key পাওয়া যায়নি।" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
