"use client";

import { useState } from "react";
import type { Run } from "@/lib/types";

/**
 * Explicit, human-triggered push. Creates a DRAFT only — publishing stays a
 * decision made inside WordPress.
 */
export function WordPressPush({
  run,
  siteLabel,
}: {
  run: Run;
  siteLabel: string | null;
}) {
  const [draft, setDraft] = useState(run.wordpressDraft ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const push = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/runs/${run.id}/wordpress`, { method: "POST" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Draft তৈরি করা যায়নি");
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
          Draft created
        </span>
        <span className="text-[12.5px] text-[var(--color-t2)]">
          Post #{draft.id} on {draft.siteLabel} · status {draft.status}
        </span>
        {!draft.rankMathApplied && (
          <span className="text-[11.5px]" style={{ color: "var(--color-brass)" }}>
            SEO meta did not persist — check the Rank Math snippet.
          </span>
        )}
        <a
          href={draft.editUrl}
          target="_blank"
          rel="noreferrer"
          className="btn-ghost ml-auto rounded-[8px] px-3.5 py-2 text-[12.5px]"
        >
          Open in WordPress →
        </a>
      </div>
    );
  }

  return (
    <div className="glass edge-lit flex flex-wrap items-center gap-x-5 gap-y-2 px-5 py-4">
      <div>
        <p className="eyebrow">WordPress</p>
        <p className="mt-1 text-[12.5px] text-[var(--color-t2)]">
          {siteLabel
            ? `Creates a draft on ${siteLabel}. Nothing is published — you publish from WordPress.`
            : "No WordPress site is connected for this run. Add one in Settings."}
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
        {busy ? "Creating draft…" : "Create WordPress draft"}
      </button>
    </div>
  );
}
