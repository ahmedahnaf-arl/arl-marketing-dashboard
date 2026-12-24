"use client";

import { useState } from "react";
import type { Run } from "@/lib/types";

/**
 * Explicit, human-triggered push to a headless / custom target. Creates an
 * unpublished record only — going live stays a decision made in the CMS.
 */
export function HeadlessPush({
  run,
  siteLabel,
}: {
  run: Run;
  siteLabel: string | null;
}) {
  const [draft, setDraft] = useState(run.headlessDraft ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const push = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/runs/${run.id}/headless`, { method: "POST" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Push করা যায়নি");
      setDraft(body);
    } catch (e) {
      setError(e instanceof Error ? e.message : "অজানা error");
    } finally {
      setBusy(false);
    }
  };

  if (draft) {
    return (
      <div className="glass edge-lit flex flex-wrap items-center gap-x-5 gap-y-2 px-5 py-4">
        <span className="eyebrow" style={{ color: "var(--color-jade)" }}>
          Pushed
        </span>
        <span className="text-[12.5px] text-[var(--color-t2)]">
          {draft.id ? `Record ${draft.id}` : "Created"} on {draft.siteLabel} ·
          status {draft.status}
        </span>
        <span className="ml-auto text-[11.5px]" style={{ color: "var(--color-brass)" }}>
          Publish it from your CMS.
        </span>
      </div>
    );
  }

  return (
    <div className="glass edge-lit flex flex-wrap items-center gap-x-5 gap-y-2 px-5 py-4">
      <div>
        <p className="eyebrow">Headless / custom site</p>
        <p className="mt-1 text-[12.5px] text-[var(--color-t2)]">
          {siteLabel
            ? `Creates an unpublished record on ${siteLabel}. Images stay at their original URLs. You publish from the CMS.`
            : "No headless site is connected for this run. Add one in Settings."}
        </p>
        {error && (
          <p className="mt-2 text-[12px]" style={{ color: "var(--color-coral)" }}>
            {error}
          </p>
        )}
      </div>
      <button
        onClick={push}
        disabled={busy || !siteLabel}
        className="btn-brass ml-auto rounded-[8px] px-5 py-2 text-[12.5px] font-semibold disabled:opacity-40"
      >
        {busy ? "Pushing…" : "Push to headless site"}
      </button>
    </div>
  );
}
