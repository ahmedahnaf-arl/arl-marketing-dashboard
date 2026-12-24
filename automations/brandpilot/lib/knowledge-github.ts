import { logActivity } from "./activity";
import { query } from "./db";
import { ingestKnowledgeZip, type IngestResult } from "./knowledge";
import { getConfig, saveConfig } from "./store";
import type { AppConfig } from "./types";

/**
 * Pull the knowledge base from a GitHub repo, alongside (not instead of) the
 * GitLab source. Downloads the repo zipball in one request and feeds it through
 * the same parser, tagging the units `source: "github"` so they merge with the
 * zip/gitlab units. SHA-gated so an unchanged repo costs one cheap API call.
 *
 * GitHub is not an ibos.io host, so plain fetch is fine (no DNS-over-HTTPS).
 * github.com uses api.github.com; a GitHub Enterprise host uses {host}/api/v3.
 */

export interface ParsedGitHubRepo {
  apiBase: string; // https://api.github.com  (or https://ghe.host/api/v3)
  owner: string;
  repo: string;
  branch?: string;
  subdir?: string;
}

export function parseGitHubUrl(input: string): ParsedGitHubRepo {
  const raw = input.trim();
  const apiBaseFor = (host: string) =>
    host === "github.com" ? "https://api.github.com" : `https://${host}/api/v3`;

  const ssh = /^git@([^:]+):(.+?)(?:\.git)?$/i.exec(raw);
  if (ssh) {
    const [owner, repo] = ssh[2].replace(/^\/+|\/+$/g, "").split("/");
    if (!owner || !repo) throw new Error("GitHub SSH URL must be git@github.com:owner/repo");
    return { apiBase: apiBaseFor(ssh[1]), owner, repo };
  }

  let u: URL;
  try {
    u = new URL(raw.replace(/\.git$/i, ""));
  } catch {
    throw new Error("Enter a valid GitHub repo URL, e.g. https://github.com/owner/repo");
  }
  const segs = u.pathname.replace(/^\/+|\/+$/g, "").split("/");
  const [owner, repo, ...rest] = segs;
  if (!owner || !repo) throw new Error("URL must include the owner and repo, e.g. .../owner/repo");
  let branch: string | undefined;
  let subdir: string | undefined;
  // GitHub web URLs use "/tree/<branch>/<subdir>" (or /blob/...).
  if (rest[0] === "tree" || rest[0] === "blob") {
    branch = rest[1] ? decodeURIComponent(rest[1]) : undefined;
    subdir = rest.length > 2 ? rest.slice(2).map(decodeURIComponent).join("/") : undefined;
  }
  return { apiBase: apiBaseFor(u.host), owner, repo, branch, subdir };
}

function headers(token?: string): Record<string, string> {
  const h: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "BrandPilot/1.0 (+https://brandpilot.ibos.io)",
  };
  if (token?.trim()) h["Authorization"] = `Bearer ${token.trim()}`;
  return h;
}

async function githubError(res: Response, repo: string): Promise<Error> {
  let detail = "";
  try {
    const body = (await res.json()) as { message?: string };
    detail = body?.message ?? "";
  } catch {
    /* no body */
  }
  if (res.status === 404) {
    return new Error(
      `Repo ${repo} not found. Check the URL and branch; a private repo needs a token with 'repo' (or 'contents:read') access.`,
    );
  }
  if (res.status === 401 || res.status === 403) {
    return new Error(`GitHub rejected the token${detail ? ` — ${detail}` : ""}.`);
  }
  return new Error(`GitHub request failed (${res.status})${detail ? `: ${detail}` : ""}.`);
}

async function defaultBranch(p: ParsedGitHubRepo, token?: string): Promise<string> {
  const res = await fetch(`${p.apiBase}/repos/${p.owner}/${p.repo}`, { headers: headers(token) });
  if (!res.ok) throw await githubError(res, `${p.owner}/${p.repo}`);
  return ((await res.json()) as { default_branch?: string }).default_branch || "main";
}

async function latestSha(p: ParsedGitHubRepo, branch: string, token?: string): Promise<string> {
  const res = await fetch(
    `${p.apiBase}/repos/${p.owner}/${p.repo}/branches/${encodeURIComponent(branch)}`,
    { headers: headers(token) },
  );
  if (!res.ok) throw await githubError(res, `${p.owner}/${p.repo}`);
  const data = (await res.json()) as { commit?: { sha?: string } };
  if (!data.commit?.sha) throw new Error(`Branch "${branch}" not found in ${p.owner}/${p.repo}.`);
  return data.commit.sha;
}

