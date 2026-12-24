"use client";

import { useState } from "react";

export interface GitSourceInit {
  repoUrl: string;
  branch?: string;
  subdir?: string;
  autoSync?: boolean;
  tokenSet?: boolean;
  lastSyncedAt?: string;
}

const CONFIG = {
  gitlab: {
    label: "GitLab",
    endpoint: "/api/knowledge/gitlab",
    statusField: "git" as const,
    repoPlaceholder: "https://gitlab.ibos.io/ibos-kb/ibos-kb",
    tokenPlaceholder: "GitLab access token (leave blank for public repos)",
    blurb:
      "Keep the knowledge base in a GitLab repo (self-hosted works); connect it once and BrandPilot pulls the markdown (and re-pulls daily when auto-sync is on, only if the repo changed).",
  },
  github: {
    label: "GitHub",
    endpoint: "/api/knowledge/github",
    statusField: "github" as const,
    repoPlaceholder: "https://github.com/owner/repo",
    tokenPlaceholder: "GitHub token (leave blank for public repos)",
    blurb:
      "Pull the knowledge base from a GitHub repo — alongside GitLab and any uploaded zip. Connect once; re-pulls daily when auto-sync is on, only if the repo changed.",
  },
};

/**
 * Connect / sync / disconnect one git knowledge source (GitLab or GitHub). The
 * two coexist: each pull replaces only its own units, so a zip upload plus a
 * GitLab repo plus a GitHub repo all merge into one knowledge base.
 */
