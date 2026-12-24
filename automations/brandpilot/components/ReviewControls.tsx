"use client";

import { useEffect, useState } from "react";

/**
 * The review banner for a pending autopilot run: shows the countdown to
 * auto-publish and lets a human Publish now or Cancel. Feedback / re-run live on
 * the individual steps below.
 */
export function ReviewControls({
  runId,
  publishAfter,
  reviewStatus,
}: {
  runId: string;
  publishAfter?: string;
  reviewStatus?: "pending" | "publishing" | "published" | "cancelled" | "failed";
}) {
  const [busy, setBusy] = useState<null | "publish" | "cancel">(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [remaining, setRemaining] = useState<string>("");

  useEffect(() => {
    if (reviewStatus !== "pending" || !publishAfter) return;
    const tick = () => {
      const ms = new Date(publishAfter).getTime() - Date.now();
      if (ms <= 0) {
        setRemaining("any moment now");
        return;
      }
      const h = Math.floor(ms / 3600_000);
      const m = Math.floor((ms % 3600_000) / 60_000);
      setRemaining(h > 0 ? `${h}h ${m}m` : `${m}m`);
    };
    tick();
    const iv = setInterval(tick, 30_000);
    return () => clearInterval(iv);
  }, [publishAfter, reviewStatus]);

  const act = async (which: "publish" | "cancel") => {
    setBusy(which);
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch(`/api/autopilot/${runId}/${which}`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Action failed");
      setMsg(
        which === "publish"
          ? "Publishing now — reload in a few seconds to see the live link."
          : "Cancelled — this run will not auto-publish.",
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusy(null);
    }
  };

  if (reviewStatus === "cancelled") {
    return (
      <section
        className="glass edge-lit px-6 py-4 text-[12.5px]"
        style={{ color: "var(--color-coral)" }}
      >
        Publishing was cancelled — this run will not go live.
      </section>
    );
  }
  if (reviewStatus !== "pending") return null;

  return (
    <section className="glass edge-lit px-6 py-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: "var(--color-brass)" }} />
            <h2 className="text-[14px] font-medium text-[var(--color-t1)]">
              Pending review
            </h2>
          </div>
          <p className="mt-1 text-[12px] text-[var(--color-t3)]">
            Ready to publish. Auto-publishes in <strong>{remaining || "…"}</strong>
            {publishAfter && (
              <>
                {" "}
                (at {new Date(publishAfter).toLocaleString()})
              </>
            )}{" "}
            unless you act. To change it, add feedback and re-run a step below — a
            re-run publishes as soon as it finishes.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => act("publish")}
            disabled={busy !== null}
            className="btn-brass rounded-[8px] px-4 py-2 text-[12.5px] font-semibold disabled:opacity-50"
          >
            {busy === "publish" ? "Publishing…" : "Publish now"}
          </button>
          <button
            onClick={() => act("cancel")}
            disabled={busy !== null}
            className="btn-ghost rounded-[8px] px-4 py-2 text-[12.5px] disabled:opacity-50"
            style={{ color: "var(--color-coral)" }}
          >
            {busy === "cancel" ? "Cancelling…" : "Cancel"}
          </button>
          {msg && (
            <button
              onClick={() => window.location.reload()}
              className="btn-ghost rounded-[8px] px-3 py-2 text-[12px]"
            >
              Reload
            </button>
          )}
        </div>
      </div>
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
    </section>
  );
}
