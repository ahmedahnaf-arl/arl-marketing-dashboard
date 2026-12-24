import {
  ensureSteps,
  executePipeline,
  executeStep,
  stepCountFor,
} from "@/lib/pipeline";
import { getCurrentUser } from "@/lib/auth";
import { getConfig, getRun, saveRun } from "@/lib/store";

export const runtime = "nodejs";
/** The pipeline runs six models back to back — never let the platform cut it short. */
export const maxDuration = 800;

type Params = { params: Promise<{ id: string }> };

/**
 * Streams pipeline progress to the dashboard as Server-Sent Events.
 * Each line is `data: <json>\n\n` carrying one PipelineEvent.
 *
 * Body `{ stepIndex }` runs only that one agent and pauses for human review
 * (step-by-step mode). Without it, every agent runs back to back ("Run all").
 */
export async function POST(request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "content-type": "application/json" },
    });
  }
  const { id } = await params;
  const run = await getRun(id, user.id);
  if (!run) {
    return new Response(JSON.stringify({ error: "Run পাওয়া যায়নি" }), {
      status: 404,
      headers: { "content-type": "application/json" },
    });
  }
  const config = await getConfig(user.id);

  const body = (await request.json().catch(() => ({}))) as {
    stepIndex?: number;
  };
  const total = stepCountFor(run);
  const stepIndex =
    typeof body.stepIndex === "number" &&
    body.stepIndex >= 0 &&
    body.stepIndex < total
      ? body.stepIndex
      : null;

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (data: unknown) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
      };
      try {
        if (stepIndex === null) {
          // Run-all path.
          for await (const event of executePipeline(
            run,
            config,
            request.signal,
          )) {
            send(event);
          }
        } else {
          // Step-by-step path: run one agent, then tell the client to pause for
          // review, mark the run complete on the last step, or report failure.
          ensureSteps(run);
          for await (const event of executeStep(
            run,
            config,
            stepIndex,
            request.signal,
          )) {
            send(event);
          }
          const step = run.steps[stepIndex];
          if (step.status === "error") {
            send({ type: "run_done", status: "failed" });
          } else if (stepIndex === total - 1) {
            run.status = "completed";
            await saveRun(run);
            send({ type: "run_done", status: "completed" });
          } else {
            send({
              type: "step_paused",
              agentId: step.agentId,
              nextIndex: stepIndex + 1,
            });
          }
        }
      } catch (error) {
        send({
          type: "run_done",
          status: "failed",
          message: error instanceof Error ? error.message : "অজানা error",
        });
      } finally {
        // If the browser disconnects mid-step the generator is abandoned, which
        // would otherwise leave the run stuck on "running" forever. A run paused
        // for review is also "running" but has no in-flight step, so only fail
        // the one that was actually mid-flight.
        const latest = await getRun(id);
        const active = latest?.steps.find((s) => s.status === "running");
        if (latest?.status === "running" && active) {
          latest.status = "failed";
          active.status = "error";
          active.error =
            "Run stopped — the page was closed or the connection dropped before this agent finished.";
          await saveRun(latest);
        }
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}
