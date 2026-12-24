import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { listSchedules, newScheduleId, saveSchedule } from "@/lib/store";
import { computeNextRun } from "@/lib/scheduler";
import { normalize, validate } from "@/lib/schedule-normalize";
import type { Schedule } from "@/lib/types";

export const runtime = "nodejs";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const schedules = await listSchedules(user.id);
  return NextResponse.json(schedules);
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as Partial<Schedule>;

  const error = validate(body);
  if (error) return NextResponse.json({ error }, { status: 400 });

  const now = new Date().toISOString();
  const schedule: Schedule = normalize(body, {
    id: newScheduleId(),
    ownerId: user.id,
    nextKeywordIndex: 0,
    createdAt: now,
    updatedAt: now,
  });
  schedule.nextRunAt = schedule.enabled ? computeNextRun(schedule) : undefined;
  await saveSchedule(schedule);
  return NextResponse.json(schedule);
}
