"use client";

import { useState } from "react";

/**
 * Shows only when publishing is paused. Lets the user resume all WordPress
 * auto-publishing once their new schedules are set up. Rendered from the
 * Autopilot page with the server-read initial state.
 */
export function PublishingBanner({ initialPaused }: { initialPaused: boolean }) {
  const [paused, setPaused] = useState(initialPaused);
  const [busy, setBusy] = useState(false);

  if (!paused) return null;

  const resume = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/publishing", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ paused: false }),
      });
      if (res.ok) setPaused(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[5px] border px-4 py-2.5 text-[12.5px]"
      style={{
        borderColor: "color-mix(in srgb, var(--color-brass) 35%, transparent)",
        background: "color-mix(in srgb, var(--color-brass) 6%, transparent)",
        color: "var(--color-brass)",
      }}
    >
      <span className="font-medium">⏸ Auto-publishing is paused.</span>
      <span className="text-[var(--color-t3)]">
        Written blogs stay queued and nothing posts to WordPress until you resume.
      </span>
      <button
        type="button"
        onClick={resume}
        disabled={busy}
        className="ml-auto rounded-[4px] border px-3 py-1 font-medium disabled:opacity-60"
        style={{
          borderColor: "color-mix(in srgb, var(--color-brass) 45%, transparent)",
          color: "var(--color-brass)",
        }}
      >
        {busy ? "Resuming…" : "Resume publishing"}
      </button>
    </div>
  );
}
