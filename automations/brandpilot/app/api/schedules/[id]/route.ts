import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { deleteSchedule, getSchedule, saveSchedule } from "@/lib/store";
import { computeNextRun } from "@/lib/scheduler";
import { normalize, validate } from "@/lib/schedule-normalize";
import type { Schedule } from "@/lib/types";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const schedule = await getSchedule(id, user.id);
  if (!schedule) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(schedule);
}

export async function PUT(request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const existing = await getSchedule(id, user.id);
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const body = (await request.json().catch(() => ({}))) as Partial<Schedule>;
  const error = validate({ ...existing, ...body });
  if (error) return NextResponse.json({ error }, { status: 400 });

  const merged: Schedule = normalize(
    { ...existing, ...body },
    {
      id: existing.id,
      ownerId: existing.ownerId,
      // Reset the rotation only if the keyword list actually changed.
      nextKeywordIndex:
        body.keywords && body.keywords.join("|") !== existing.keywords.join("|")
          ? 0
          : existing.nextKeywordIndex,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    },
  );
  merged.nextRunAt = merged.enabled ? computeNextRun(merged) : undefined;
  await saveSchedule(merged);
  return NextResponse.json(merged);
}

export async function DELETE(_request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  await deleteSchedule(id, user.id);
  return NextResponse.json({ ok: true });
}
