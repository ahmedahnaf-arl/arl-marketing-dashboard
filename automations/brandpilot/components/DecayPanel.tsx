"use client";

import { useState } from "react";
import Link from "next/link";

interface DecayRow {
  runId: string;
  title: string;
  url: string;
  siteLabel: string;
  clicksBefore: number;
  clicksAfter: number;
  clicksPct: number;
  impressionsBefore: number;
  impressionsAfter: number;
  impressionsPct: number;
  positionBefore: number;
  positionAfter: number;
  recommendation: string;
}

interface DecayResult {
  googleConnected: boolean;
  message?: string;
  scanned: number;
  window: { days: number; recent: [string, string]; previous: [string, string] };
  decaying: DecayRow[];
  skipped: { noGscSite: number; tooNew: number; lowTraffic: number };
  sitesWithoutGsc: string[];
}

export function DecayPanel() {
  const [days, setDays] = useState(28);
  const [decline, setDecline] = useState(20);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<DecayResult | null>(null);
  // Per-post refresh state: busy, or the new run id once it kicks off.
  const [refreshing, setRefreshing] = useState<Record<string, boolean>>({});
  const [refreshed, setRefreshed] = useState<Record<string, string>>({});

  const refresh = async (runId: string) => {
    setRefreshing((r) => ({ ...r, [runId]: true }));
    setErr(null);
    try {
      const res = await fetch("/api/decay/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Refresh failed.");
      setRefreshed((r) => ({ ...r, [runId]: data.runId as string }));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Refresh failed.");
    } finally {
      setRefreshing((r) => ({ ...r, [runId]: false }));
    }
  };

  const scan = async () => {
    setLoading(true);
    setErr(null);
    try {
      const res = await fetch(`/api/decay?days=${days}&declinePct=${decline}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Scan failed.");
      setResult(data as DecayResult);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Scan failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-4">
        <label className="flex flex-col gap-1 text-[11px]" style={{ color: "var(--color-t3)" }}>
          Compare window (days)
          <select
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="rounded-[6px] border px-2 py-1 text-[12.5px]"
            style={{ borderColor: "var(--color-line)", background: "var(--color-surface)" }}
          >
            <option value={28}>28</option>
            <option value={30}>30</option>
            <option value={60}>60</option>
            <option value={90}>90</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[11px]" style={{ color: "var(--color-t3)" }}>
          Min decline (%)
          <select
            value={decline}
            onChange={(e) => setDecline(Number(e.target.value))}
            className="rounded-[6px] border px-2 py-1 text-[12.5px]"
            style={{ borderColor: "var(--color-line)", background: "var(--color-surface)" }}
          >
            <option value={10}>10</option>
            <option value={20}>20</option>
            <option value={30}>30</option>
            <option value={50}>50</option>
          </select>
        </label>
        <button
          onClick={scan}
          disabled={loading}
          className="btn-brass rounded-[6px] px-3 py-1.5 text-[12.5px] font-semibold disabled:opacity-50"
        >
          {loading ? "Scanning Search Console…" : "Scan for decay"}
        </button>
      </div>

      {err && (
        <p className="text-[12.5px]" style={{ color: "var(--color-coral)" }}>
          {err}
        </p>
      )}

      {result && !result.googleConnected && (
        <p
          className="rounded-[6px] border px-4 py-2.5 text-[12.5px]"
          style={{ borderColor: "var(--color-brass-dim)", color: "var(--color-brass)" }}
        >
          {result.message}{" "}
          <Link href="/settings" className="underline underline-offset-[3px]">
            Open Settings
          </Link>
        </p>
      )}

      {result && result.googleConnected && (
        <>
          <p className="text-[11.5px]" style={{ color: "var(--color-t3)" }}>
            Scanned {result.scanned} post(s). Recent {result.window.recent[0]} to {result.window.recent[1]} vs
            previous {result.window.previous[0]} to {result.window.previous[1]}.
            {result.sitesWithoutGsc.length > 0 && (
              <> No GSC property set for: {result.sitesWithoutGsc.join(", ")}.</>
            )}
          </p>

          {result.decaying.length === 0 ? (
            <p
              className="rounded-[6px] border px-4 py-3 text-[12.5px]"
              style={{ borderColor: "var(--color-line)", color: "var(--color-jade)" }}
            >
              No decaying posts found at a {decline}% threshold. Nothing to refresh right now.
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {result.decaying.map((r) => (
                <div
                  key={r.runId}
                  className="rounded-[8px] border p-3"
                  style={{ borderColor: "var(--color-line)", background: "var(--color-surface)" }}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <a
                        href={r.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[13px] font-medium hover:underline"
                      >
                        {r.title}
                      </a>
                      <div className="text-[10.5px]" style={{ color: "var(--color-t3)" }}>
                        {r.siteLabel}
                      </div>
                    </div>
                    <span
                      className="shrink-0 rounded-[5px] px-1.5 py-0.5 text-[11px] font-semibold"
                      style={{ color: "var(--color-coral)", background: "rgba(220,80,80,0.1)" }}
                    >
                      {r.clicksPct}% clicks
                    </span>
                  </div>

                  <div
                    className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[11px]"
                    style={{ color: "var(--color-t2)" }}
                  >
                    <span>
                      Clicks: {r.clicksBefore} → {r.clicksAfter}
                    </span>
                    <span>
                      Impressions: {r.impressionsBefore} → {r.impressionsAfter} ({r.impressionsPct}%)
                    </span>
                    <span>
                      Avg position: {r.positionBefore} → {r.positionAfter}
                    </span>
                  </div>

                  <p className="mt-2 text-[11.5px]" style={{ color: "var(--color-t3)" }}>
                    {r.recommendation}
                  </p>

                  <div className="mt-2 flex flex-wrap items-center gap-3 text-[11.5px]">
                    {refreshed[r.runId] ? (
                      <Link
                        href={`/history/${refreshed[r.runId]}`}
                        className="font-semibold"
                        style={{ color: "var(--color-jade)" }}
                      >
                        Refreshing — watch it →
                      </Link>
                    ) : (
                      <button
                        onClick={() => refresh(r.runId)}
                        disabled={refreshing[r.runId]}
                        title="Regenerate this article and update the same post in place (same URL)"
                        className="btn-brass rounded-[6px] px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
                      >
                        {refreshing[r.runId] ? "Starting…" : "Refresh this post"}
                      </button>
                    )}
                    <a
                      href={r.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: "var(--color-brass)" }}
                    >
                      View live →
                    </a>
                    <Link href={`/history/${r.runId}`} style={{ color: "var(--color-t3)" }}>
                      Open run →
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
