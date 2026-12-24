"use client";

import { useState } from "react";
import type { AgentId } from "@/lib/types";

/**
 * Per-step controls on an Autopilot run: re-run this step (and everything after
 * it), optionally with feedback the agent must address. Fire-and-forget — after
 * starting, reload to watch progress.
 */
export function StepActions({
  runId,
  agentId,
  initialFeedback,
}: {
  runId: string;
  agentId: AgentId;
  initialFeedback?: string;
}) {
  const [open, setOpen] = useState(false);
  const [feedback, setFeedback] = useState(initialFeedback ?? "");
  const [busy, setBusy] = useState<null | "publish" | "review">(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const rerun = async (publishNow: boolean) => {
    setBusy(publishNow ? "publish" : "review");
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch(`/api/autopilot/${runId}/rerun`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          agentId,
          feedback: feedback.trim() || undefined,
          publishNow,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not start re-run");
      setMsg(
        publishNow
          ? "Re-run started — it will publish as soon as it finishes. Reload to watch progress."
          : "Re-run started — it will go back into the review window when done. Reload to watch progress.",
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Re-run failed");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="mt-5 border-t border-[var(--color-line)] pt-4">
      <div className="flex flex-wrap items-center gap-2">
        <button
          onClick={() => setOpen((o) => !o)}
          className="btn-ghost rounded-[6px] px-3 py-1.5 text-[12px]"
        >
          {open ? "Hide feedback" : "Add feedback & re-run"}
        </button>
        {msg && (
          <button
            onClick={() => window.location.reload()}
            className="btn-brass rounded-[6px] px-3 py-1.5 text-[12px]"
          >
            Reload
          </button>
        )}
      </div>

      {open && (
        <div className="mt-2">
          <textarea
            className="field h-[70px] w-full resize-y text-[12px]"
            value={feedback}
            onChange={(e) => setFeedback(e.target.value)}
            placeholder="Optional: what to fix or change on the re-run (e.g. 'make it 1000 words, more concrete examples, drop the intro fluff'). The agent addresses this directly. Leave blank to just re-run."
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              onClick={() => rerun(true)}
              disabled={busy !== null}
              className="btn-brass rounded-[6px] px-3 py-1.5 text-[12px] font-semibold disabled:opacity-50"
            >
              {busy === "publish" ? "Starting…" : "↻ Re-run & publish now"}
            </button>
            <button
              onClick={() => rerun(false)}
              disabled={busy !== null}
              className="btn-ghost rounded-[6px] px-3 py-1.5 text-[12px] disabled:opacity-50"
            >
              {busy === "review" ? "Starting…" : "↻ Re-run & keep in review"}
            </button>
            <span className="text-[10.5px] text-[var(--color-t3)]">
              “Keep in review” re-holds it for the review window (auto-publishes when it ends).
            </span>
          </div>
        </div>
      )}

      {msg && (
        <p className="mt-2 text-[11.5px]" style={{ color: "var(--color-jade)" }}>
          {msg}
        </p>
      )}
      {err && (
        <p className="mt-2 text-[11.5px]" style={{ color: "var(--color-coral)" }}>
          {err}
        </p>
      )}
    </div>
  );
}
