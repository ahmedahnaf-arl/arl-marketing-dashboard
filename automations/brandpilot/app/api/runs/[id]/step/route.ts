import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getRun, saveRun } from "@/lib/store";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/**
 * Saves a human edit to one step's output before the next agent runs
 * (step-by-step review mode). The next agent rebuilds its context from the
 * persisted step outputs, so the edit flows downstream automatically.
 */
export async function PATCH(request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const run = await getRun(id, user.id);
  if (!run) return NextResponse.json({ error: "Run পাওয়া যায়নি" }, { status: 404 });

  const body = (await request.json().catch(() => ({}))) as {
    index?: number;
    output?: string;
  };

  if (
    typeof body.index !== "number" ||
    body.index < 0 ||
    body.index >= run.steps.length
  ) {
    return NextResponse.json({ error: "ভুল step index।" }, { status: 400 });
  }
  if (typeof body.output !== "string") {
    return NextResponse.json({ error: "Output text দিন।" }, { status: 400 });
  }

  const step = run.steps[body.index];
  // Only a finished step can be edited — editing a pending/running one would
  // race the agent that is still writing it.
  if (step.status !== "done") {
    return NextResponse.json(
      { error: "শুধু সম্পন্ন হওয়া step edit করা যায়।" },
      { status: 409 },
    );
  }

  step.output = body.output;
  step.edited = true;
  await saveRun(run);
  return NextResponse.json(step);
}
