import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { cancelPendingRuns } from "@/lib/store";

export const runtime = "nodejs";

/**
 * Cancel the signed-in owner's still-queued runs (reviewStatus 'pending' or
 * 'publishing' that have not published yet) so they stop auto-publishing. A
 * one-time cleanup for a leftover backlog of prepared runs. Never touches an
 * already-live post. Requires { confirm: "CANCEL" } so it can't fire by accident.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await request.json().catch(() => ({}))) as { confirm?: string };
  if (body.confirm !== "CANCEL") {
    return NextResponse.json(
      { error: 'Confirmation required: send { "confirm": "CANCEL" }.' },
      { status: 400 },
    );
  }

  const cancelled = await cancelPendingRuns(user.id);
  return NextResponse.json({ ok: true, cancelled });
}
