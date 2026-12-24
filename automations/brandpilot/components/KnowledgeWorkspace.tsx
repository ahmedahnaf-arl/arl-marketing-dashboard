"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { Markdown } from "./Markdown";
import { GitSourcePanel } from "./GitSourcePanel";
import type { ContentLanguage, KnowledgeProductStat } from "@/lib/types";

interface Summary {
  unitCount: number;
  sourceName?: string;
  uploadedAt?: string;
  embedded: boolean;
  products: KnowledgeProductStat[];
  sourceCounts?: { zip: number; gitlab: number; github: number };
}

type Picker = { id: string; name: string };

const OUTPUTS: { id: "blog" | "creative-copy" | "caption"; label: string; hint: string }[] = [
  { id: "blog", label: "Blog article", hint: "Long-form post" },
  { id: "creative-copy", label: "Creative copy", hint: "On-image / ad copy" },
  { id: "caption", label: "Social caption", hint: "Hook → CTA" },
];

const LANGS: ContentLanguage[] = ["English", "Bangla", "Banglish"];
const INTENTS = ["informational", "commercial", "navigational", "transactional"] as const;
const LENGTHS = [
  { label: "Auto", words: 0 },
  { label: "Short (~700)", words: 700 },
  { label: "Medium (~1200)", words: 1200 },
  { label: "Long (~2000)", words: 2000 },
];

interface GitlabSource {
  repoUrl: string;
  branch: string;
  subdir: string;
  autoSync: boolean;
  tokenSet: boolean;
  lastSyncedAt?: string;
}

