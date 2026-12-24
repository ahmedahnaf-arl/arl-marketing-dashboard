"use client";

import { useEffect, useState } from "react";
import type { ProductCompetitor } from "@/lib/types";

const SOURCE_LABEL: Record<string, string> = {
  manual: "Manual",
  discovered: "Discovered",
  kb: "KB",
};
const SOURCE_COLOR: Record<string, string> = {
  manual: "var(--color-brass)",
  discovered: "var(--color-jade)",
  kb: "var(--color-t3)",
};

/**
 * Per-product competitor list: web-discovered + KB-extracted + manual. Shown in
 * the Knowledge tab; feeds the content planner's GAP research.
 */
export function CompetitorEditor({ product }: { product: string }) {
  const [items, setItems] = useState<ProductCompetitor[]>([]);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [discovering, setDiscovering] = useState<"web" | "kb" | null>(null);
  const [region, setRegion] = useState("Bangladesh");
  const [msg, setMsg] = useState<string | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editUrl, setEditUrl] = useState("");

  const load = async (p: string) => {
    if (!p) {
      setItems([]);
      return;
    }
    const res = await fetch(`/api/knowledge/competitors?product=${encodeURIComponent(p)}`);
    if (res.ok) setItems((await res.json()).competitors ?? []);
  };
  useEffect(() => {
    void load(product);
  }, [product]);

  const add = async () => {
    if (!name.trim() || !product) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/knowledge/competitors", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ product, name: name.trim(), url: url.trim() || undefined }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not add");
      setItems(data.competitors ?? []);
      setName("");
      setUrl("");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Could not add");
    } finally {
      setBusy(false);
    }
  };

  const saveEdit = async () => {
    if (!editId) return;
    setBusy(true);
    try {
      const res = await fetch("/api/knowledge/competitors", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: editId, product, name: editName.trim(), url: editUrl.trim() }),
      });
      const data = await res.json();
      if (res.ok) setItems(data.competitors ?? []);
    } finally {
      setBusy(false);
      setEditId(null);
    }
  };

  const remove = async (id: string) => {
    setItems((xs) => xs.filter((x) => x.id !== id));
    await fetch(`/api/knowledge/competitors/${id}`, { method: "DELETE" });
  };

  const discover = async (mode: "web" | "kb") => {
    if (!product) return;
    setDiscovering(mode);
    setMsg(null);
    const beforeCount = items.length;
    try {
      const res = await fetch("/api/knowledge/competitors/discover", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ product, mode, region: mode === "web" ? region.trim() || undefined : undefined }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "Discovery failed");
      setItems(data.competitors ?? []);
      setMsg(
        mode === "kb"
          ? `Knowledge base has ${(data.competitors ?? []).filter((c: { source: string }) => c.source === "kb").length} named competitor(s).`
          : `Found ${(data.competitors ?? []).length} competitor(s).`,
      );
    } catch (e) {
      // A long web discovery can outlast the cluster proxy timeout; poll the list
      // so results appear without a reload.
      let grew = false;
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 4000));
        try {
          const res = await fetch(`/api/knowledge/competitors?product=${encodeURIComponent(product)}`);
          if (res.ok) {
            const list = (await res.json()).competitors ?? [];
            setItems(list);
            if (list.length > beforeCount) {
              grew = true;
              break;
            }
          }
        } catch {
          /* keep polling */
        }
      }
      setMsg(grew ? "Done." : e instanceof Error ? e.message : "Discovery failed — try again.");
    } finally {
      setDiscovering(null);
    }
  };

  return (
    <div className="rounded-[8px] border border-[var(--color-line)] px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="eyebrow">Competitors — {product || "select a product"}</span>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => discover("kb")}
            disabled={!!discovering || !product}
            className="btn-ghost rounded-[6px] px-3 py-1.5 text-[11px] disabled:opacity-50"
          >
            {discovering === "kb" ? "Reading KB…" : "＋ Discover via KB"}
          </button>
          <label className="flex items-center gap-1.5 text-[11px] text-[var(--color-t3)]">
            Region
            <input
              className="field !py-1 !w-[130px]"
              list="competitor-regions"
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              placeholder="Bangladesh"
            />
            <datalist id="competitor-regions">
              <option value="Bangladesh" />
              <option value="India" />
              <option value="Pakistan" />
              <option value="United States" />
              <option value="United Kingdom" />
              <option value="United Arab Emirates" />
              <option value="Saudi Arabia" />
              <option value="Singapore" />
              <option value="Malaysia" />
              <option value="Global" />
            </datalist>
          </label>
          <button
            onClick={() => discover("web")}
            disabled={!!discovering || !product}
            className="btn-ghost rounded-[6px] px-3 py-1.5 text-[11px] disabled:opacity-50"
          >
            {discovering === "web" ? "Discovering…" : "＋ Discover via web"}
          </button>
        </div>
      </div>

      {items.length > 0 && (
        <ul className="mt-2.5 flex flex-col gap-1">
          {items.map((c) => (
            <li key={c.id} className="flex items-center gap-2 text-[11.5px]">
              {editId === c.id ? (
                <>
                  <input
                    className="field !py-1 max-w-[180px]"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                  />
                  <input
                    className="field !py-1 flex-1"
                    value={editUrl}
                    onChange={(e) => setEditUrl(e.target.value)}
                    placeholder="https://…"
                  />
                  <button onClick={saveEdit} disabled={busy} className="text-[var(--color-jade)]">
                    Save
                  </button>
                  <button onClick={() => setEditId(null)} className="text-[var(--color-t3)]">
                    Cancel
                  </button>
                </>
              ) : (
                <>
                  <span
                    className="rounded-[4px] px-1.5 py-0.5 text-[9.5px] uppercase tracking-wide"
                    style={{
                      color: SOURCE_COLOR[c.source],
                      background: `color-mix(in srgb, ${SOURCE_COLOR[c.source]} 12%, transparent)`,
                    }}
                  >
                    {SOURCE_LABEL[c.source] ?? c.source}
                  </span>
                  <span className="font-medium text-[var(--color-t1)]">{c.name}</span>
                  {c.url && (
                    <a
                      href={c.url}
                      target="_blank"
                      rel="noreferrer"
                      className="truncate text-[var(--color-t3)] hover:text-[var(--color-brass)]"
                    >
                      {c.url}
                    </a>
                  )}
                  <span className="ml-auto flex items-center gap-2">
                    <button
                      onClick={() => {
                        setEditId(c.id);
                        setEditName(c.name);
                        setEditUrl(c.url ?? "");
                      }}
                      className="text-[var(--color-t3)] hover:text-[var(--color-t1)]"
                    >
                      Edit
                    </button>
                    <button
                      onClick={() => remove(c.id)}
                      className="text-[var(--color-t3)] hover:text-[var(--color-coral)]"
                    >
                      ×
                    </button>
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <input
          className="field !py-1 max-w-[180px]"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Competitor name"
          onKeyDown={(e) => e.key === "Enter" && add()}
        />
        <input
          className="field !py-1 flex-1"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://… (optional)"
          onKeyDown={(e) => e.key === "Enter" && add()}
        />
        <button
          onClick={add}
          disabled={busy || !name.trim() || !product}
          className="btn-ghost rounded-[6px] px-3 py-1.5 text-[11px] disabled:opacity-50"
        >
          Add
        </button>
      </div>
      {msg && <p className="mt-2 text-[11px] text-[var(--color-t3)]">{msg}</p>}
    </div>
  );
}
