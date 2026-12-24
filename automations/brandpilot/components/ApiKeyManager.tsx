"use client";

import { useCallback, useEffect, useState } from "react";

interface ApiKeyInfo {
  id: string;
  label: string | null;
  createdAt: string;
  lastUsedAt: string | null;
}

export function ApiKeyManager() {
  const [keys, setKeys] = useState<ApiKeyInfo[]>([]);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [freshToken, setFreshToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/apikeys");
      if (res.ok) setKeys((await res.json()).keys ?? []);
    } catch {
      /* leave as-is */
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setFreshToken(null);
    try {
      const res = await fetch("/api/apikeys", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ label }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Key তৈরি হয়নি।");
      setFreshToken(body.token);
      setLabel("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "অজানা error");
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (k: ApiKeyInfo) => {
    if (!confirm(`Key "${k.label || k.id}" revoke করবেন? এটা যে MCP/client ব্যবহার করছে তা আর কাজ করবে না।`))
      return;
    setError(null);
    try {
      const res = await fetch("/api/apikeys", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: k.id }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? "Revoke হয়নি।");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "অজানা error");
    }
  };

  const copy = async () => {
    if (!freshToken) return;
    await navigator.clipboard.writeText(freshToken);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  return (
    <div className="flex flex-col gap-4">
      {freshToken && (
        <div
          className="flex flex-col gap-2 rounded-[6px] border px-3.5 py-3"
          style={{
            borderColor: "color-mix(in srgb, var(--color-brass) 40%, transparent)",
            background: "color-mix(in srgb, var(--color-brass) 8%, transparent)",
          }}
        >
          <p className="eyebrow" style={{ color: "var(--color-brass)" }}>
            নতুন key — এখনই কপি করুন (আর দেখানো হবে না)
          </p>
          <div className="flex items-center gap-2">
            <code className="scroll-thin flex-1 overflow-x-auto rounded-[4px] bg-[var(--color-bg)] px-2.5 py-1.5 font-[family-name:var(--font-mono)] text-[12px] text-[var(--color-t1)]">
              {freshToken}
            </code>
            <button
              onClick={copy}
              className="btn-ghost shrink-0 rounded-[6px] px-3 py-1.5 text-[11.5px]"
            >
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-2">
        {keys.map((k) => (
          <div
            key={k.id}
            className="glass-flat flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5"
          >
            <span className="text-[13px] text-[var(--color-t1)]">
              {k.label || "(no label)"}
            </span>
            <span className="tnum text-[11px] text-[var(--color-t3)]">
              created {new Date(k.createdAt).toLocaleDateString()}
            </span>
            <span className="text-[11px] text-[var(--color-t3)]">
              {k.lastUsedAt
                ? `last used ${new Date(k.lastUsedAt).toLocaleDateString()}`
                : "never used"}
            </span>
            <button
              onClick={() => revoke(k)}
              className="btn-ghost ml-auto rounded-[5px] px-2.5 py-1 text-[11.5px]"
              style={{ color: "var(--color-coral)" }}
            >
              Revoke
            </button>
          </div>
        ))}
        {keys.length === 0 && (
          <p className="text-[12px] text-[var(--color-t3)]">
            এখনো কোনো API key নেই।
          </p>
        )}
      </div>

      <form
        onSubmit={create}
        className="flex items-end gap-3 border-t border-[var(--color-line)] pt-4"
      >
        <label className="flex flex-1 flex-col gap-1.5">
          <span className="text-[11px] text-[var(--color-t3)]">
            Label (e.g. "Claude Desktop")
          </span>
          <input
            className="field"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="optional"
            autoComplete="off"
          />
        </label>
        <button
          type="submit"
          disabled={busy}
          className="btn-ghost rounded-[6px] px-3.5 py-2 text-[12px] disabled:opacity-40"
        >
          {busy ? "Creating…" : "+ Generate key"}
        </button>
      </form>

      {error && (
        <p className="text-[12px]" style={{ color: "var(--color-coral)" }}>
          {error}
        </p>
      )}
    </div>
  );
}