export function KnowledgeWorkspace({
  initialSummary,
  brandProfiles,
  wordpressSites,
  hasOpenAiKey,
  gitlab,
  github,
}: {
  initialSummary: Summary;
  brandProfiles: Picker[];
  wordpressSites: Picker[];
  hasOpenAiKey: boolean;
  gitlab: GitlabSource | null;
  github: GitlabSource | null;
}) {
  const [summary, setSummary] = useState<Summary>(initialSummary);
  const [uploading, setUploading] = useState(false);
  const [uploadMsg, setUploadMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Source drill-down: click a source badge to list its units (which came from where).
  const [openSource, setOpenSource] = useState<"zip" | "gitlab" | "github" | null>(null);
  const [sourceUnits, setSourceUnits] = useState<
    { id: string; title: string; product?: string; path: string }[]
  >([]);
  const openSourceList = async (key: "zip" | "gitlab" | "github") => {
    if (openSource === key) {
      setOpenSource(null);
      return;
    }
    setOpenSource(key);
    setSourceUnits([]);
    const res = await fetch(`/api/knowledge/units?source=${key}`);
    if (res.ok) setSourceUnits((await res.json()).units ?? []);
  };
  const SOURCE_LABEL = { zip: "Uploaded zip", gitlab: "GitLab", github: "GitHub" } as const;
  const removeSource = async (key: "zip" | "gitlab" | "github") => {
    const n = summary.sourceCounts?.[key] ?? 0;
    if (!confirm(`Remove all ${n} units from ${SOURCE_LABEL[key]}? The other sources stay.`)) return;
    const res = await fetch(`/api/knowledge/units?source=${key}`, { method: "DELETE" });
    if (res.ok) {
      const data = await res.json();
      if (data.summary) applySummary(data.summary);
      setOpenSource(null);
      setSourceUnits([]);
    }
  };

  // Applied when a git source finishes a background pull (updates counts/chips).
  const applySummary = (s: unknown) => {
    const data = s as Summary;
    setSummary(data);
    if (data.products?.[0]) setProduct((p) => p || data.products[0].product);
  };

  const [product, setProduct] = useState(initialSummary.products[0]?.product ?? "");
  const [outputs, setOutputs] = useState<Set<string>>(new Set(["blog"]));
  const [angle, setAngle] = useState("");
  const [language, setLanguage] = useState<ContentLanguage>("English");
  const [brandId, setBrandId] = useState(brandProfiles[0]?.id ?? "");
  const [intent, setIntent] = useState<string>("informational");
  const [keyword, setKeyword] = useState("");
  const [lengthWords, setLengthWords] = useState(0);
  const [webResearch, setWebResearch] = useState(false);
  const [siteId, setSiteId] = useState(wordpressSites[0]?.id ?? "");

  const [generating, setGenerating] = useState(false);
  const [result, setResult] = useState<{ runId: string; deliverable: string } | null>(null);
  const [genErr, setGenErr] = useState<string | null>(null);

  const refreshSummary = async () => {
    const res = await fetch("/api/knowledge");
    if (res.ok) {
      const s = (await res.json()) as Summary;
      setSummary(s);
      if (!product && s.products[0]) setProduct(s.products[0].product);
    }
  };

  const upload = async (file: File) => {
    setUploading(true);
    setUploadMsg(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/knowledge/upload", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Upload failed");
      setUploadMsg({
        ok: true,
        text: `Ingested ${data.units} units across ${data.products.length} products${data.embedded ? " (semantic search on)" : " (no OpenAI key → keyword matching)"}.`,
      });
      await refreshSummary();
      if (data.products?.[0]) setProduct(data.products[0].product);
    } catch (e) {
      setUploadMsg({ ok: false, text: e instanceof Error ? e.message : "Upload failed" });
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const clearAll = async () => {
    if (!confirm("Delete the entire knowledge base? You can re-upload anytime.")) return;
    await fetch("/api/knowledge", { method: "DELETE" });
    setUploadMsg(null);
    setResult(null);
    await refreshSummary();
  };

  const toggleOutput = (id: string) =>
    setOutputs((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // A long generation can outlast the cluster proxy timeout, so the POST response
  // may never arrive even though the run finishes and is saved. Poll the runs
  // list for the newly-completed custom run so the result shows without a reload.
  const pollForNewRun = async (beforeIds: Set<string>): Promise<{ id: string } | null> => {
    for (let i = 0; i < 75; i++) {
      await new Promise((r) => setTimeout(r, 4000));
      try {
        const res = await fetch("/api/runs");
        if (res.ok) {
          const list: { id: string; status: string; brief?: { track?: string } }[] =
            await res.json();
          const fresh = list.find(
            (x) => !beforeIds.has(x.id) && x.brief?.track === "custom" && x.status === "completed",
          );
          if (fresh) return fresh;
        }
      } catch {
        /* keep polling */
      }
    }
    return null;
  };

  const generate = async () => {
    setGenerating(true);
    setGenErr(null);
    setResult(null);
    // Snapshot existing run ids so we can detect the new one if the POST is cut.
    const beforeIds = new Set<string>();
    try {
      const r = await fetch("/api/runs");
      if (r.ok) for (const x of (await r.json()) as { id: string }[]) beforeIds.add(x.id);
    } catch {
      /* ignore */
    }
    try {
      const res = await fetch("/api/knowledge/generate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          product,
          outputs: [...outputs],
          angle: angle.trim() || undefined,
          contentLanguage: language,
          brandProfileId: brandId || undefined,
          intent,
          keyword: keyword.trim() || undefined,
          wordCount: lengthWords || undefined,
          webResearch,
          wordpressSiteId: siteId || undefined,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "Generation failed");
      setResult({ runId: data.runId, deliverable: data.deliverable });
    } catch (e) {
      const fresh = await pollForNewRun(beforeIds);
      if (fresh) setResult({ runId: fresh.id, deliverable: "" });
      else setGenErr(e instanceof Error ? e.message : "Generation failed");
    } finally {
      setGenerating(false);
    }
  };

  const hasKb = summary.unitCount > 0;

  return (
    <div className="flex flex-col gap-5">
      {/* ── KB status + upload ─────────────────────────────────────── */}
      <section className="flex flex-col gap-4 glass edge-lit px-6 py-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[14px] font-medium tracking-[-0.01em]">Your knowledge base</h2>
            {hasKb ? (
              <p className="mt-1 text-[12px] text-[var(--color-t2)]">
                {summary.unitCount} units · {summary.products.length} products
                {summary.sourceName ? ` · ${summary.sourceName}` : ""}
                {summary.uploadedAt
                  ? ` · uploaded ${new Date(summary.uploadedAt).toLocaleString()}`
                  : ""}
                {" · "}
                {summary.embedded ? "semantic search on" : "keyword matching"}
              </p>
            ) : null}
            {hasKb && summary.sourceCounts && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {(
                  [
                    ["zip", "Uploaded zip", "var(--color-brass)"],
                    ["gitlab", "GitLab", "var(--color-jade)"],
                    ["github", "GitHub", "var(--color-t2)"],
                  ] as const
                ).map(([key, label, color]) => {
                  const n = summary.sourceCounts?.[key] ?? 0;
                  if (!n) return null;
                  const active = openSource === key;
                  return (
                    <button
                      key={key}
                      onClick={() => openSourceList(key)}
                      title="Click to see which units come from this source"
                      className="rounded-[4px] px-1.5 py-0.5 text-[10.5px] transition hover:brightness-95"
                      style={{
                        color,
                        background: `color-mix(in srgb, ${color} ${active ? 22 : 12}%, transparent)`,
                        outline: active ? `1px solid ${color}` : "none",
                      }}
                    >
                      {n} from {label} {active ? "▾" : "›"}
                    </button>
                  );
                })}
              </div>
            )}
            {openSource && (
              <div className="mt-2 rounded-[6px] border border-[var(--color-line)]">
                <div className="flex items-center justify-between border-b border-[var(--color-line)] px-2.5 py-1.5">
                  <span className="text-[10.5px] text-[var(--color-t3)]">
                    {(summary.sourceCounts?.[openSource] ?? 0)} units from {SOURCE_LABEL[openSource]}
                  </span>
                  <button
                    onClick={() => removeSource(openSource)}
                    className="text-[10.5px] text-[var(--color-t3)] hover:text-[var(--color-coral)]"
                  >
                    Remove all from {SOURCE_LABEL[openSource]}
                  </button>
                </div>
                <div className="scroll-thin max-h-[220px] overflow-y-auto p-2.5">
                {sourceUnits.length ? (
                  <ul className="flex flex-col gap-0.5">
                    {sourceUnits.map((u) => (
                      <li key={u.id} className="flex items-baseline gap-2 text-[11px]">
                        <span className="truncate text-[var(--color-t1)]">{u.title}</span>
                        {u.product && (
                          <span className="shrink-0 text-[10px] text-[var(--color-t3)]">
                            · {u.product}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[11px] text-[var(--color-t3)]">Loading…</p>
                )}
                </div>
              </div>
            )}
            {!hasKb && (
              <p className="mt-1 text-[12px] text-[var(--color-t3)]">
                No knowledge base yet. Zip your knowledge folder and upload it.
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept=".zip"
              className="hidden"
              onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
            />
            <button
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
              className="btn-brass rounded-[7px] px-4 py-2 text-[12px] font-semibold disabled:opacity-50"
            >
              {uploading ? "Ingesting…" : hasKb ? "Re-upload zip" : "Upload zip"}
            </button>
            {hasKb && (
              <button
                onClick={clearAll}
                className="btn-ghost rounded-[7px] px-3 py-2 text-[12px] text-[var(--color-coral)]"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {!hasOpenAiKey && (
          <p className="text-[11px] text-[var(--color-t3)]">
            Tip: add an OpenAI key in Settings to turn on semantic selection — it picks the
            most relevant units per topic instead of keyword matching.
          </p>
        )}

        {uploadMsg && (
          <p
            className="rounded-[5px] border px-3 py-2 text-[11.5px]"
            style={{
              borderColor: uploadMsg.ok
                ? "color-mix(in srgb, var(--color-jade) 35%, transparent)"
                : "color-mix(in srgb, var(--color-coral) 35%, transparent)",
              color: uploadMsg.ok ? "var(--color-jade)" : "var(--color-coral)",
            }}
          >
            {uploadMsg.text}
          </p>
        )}

        {hasKb && (
          <div className="flex flex-wrap gap-1.5">
            {summary.products.map((p) => (
              <button
                key={p.product}
                onClick={() => setProduct(p.product)}
                className="rounded-[6px] border px-2.5 py-1 text-[11.5px] transition-colors"
                style={{
                  borderColor:
                    p.product === product ? "var(--color-brass-dim)" : "var(--color-line)",
                  color: p.product === product ? "var(--color-brass)" : "var(--color-t2)",
                  background:
                    p.product === product
                      ? "color-mix(in srgb, var(--color-brass) 8%, transparent)"
                      : "transparent",
                }}
              >
                {p.product} <span className="text-[var(--color-t3)]">· {p.units}</span>
              </button>
            ))}
          </div>
        )}

        {/* Git sources — GitLab and GitHub coexist with the uploaded zip. */}
        <GitSourcePanel provider="gitlab" initial={gitlab} onSummary={applySummary} />
        <GitSourcePanel provider="github" initial={github} onSummary={applySummary} />
      </section>

      {/* ── Create from KB ─────────────────────────────────────────── */}
      {hasKb && (
        <section className="flex flex-col gap-4 glass edge-lit px-6 py-5">
          <div>
            <h2 className="text-[14px] font-medium tracking-[-0.01em]">Create from knowledge</h2>
            <p className="mt-1 text-[11.5px] text-[var(--color-t3)]">
              Pick a product and what to make. No brief — it&apos;s written from that
              product&apos;s knowledge.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="eyebrow mb-1.5 block">Product</span>
              <select
                className="field"
                value={product}
                onChange={(e) => setProduct(e.target.value)}
              >
                {summary.products.map((p) => (
                  <option key={p.product} value={p.product}>
                    {p.product} ({p.units} units)
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="eyebrow mb-1.5 block">Content language</span>
              <select
                className="field"
                value={language}
                onChange={(e) => setLanguage(e.target.value as ContentLanguage)}
              >
                {LANGS.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="eyebrow mb-1.5 block">Search intent</span>
              <select className="field" value={intent} onChange={(e) => setIntent(e.target.value)}>
                {INTENTS.map((i) => (
                  <option key={i} value={i}>
                    {i}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="eyebrow mb-1.5 block">Length</span>
              <select
                className="field"
                value={lengthWords}
                onChange={(e) => setLengthWords(Number(e.target.value))}
              >
                {LENGTHS.map((l) => (
                  <option key={l.words} value={l.words}>
                    {l.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="block">
            <span className="eyebrow mb-1.5 block">Target keyword (optional)</span>
            <input
              className="field"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder='e.g. "vat automation software"'
            />
          </label>

          <div className="flex flex-wrap items-center gap-5">
            <label className="flex cursor-pointer items-center gap-2 text-[12px] text-[var(--color-t2)]">
              <input
                type="checkbox"
                checked={webResearch}
                onChange={(e) => setWebResearch(e.target.checked)}
                className="h-3.5 w-3.5 accent-[var(--color-brass)]"
              />
              Web research (authoritative external links)
            </label>
            {wordpressSites.length > 0 && (
              <label className="flex items-center gap-2 text-[12px] text-[var(--color-t2)]">
                <span className="eyebrow">Internal links from</span>
                <select
                  className="field !py-1.5"
                  value={siteId}
                  onChange={(e) => setSiteId(e.target.value)}
                >
                  <option value="">— none —</option>
                  {wordpressSites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          <div>
            <span className="eyebrow mb-1.5 block">Output</span>
            <div className="flex flex-wrap gap-2">
              {OUTPUTS.map((o) => {
                const on = outputs.has(o.id);
                return (
                  <button
                    key={o.id}
                    onClick={() => toggleOutput(o.id)}
                    className="rounded-[7px] border px-3 py-2 text-left text-[12px] transition-colors"
                    style={{
                      borderColor: on ? "var(--color-brass-dim)" : "var(--color-line)",
                      background: on
                        ? "color-mix(in srgb, var(--color-brass) 8%, transparent)"
                        : "transparent",
                    }}
                  >
                    <span
                      style={{ color: on ? "var(--color-brass)" : "var(--color-t1)" }}
                      className="font-medium"
                    >
                      {o.label}
                    </span>
                    <span className="ml-1.5 text-[var(--color-t3)]">{o.hint}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <label className="block">
            <span className="eyebrow mb-1.5 block">Angle / focus (optional)</span>
            <input
              className="field"
              value={angle}
              onChange={(e) => setAngle(e.target.value)}
              placeholder='e.g. "for RMG factories", "field-force tracking", a keyword…'
            />
          </label>

          {brandProfiles.length > 1 && (
            <label className="block">
              <span className="eyebrow mb-1.5 block">Brand voice (optional)</span>
              <select
                className="field"
                value={brandId}
                onChange={(e) => setBrandId(e.target.value)}
              >
                {brandProfiles.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={generate}
              disabled={generating || !product || outputs.size === 0}
              className="btn-brass rounded-[7px] px-5 py-2.5 text-[12.5px] font-semibold disabled:opacity-50"
            >
              {generating ? "Writing… (may take a minute)" : "Generate"}
            </button>
            <span className="text-[11px] text-[var(--color-t3)]">
              Written from {product || "the product"}&apos;s knowledge, published-safe.
            </span>
          </div>

          {genErr && (
            <p
              className="rounded-[5px] border px-3 py-2 text-[11.5px]"
              style={{
                borderColor: "color-mix(in srgb, var(--color-coral) 35%, transparent)",
                color: "var(--color-coral)",
              }}
            >
              {genErr}
            </p>
          )}
        </section>
      )}

      {/* ── Result ─────────────────────────────────────────────────── */}
      {result && (
        <section className="flex flex-col gap-4 glass edge-lit px-6 py-5">
          <div className="flex items-center justify-between">
            <h2 className="text-[14px] font-medium tracking-[-0.01em]">Result</h2>
            <Link
              href={`/history/${result.runId}`}
              className="text-[11.5px] text-[var(--color-t2)] hover:text-[var(--color-brass)]"
            >
              Open full run →
            </Link>
          </div>
          <div className="scroll-thin max-h-[600px] overflow-auto rounded-[6px] border border-[var(--color-line)] px-5 py-4">
            {result.deliverable ? (
              <Markdown text={result.deliverable} />
            ) : (
              <p className="text-[12.5px] text-[var(--color-t3)]">
                ✓ Ready — this took a while, so open the full run to read it.
              </p>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
