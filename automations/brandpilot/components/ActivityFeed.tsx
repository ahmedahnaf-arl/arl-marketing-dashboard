"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ActivityEntry } from "@/lib/activity";

const CATEGORIES: { id: string; label: string }[] = [
  { id: "", label: "All" },
  { id: "publish", label: "Published" },
  { id: "autopilot", label: "Autopilot" },
  { id: "agent", label: "Agents" },
  { id: "run", label: "Runs" },
  { id: "schedule", label: "Schedules" },
  { id: "wordpress", label: "WordPress" },
  { id: "content-graph", label: "Link Health" },
  { id: "monitor", label: "Monitoring" },
  { id: "email", label: "Email" },
  { id: "settings", label: "Settings" },
];

const LEVEL_COLOR: Record<ActivityEntry["level"], string> = {
  info: "var(--color-t3)",
  success: "var(--color-jade)",
  warn: "var(--color-brass)",
  error: "var(--color-coral)",
};

const CATEGORY_LABEL = Object.fromEntries(CATEGORIES.map((c) => [c.id, c.label]));

const POLL_MS = 10_000;

export function ActivityFeed({
  initialEntries,
  initialNextBefore,
}: {
  initialEntries: ActivityEntry[];
  initialNextBefore?: string;
}) {
  const [entries, setEntries] = useState(initialEntries);
  const [nextBefore, setNextBefore] = useState(initialNextBefore);
  const [category, setCategory] = useState("");
  const [problemsOnly, setProblemsOnly] = useState(false);
  const [q, setQ] = useState("");
  const [live, setLive] = useState(true);
  const [loading, setLoading] = useState(false);
  const [freshIds, setFreshIds] = useState<Set<string>>(new Set());
  const firstLoad = useRef(true);

  const buildUrl = useCallback(
    (before?: string) => {
      const p = new URLSearchParams({ limit: "100" });
      if (category) p.set("category", category);
      if (problemsOnly) p.set("level", "problems");
      if (q.trim()) p.set("q", q.trim());
      if (before) p.set("before", before);
      return `/api/activity?${p.toString()}`;
    },
    [category, problemsOnly, q],
  );

  // Reload the first page whenever a filter changes (debounced for typing).
  useEffect(() => {
    if (firstLoad.current) {
      firstLoad.current = false;
      return;
    }
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(buildUrl());
        if (res.ok) {
          const data = (await res.json()) as { entries: ActivityEntry[]; nextBefore?: string };
          setEntries(data.entries);
          setNextBefore(data.nextBefore);
          setFreshIds(new Set());
        }
      } finally {
        setLoading(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [buildUrl]);

  // Live mode: poll the first page and prepend anything new.
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(async () => {
      if (document.hidden) return;
      try {
        const res = await fetch(buildUrl());
        if (!res.ok) return;
        const data = (await res.json()) as { entries: ActivityEntry[] };
        setEntries((current) => {
          const known = new Set(current.map((e) => e.id));
          const incoming = data.entries.filter((e) => !known.has(e.id));
          if (!incoming.length) return current;
          setFreshIds(new Set(incoming.map((e) => e.id)));
          return [...incoming, ...current];
        });
      } catch {
        /* next poll will try again */
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [live, buildUrl]);

  const loadMore = async () => {
    if (!nextBefore) return;
    setLoading(true);
    try {
      const res = await fetch(buildUrl(nextBefore));
      if (res.ok) {
        const data = (await res.json()) as { entries: ActivityEntry[]; nextBefore?: string };
        setEntries((current) => [...current, ...data.entries]);
        setNextBefore(data.nextBefore);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[14px] font-medium tracking-[-0.01em]">Activity</h2>
          <p className="mt-0.5 text-[11.5px] text-[var(--color-t3)]">
            Newest first · kept for 90 days
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <input
            className="field w-[220px] !py-1.5 text-[12px]"
            placeholder="Search messages or titles…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <label className="flex cursor-pointer items-center gap-2 text-[12px] text-[var(--color-t2)]">
            <input
              type="checkbox"
              checked={problemsOnly}
              onChange={(e) => setProblemsOnly(e.target.checked)}
              className="h-3.5 w-3.5 accent-[var(--color-coral)]"
            />
            Errors &amp; warnings only
          </label>
          <button
            type="button"
            onClick={() => setLive((v) => !v)}
            className="btn-ghost flex items-center gap-2 rounded-[6px] px-3 py-1.5 text-[12px]"
            title={live ? "Pause live updates" : "Resume live updates"}
          >
            <span className="relative flex h-2 w-2">
              {live && (
                <span
                  className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-60"
                  style={{ background: "var(--color-jade)" }}
                />
              )}
              <span
                className="relative inline-flex h-2 w-2 rounded-full"
                style={{ background: live ? "var(--color-jade)" : "var(--color-line2)" }}
              />
            </span>
            {live ? "Live" : "Paused"}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {CATEGORIES.map((c) => (
          <button
            key={c.id || "all"}
            type="button"
            onClick={() => setCategory(c.id)}
            className="rounded-[6px] border px-2.5 py-1 text-[11.5px] transition-colors"
            style={{
              borderColor: c.id === category ? "var(--color-brass-dim)" : "var(--color-line)",
              color: c.id === category ? "var(--color-brass)" : "var(--color-t2)",
              background:
                c.id === category
                  ? "color-mix(in srgb, var(--color-brass) 8%, transparent)"
                  : "transparent",
            }}
          >
            {c.label}
          </button>
        ))}
      </div>

      <div className="glass edge-lit">
        {entries.length === 0 ? (
          <p className="px-6 py-10 text-center text-[12.5px] text-[var(--color-t3)]">
            {loading ? "Loading…" : "Nothing logged for this filter yet."}
          </p>
        ) : (
          <ul className="scroll-thin max-h-[720px] overflow-y-auto">
            {entries.map((e) => (
              <li
                key={e.id}
                className="grid grid-cols-[auto_1fr] gap-x-3 border-b border-[var(--color-line)] px-5 py-3 transition-colors last:border-0 hover:bg-[var(--color-s2)] sm:grid-cols-[132px_auto_1fr]"
                style={
                  freshIds.has(e.id)
                    ? { background: "color-mix(in srgb, var(--color-jade) 6%, transparent)" }
                    : undefined
                }
              >
                <time
                  className="tnum col-span-2 whitespace-nowrap text-[11.5px] text-[var(--color-t3)] sm:col-span-1 sm:pt-[1px]"
                  dateTime={e.at}
                  title={new Date(e.at).toLocaleString()}
                >
                  {new Date(e.at).toLocaleString("en-GB", {
                    day: "2-digit",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                    second: "2-digit",
                  })}
                </time>
                <span className="flex items-start gap-2 pt-[5px] sm:pt-[5px]">
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ background: LEVEL_COLOR[e.level] }}
                    title={e.level}
                  />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <span
                      className="eyebrow shrink-0"
                      style={{
                        letterSpacing: "0.08em",
                        color: e.category === "publish" ? "var(--color-jade)" : undefined,
                      }}
                    >
                      {CATEGORY_LABEL[e.category] ?? e.category}
                    </span>
                    <span
                      className="break-words text-[12.5px]"
                      style={{
                        color:
                          e.level === "error"
                            ? "var(--color-coral)"
                            : e.level === "success"
                              ? "var(--color-t1)"
                              : "var(--color-t2)",
                      }}
                    >
                      {e.message}
                    </span>
                  </div>
                  {(e.runId || e.link) && (
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px]">
                      {e.runId && (
                        <Link
                          href={`/history/${e.runId}`}
                          className="max-w-[420px] truncate text-[var(--color-t3)] hover:text-[var(--color-brass)]"
                        >
                          ↳ {String(e.meta?.title || e.runId)}
                        </Link>
                      )}
                      {e.link && (
                        <a
                          href={e.link}
                          target="_blank"
                          rel="noreferrer"
                          className="max-w-[460px] truncate text-[var(--color-jade)] hover:underline"
                          title={e.link}
                        >
                          {e.link.replace(/^https?:\/\//, "")} ↗
                        </a>
                      )}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {nextBefore && (
        <button
          type="button"
          onClick={loadMore}
          disabled={loading}
          className="btn-ghost self-center rounded-[6px] px-4 py-1.5 text-[12px] disabled:opacity-50"
        >
          {loading ? "Loading…" : "Load older"}
        </button>
      )}
    </section>
  );
}