export function GitSourcePanel({
  provider,
  initial,
  onSummary,
}: {
  provider: "gitlab" | "github";
  initial: GitSourceInit | null;
  onSummary?: (summary: unknown) => void;
}) {
  const c = CONFIG[provider];
  const [connected, setConnected] = useState<GitSourceInit | null>(initial);
  const [repo, setRepo] = useState(initial?.repoUrl ?? "");
  const [branch, setBranch] = useState(initial?.branch ?? "");
  const [subdir, setSubdir] = useState(initial?.subdir ?? "");
  const [token, setToken] = useState(initial?.tokenSet ? "__SET__" : "");
  const [auto, setAuto] = useState(initial?.autoSync ?? false);
  const [busy, setBusy] = useState<"connect" | "sync" | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const readJson = async (res: Response) => {
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(res.ok ? "Server returned a non-JSON response." : `Server error (${res.status}).`);
    }
  };

  const poll = async () => {
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 4000));
      let data:
        | (Record<string, unknown> & {
            unitCount?: number;
            git?: { status?: string; error?: string; lastSyncedAt?: string };
            github?: { status?: string; error?: string; lastSyncedAt?: string };
          })
        | null = null;
      try {
        const res = await fetch("/api/knowledge");
        if (res.ok) data = await res.json();
      } catch {
        continue;
      }
      if (!data) continue;
      onSummary?.(data);
      const s = data[c.statusField] as { status?: string; error?: string; lastSyncedAt?: string } | undefined;
      if (s?.status === "ok") {
        setConnected((g) => (g ? { ...g, lastSyncedAt: s.lastSyncedAt } : g));
        setMsg({ ok: true, text: `Done — ${data.unitCount ?? 0} units now in the knowledge base.` });
        return;
      }
      if (s?.status === "error") {
        setMsg({ ok: false, text: s.error || "Sync failed." });
        return;
      }
    }
    setMsg({ ok: true, text: "Still syncing… reopen this page in a moment to see the result." });
  };

  const connect = async () => {
    setBusy("connect");
    setMsg({ ok: true, text: "Connecting…" });
    try {
      const res = await fetch(c.endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          repoUrl: repo.trim(),
          branch: branch.trim() || undefined,
          subdir: subdir.trim() || undefined,
          token: token === "__SET__" ? "__SET__" : token.trim(),
          autoSync: auto,
        }),
      });
      const data = await readJson(res);
      if (!res.ok) throw new Error(data.error || "Connect failed");
      setConnected({
        repoUrl: repo.trim(),
        branch: branch.trim(),
        subdir: subdir.trim(),
        autoSync: auto,
        tokenSet: token !== "",
        lastSyncedAt: undefined,
      });
      setToken((t) => (t ? "__SET__" : ""));
      setMsg({ ok: true, text: `Pulling from ${c.label} in the background…` });
      await poll();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Connect failed" });
    } finally {
      setBusy(null);
    }
  };

  const sync = async () => {
    setBusy("sync");
    setMsg({ ok: true, text: "Checking the repo…" });
    try {
      const res = await fetch(`${c.endpoint}/sync`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await readJson(res);
      if (!res.ok) throw new Error(data.error || "Sync failed");
      setMsg({ ok: true, text: "Syncing in the background…" });
      await poll();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Sync failed" });
    } finally {
      setBusy(null);
    }
  };

  const disconnect = async () => {
    if (!confirm(`Disconnect ${c.label}? Already-ingested units stay; auto-pull stops.`)) return;
    await fetch(c.endpoint, { method: "DELETE" });
    setConnected(null);
    setMsg(null);
  };

  return (
    <div className="mt-1 rounded-[8px] border border-[var(--color-line)] px-4 py-3.5">
      <div className="flex items-center justify-between">
        <span className="text-[12.5px] font-medium text-[var(--color-t1)]">
          Or pull from {c.label}
        </span>
        {connected && (
          <span className="text-[11px]" style={{ color: "var(--color-jade)" }}>
            ✓ Connected
            {connected.lastSyncedAt ? ` · synced ${new Date(connected.lastSyncedAt).toLocaleString()}` : ""}
          </span>
        )}
      </div>
      <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--color-t3)]">{c.blurb}</p>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="block sm:col-span-2">
          <span className="eyebrow mb-1.5 block">Repo URL</span>
          <input className="field" value={repo} onChange={(e) => setRepo(e.target.value)} placeholder={c.repoPlaceholder} />
        </label>
        <label className="block">
          <span className="eyebrow mb-1.5 block">Branch (optional)</span>
          <input className="field" value={branch} onChange={(e) => setBranch(e.target.value)} placeholder="main" />
        </label>
        <label className="block">
          <span className="eyebrow mb-1.5 block">Subfolder (optional)</span>
          <input className="field" value={subdir} onChange={(e) => setSubdir(e.target.value)} placeholder="knowledge-units" />
        </label>
        <label className="block sm:col-span-2">
          <span className="eyebrow mb-1.5 block">Access token (private repos only)</span>
          <input
            type="password"
            autoComplete="off"
            className="field"
            value={token === "__SET__" ? "" : token}
            placeholder={token === "__SET__" ? "•••••••• token saved" : c.tokenPlaceholder}
            onChange={(e) => setToken(e.target.value)}
          />
        </label>
      </div>

      <label className="mt-3 flex cursor-pointer items-center gap-2 text-[12px] text-[var(--color-t2)]">
        <input
          type="checkbox"
          checked={auto}
          onChange={(e) => setAuto(e.target.checked)}
          className="h-3.5 w-3.5 accent-[var(--color-brass)]"
        />
        Auto-sync daily (pull when the repo changes)
      </label>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          onClick={connect}
          disabled={busy !== null || !repo.trim()}
          className="btn-brass rounded-[7px] px-4 py-2 text-[12px] font-semibold disabled:opacity-50"
        >
          {busy === "connect" ? "Pulling…" : connected ? "Save & re-pull" : "Connect & pull"}
        </button>
        {connected && (
          <>
            <button
              onClick={sync}
              disabled={busy !== null}
              className="btn-ghost rounded-[7px] px-3 py-2 text-[12px] disabled:opacity-50"
            >
              {busy === "sync" ? "Syncing…" : "Sync now"}
            </button>
            <button
              onClick={disconnect}
              className="btn-ghost rounded-[7px] px-3 py-2 text-[12px] text-[var(--color-coral)]"
            >
              Disconnect
            </button>
          </>
        )}
      </div>

      {msg && (
        <p
          className="mt-2.5 rounded-[5px] border px-3 py-2 text-[11.5px]"
          style={{
            borderColor: msg.ok
              ? "color-mix(in srgb, var(--color-jade) 35%, transparent)"
              : "color-mix(in srgb, var(--color-coral) 35%, transparent)",
            color: msg.ok ? "var(--color-jade)" : "var(--color-coral)",
          }}
        >
          {msg.text}
        </p>
      )}
    </div>
  );
}
