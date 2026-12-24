"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GraphMeta } from "@/lib/types";

type Site = { id: string; label: string };

export function ContentGraphDashboard({
  sites,
  hasOpenAI,
}: {
  sites: Site[];
  hasOpenAI: boolean;
}) {
  const [siteId, setSiteId] = useState(sites[0]?.id ?? "");
  const [meta, setMeta] = useState<GraphMeta | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const syncing = (meta?.status ?? "").startsWith("syncing");
  const errored = (meta?.status ?? "").startsWith("error");

  const load = useCallback(async () => {
    if (!siteId) return;
    try {
      const res = await fetch(`/api/content-graph?siteId=${encodeURIComponent(siteId)}`);
      if (res.ok) setMeta(await res.json());
    } catch {
      /* keep last */
    }
  }, [siteId]);

  useEffect(() => {
    setMeta(null);
    void load();
  }, [siteId, load]);

  // Poll while a sync is running.
  useEffect(() => {
    if (syncing && !pollRef.current) {
      pollRef.current = setInterval(load, 4000);
    }
    if (!syncing && pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
    return () => {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, [syncing, load]);

  const sync = async () => {
    setLoading(true);
    setErr(null);
    try {
      const res = await fetch("/api/content-graph/sync", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ siteId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not start sync");
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Sync failed");
    } finally {
      setLoading(false);
    }
  };

  const h = meta?.health;

  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-wrap items-center justify-between gap-3 glass edge-lit px-6 py-4">
        <div className="flex items-center gap-3">
          {sites.length > 1 && (
            <select
              className="field"
              value={siteId}
              onChange={(e) => setSiteId(e.target.value)}
            >
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          )}
          <div className="text-[11.5px] text-[var(--color-t3)]">
            {meta?.lastSyncedAt ? (
              <>Last synced {new Date(meta.lastSyncedAt).toLocaleString()}</>
            ) : (
              <>Never synced</>
            )}
            {meta?.pageCount ? <> · {meta.pageCount} pages indexed</> : null}
          </div>
        </div>
        <button
          onClick={sync}
          disabled={loading || syncing}
          className="btn-brass rounded-[8px] px-4 py-2 text-[12.5px] font-semibold disabled:opacity-50"
        >
          {syncing ? "Syncing…" : loading ? "Starting…" : "Sync now"}
        </button>
      </section>

      {err && (
        <p className="text-[12px]" style={{ color: "var(--color-coral)" }}>
          {err}
        </p>
      )}
      {errored && (
        <p className="text-[12px]" style={{ color: "var(--color-coral)" }}>
          {meta?.status}
        </p>
      )}
      {syncing && (
        <p className="text-[12px] text-[var(--color-brass)]">
          Crawling the site and computing the graph… this can take a minute.
        </p>
      )}

      {!hasOpenAI && (
        <p className="text-[11.5px] text-[var(--color-t3)]">
          No OpenAI key set — the graph still maps links and health, but semantic
          embeddings (better reverse-link matching) are off. Add an OpenAI key in
          Settings to enable them.
        </p>
      )}

      {h && (
        <>
          <div className="grid grid-cols-2 overflow-hidden glass edge-lit sm:grid-cols-4">
            <Stat label="Posts" value={String(h.postCount)} />
            <Stat
              label="Orphan posts"
              value={String(h.orphans.length)}
              color={h.orphans.length ? "var(--color-coral)" : "var(--color-jade)"}
            />
            <Stat label="Avg inbound / post" value={String(h.avgInboundPerPost)} mono />
            <Stat
              label="Embeddings"
              value={h.hasEmbeddings ? "on" : "off"}
              color={h.hasEmbeddings ? "var(--color-jade)" : undefined}
            />
          </div>

          <HealthList
            title="Orphan posts (no internal links pointing in)"
            empty="No orphan posts — every post has at least one internal link."
            items={h.orphans.map((o) => ({
              key: o.url,
              main: o.title || o.url,
              href: o.url,
            }))}
          />

          <HealthList
            title="Money/feature pages with weak internal support (< 2 inbound)"
            empty="No weak money pages found."
            items={h.weakMoneyPages.map((p) => ({
              key: p.url,
              main: p.title || p.url,
              href: p.url,
              sub: `${p.inbound} inbound`,
            }))}
          />

          <HealthList
            title="Broken internal links (target no longer exists)"
            empty="No broken internal links found."
            items={h.brokenInternalLinks.map((b, i) => ({
              key: `${b.source}-${i}`,
              main: `“${b.anchor}” → ${b.url}`,
              href: b.source,
              sub: `from ${b.sourceTitle || b.source}`,
            }))}
          />

          <HealthList
            title="Over-used anchors (same anchor → same URL on 3+ pages)"
            empty="No anchor over-optimization detected."
            items={h.overOptimizedAnchors.map((a, i) => ({
              key: `${a.anchor}-${i}`,
              main: `“${a.anchor}” → ${a.url}`,
              sub: `${a.count}×`,
            }))}
          />
        </>
      )}

      {!h && !syncing && (
        <p className="text-[12.5px] text-[var(--color-t3)]">
          No graph yet for this site. Click <strong>Sync now</strong> to build it.
        </p>
      )}
    </div>
  );
}

function HealthList({
  title,
  empty,
  items,
}: {
  title: string;
  empty: string;
  items: { key: string; main: string; href?: string; sub?: string }[];
}) {
  return (
    <section className="glass edge-lit overflow-hidden">
      <header className="flex items-center justify-between border-b border-[var(--color-line)] px-5 py-3.5">
        <p className="eyebrow">{title}</p>
        <span className="eyebrow" style={{ color: "var(--color-t2)" }}>
          {items.length}
        </span>
      </header>
      {items.length === 0 ? (
        <p className="px-5 py-3 text-[12px]" style={{ color: "var(--color-jade)" }}>
          {empty}
        </p>
      ) : (
        <ul className="divide-y divide-[var(--color-line)]">
          {items.slice(0, 50).map((it) => (
            <li key={it.key} className="flex items-center justify-between gap-4 px-5 py-2.5">
              <span className="min-w-0 truncate text-[12.5px] text-[var(--color-t2)]">
                {it.href ? (
                  <a
                    href={it.href}
                    target="_blank"
                    rel="noreferrer"
                    className="transition-colors hover:text-[var(--color-brass)]"
                  >
                    {it.main}
                  </a>
                ) : (
                  it.main
                )}
              </span>
              {it.sub && (
                <span className="shrink-0 text-[11px] text-[var(--color-t3)]">{it.sub}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Stat({
  label,
  value,
  color,
  mono,
}: {
  label: string;
  value: string;
  color?: string;
  mono?: boolean;
}) {
  return (
    <div className="border-r border-[var(--color-line)] px-5 py-4 last:border-r-0">
      <dt className="eyebrow">{label}</dt>
      <dd
        className={`mt-1 text-[15px] ${mono ? "tnum font-[family-name:var(--font-mono)]" : ""}`}
        style={{ color: color ?? "var(--color-t1)" }}
      >
        {value}
      </dd>
    </div>
  );
}
