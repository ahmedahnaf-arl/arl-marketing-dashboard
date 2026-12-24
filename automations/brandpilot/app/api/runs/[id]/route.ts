import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { deleteRun, getRun, saveRun } from "@/lib/store";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

const UNAUTH = NextResponse.json({ error: "Unauthorized" }, { status: 401 });
const NOT_FOUND = NextResponse.json(
  { error: "Run পাওয়া যায়নি" },
  { status: 404 },
);

export async function GET(_request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) return UNAUTH;
  const { id } = await params;
  const run = await getRun(id, user.id);
  if (!run) return NOT_FOUND;
  return NextResponse.json(run);
}

/** Used for the human sign-off toggle on the run detail page. */
export async function PATCH(request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) return UNAUTH;
  const { id } = await params;
  const run = await getRun(id, user.id);
  if (!run) return NOT_FOUND;

  const body = (await request.json()) as { approvedByHuman?: boolean };
  if (typeof body.approvedByHuman === "boolean") {
    run.approvedByHuman = body.approvedByHuman;
    run.approvedAt = body.approvedByHuman ? new Date().toISOString() : undefined;
  }
  await saveRun(run);
  return NextResponse.json(run);
}

export async function DELETE(_request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) return UNAUTH;
  const { id } = await params;
  await deleteRun(id, user.id);
  return NextResponse.json({ ok: true });
}
