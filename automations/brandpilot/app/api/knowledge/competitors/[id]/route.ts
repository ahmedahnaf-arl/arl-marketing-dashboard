import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { deleteCompetitor } from "@/lib/competitors";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/** Remove one competitor. */
export async function DELETE(_request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  await deleteCompetitor(user.id, id);
  return NextResponse.json({ ok: true });
}