async function downloadArchive(p: ParsedGitHubRepo, ref: string, token?: string): Promise<Buffer> {
  // zipball 302-redirects to codeload; fetch follows redirects by default.
  const res = await fetch(`${p.apiBase}/repos/${p.owner}/${p.repo}/zipball/${encodeURIComponent(ref)}`, {
    headers: headers(token),
  });
  if (!res.ok) throw await githubError(res, `${p.owner}/${p.repo}`);
  return Buffer.from(await res.arrayBuffer());
}

export interface SyncResult {
  skipped: boolean;
  sha: string;
  branch: string;
  ingest?: IngestResult;
}

export async function syncKnowledgeFromGitHub(
  ownerId: string,
  config: AppConfig,
  opts: { force?: boolean } = {},
): Promise<SyncResult> {
  const src = config.knowledgeGitHub;
  if (!src?.repoUrl?.trim()) throw new Error("No GitHub repo connected.");

  const parsed = parseGitHubUrl(src.repoUrl);
  const token = src.token || undefined;
  const branch = src.branch?.trim() || parsed.branch || (await defaultBranch(parsed, token));
  const subdir = src.subdir?.trim() || parsed.subdir;

  const sha = await latestSha(parsed, branch, token);
  if (!opts.force && sha === src.lastSha) {
    config.knowledgeGitHub = {
      ...src,
      branch,
      lastSyncedAt: new Date().toISOString(),
      syncStatus: "ok",
      syncError: undefined,
    };
    await saveConfig(ownerId, config);
    return { skipped: true, sha, branch };
  }

  const zip = await downloadArchive(parsed, sha, token);
  const ingest = await ingestKnowledgeZip(
    ownerId,
    config,
    zip,
    `github:${parsed.owner}/${parsed.repo}@${branch}`,
    subdir,
    "github",
  );

  config.knowledgeGitHub = {
    ...src,
    branch,
    subdir,
    lastSha: sha,
    lastSyncedAt: new Date().toISOString(),
    syncStatus: "ok",
    syncError: undefined,
  };
  await saveConfig(ownerId, config);

  return { skipped: false, sha, branch, ingest };
}

/** Background sync (returns immediately; persists syncStatus for the UI to poll). */
export async function startBackgroundGitHubSync(
  ownerId: string,
  config: AppConfig,
  opts: { force?: boolean } = {},
): Promise<void> {
  if (config.knowledgeGitHub) {
    config.knowledgeGitHub = { ...config.knowledgeGitHub, syncStatus: "syncing", syncError: undefined };
    await saveConfig(ownerId, config);
  }
  void syncKnowledgeFromGitHub(ownerId, config, opts)
    .then(async (r) => {
      await logActivity({
        ownerId,
        level: "success",
        category: "settings",
        message: r.skipped
          ? "Knowledge base: GitHub repo unchanged, nothing to pull."
          : `Knowledge base synced from GitHub — ${r.ingest?.units ?? 0} units.`,
      });
    })
    .catch(async (error) => {
      const msg = error instanceof Error ? error.message : "sync failed";
      try {
        const fresh = await getConfig(ownerId);
        if (fresh.knowledgeGitHub) {
          fresh.knowledgeGitHub = { ...fresh.knowledgeGitHub, syncStatus: "error", syncError: msg };
          await saveConfig(ownerId, fresh);
        }
      } catch {
        /* best effort */
      }
      await logActivity({
        ownerId,
        level: "error",
        category: "settings",
        message: `Knowledge base GitHub sync failed: ${msg}`,
      });
    });
}

const AUTO_SYNC_EVERY_MS = 20 * 60 * 60 * 1000; // ~daily

/** Scheduler tick: re-pull each auto-sync GitHub repo about once a day (SHA-gated). */
export async function runDueGitHubSyncs(
  now: Date = new Date(),
): Promise<{ ownerId: string; status: string }[]> {
  const results: { ownerId: string; status: string }[] = [];
  let owners: { id: string }[] = [];
  try {
    owners = (
      await query<{ id: string }>(
        `SELECT id FROM app_config WHERE data->'knowledgeGitHub'->>'autoSync' = 'true'`,
      )
    ).rows;
  } catch {
    return results;
  }

  for (const { id: ownerId } of owners) {
    try {
      const config = await getConfig(ownerId);
      const src = config.knowledgeGitHub;
      if (!src?.autoSync || !src.repoUrl) continue;
      if (src.lastSyncedAt && now.getTime() - new Date(src.lastSyncedAt).getTime() < AUTO_SYNC_EVERY_MS) {
        continue;
      }
      const r = await syncKnowledgeFromGitHub(ownerId, config, { force: false });
      results.push({ ownerId, status: r.skipped ? "unchanged" : `synced ${r.ingest?.units ?? 0}` });
    } catch (error) {
      results.push({ ownerId, status: `error: ${error instanceof Error ? error.message : "failed"}` });
    }
  }
  return results;
}
