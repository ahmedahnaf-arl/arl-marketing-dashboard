import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { deleteBrandDocument } from "@/lib/store";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function DELETE(_request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  await deleteBrandDocument(user.id, id);
  return NextResponse.json({ ok: true });
}
