import { logActivity } from "./activity";
import { query } from "./db";
import { netFetch } from "./doh";
import { ingestKnowledgeZip, type IngestResult } from "./knowledge";
import { getConfig, saveConfig } from "./store";
import type { AppConfig, KnowledgeGitSource } from "./types";

/**
 * Pull the knowledge base from a GitLab repo (works with self-hosted instances,
 * e.g. gitlab.ibos.io) instead of a manual zip upload. The repo's archive.zip is
 * downloaded in one API request and fed through the same parser as an uploaded
 * zip. A commit-SHA check skips the (embedding-costing) re-ingest when the repo
 * has not changed, so "always pull" stays cheap.
 *
 * The GitLab host is taken from the repo URL, so any self-hosted instance works.
 * Auth uses a personal/project access token sent as the PRIVATE-TOKEN header.
 */

export interface ParsedRepo {
  base: string; // https://gitlab.ibos.io
  projectPath: string; // ibos-kb/ibos-kb  (may be nested: group/subgroup/project)
  branch?: string;
  subdir?: string;
}

/** Accepts GitLab https URLs (incl. /-/tree/branch/subdir) and git@ SSH form. */
export function parseRepoUrl(input: string): ParsedRepo {
  const raw = input.trim();
  const ssh = /^git@([^:]+):(.+?)(?:\.git)?$/i.exec(raw);
  if (ssh) return { base: `https://${ssh[1]}`, projectPath: ssh[2].replace(/^\/+|\/+$/g, "") };

  let u: URL;
  try {
    u = new URL(raw.replace(/\.git$/i, ""));
  } catch {
    throw new Error("Enter a valid GitLab repo URL, e.g. https://gitlab.ibos.io/group/repo");
  }
  const base = `${u.protocol}//${u.host}`;
  let path = u.pathname.replace(/^\/+|\/+$/g, "");
  let branch: string | undefined;
  let subdir: string | undefined;

  // GitLab web URLs use "/-/tree/<branch>/<subdir>" (or /-/blob/...).
  const dash = path.indexOf("/-/");
  if (dash !== -1) {
    const after = path.slice(dash + 3).split("/"); // ["tree","main","docs",...]
    path = path.slice(0, dash);
    if (after[0] === "tree" || after[0] === "blob") {
      branch = after[1] ? decodeURIComponent(after[1]) : undefined;
      subdir = after.length > 2 ? after.slice(2).map(decodeURIComponent).join("/") : undefined;
    }
  }
  if (!path.includes("/")) {
    throw new Error("URL must include the group and project, e.g. .../group/repo");
  }
  return { base, projectPath: path, branch, subdir };
}

function headers(token?: string, accept = "*/*"): Record<string, string> {
  // Accept "*/*" (what curl sends, which the instance accepts) + a browser-like
  // User-Agent. A self-hosted GitLab behind a WAF/ModSecurity returned 406 for
  // "Accept: application/json"; "*/*" still yields JSON from the v4 API.
  const h: Record<string, string> = {
    Accept: accept,
    "User-Agent":
      "Mozilla/5.0 (compatible; BrandPilot/1.0; +https://brandpilot.ibos.io)",
  };
  if (token?.trim()) h["PRIVATE-TOKEN"] = token.trim();
  return h;
}

/** GitLab wants the project path URL-encoded as a single id segment. */
function projectId(projectPath: string): string {
  return encodeURIComponent(projectPath);
}

async function defaultBranch(base: string, path: string, token?: string): Promise<string> {
  const res = await netFetch(`${base}/api/v4/projects/${projectId(path)}`, { headers: headers(token) });
  if (!res.ok) throw await gitlabError(res, path);
  return ((await res.json()) as { default_branch?: string }).default_branch || "main";
}

async function latestSha(base: string, path: string, branch: string, token?: string): Promise<string> {
  const res = await netFetch(
    `${base}/api/v4/projects/${projectId(path)}/repository/branches/${encodeURIComponent(branch)}`,
    { headers: headers(token) },
  );
  if (!res.ok) throw await gitlabError(res, path);
  const data = (await res.json()) as { commit?: { id?: string } };
  if (!data.commit?.id) throw new Error(`Branch "${branch}" not found in ${path}.`);
  return data.commit.id;
}

async function downloadArchive(
  base: string,
  path: string,
  ref: string,
  token?: string,
): Promise<Buffer> {
  const res = await netFetch(
    `${base}/api/v4/projects/${projectId(path)}/repository/archive.zip?sha=${encodeURIComponent(ref)}`,
    { headers: headers(token, "*/*") },
  );
  if (!res.ok) throw await gitlabError(res, path);
  return Buffer.from(await res.arrayBuffer());
}

async function gitlabError(res: Response, path: string): Promise<Error> {
  let detail = "";
  try {
    detail = (await res.text()).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 180);
  } catch {
    /* no body */
  }
  if (res.status === 404) {
    return new Error(
      `Repo ${path} not found. Check the URL and branch; a private repo needs an access token with 'read_api' (or 'read_repository') scope.`,
    );
  }
  if (res.status === 401 || res.status === 403) {
    return new Error("GitLab rejected the token — it needs 'read_api' (or 'read_repository') read access to this repo.");
  }
  if (res.status === 406) {
    return new Error(
      `GitLab refused the request with 406${detail ? ` — ${detail}` : ""}.`,
    );
  }
  return new Error(`GitLab request failed (${res.status})${detail ? `: ${detail}` : ""}.`);
}

export interface SyncResult {
  skipped: boolean;
  sha: string;
  branch: string;
  ingest?: IngestResult;
}

/**
 * Sync the KB from the configured repo. Returns skipped:true (no re-ingest) when
 * the repo's latest commit matches what was last ingested, unless force is set.
 */
export async function syncKnowledgeFromGit(
  ownerId: string,
  config: AppConfig,
  opts: { force?: boolean } = {},
): Promise<SyncResult> {
  const src = config.knowledgeGit;
  if (!src?.repoUrl?.trim()) throw new Error("No GitLab repo connected.");

  const parsed = parseRepoUrl(src.repoUrl);
  const token = src.token || undefined;
  const branch =
    src.branch?.trim() || parsed.branch || (await defaultBranch(parsed.base, parsed.projectPath, token));
  const subdir = src.subdir?.trim() || parsed.subdir;

  const sha = await latestSha(parsed.base, parsed.projectPath, branch, token);
  if (!opts.force && sha === src.lastSha) {
    config.knowledgeGit = {
      ...src,
      branch,
      lastSyncedAt: new Date().toISOString(),
      syncStatus: "ok",
      syncError: undefined,
    };
    await saveConfig(ownerId, config);
    return { skipped: true, sha, branch };
  }

  const zip = await downloadArchive(parsed.base, parsed.projectPath, sha, token);
  const ingest = await ingestKnowledgeZip(
    ownerId,
    config,
    zip,
    `gitlab:${parsed.projectPath}@${branch}`,
    subdir,
    "gitlab",
  );

  config.knowledgeGit = {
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

/**
 * Run a sync in the background (the caller returns immediately so a slow pull —
 * archive download + embedding hundreds of units — can't hit a gateway timeout).
 * Persists syncStatus so the UI can poll for completion.
 */
export async function startBackgroundSync(
  ownerId: string,
  config: AppConfig,
  opts: { force?: boolean } = {},
): Promise<void> {
  if (config.knowledgeGit) {
    config.knowledgeGit = { ...config.knowledgeGit, syncStatus: "syncing", syncError: undefined };
    await saveConfig(ownerId, config);
  }
  void syncKnowledgeFromGit(ownerId, config, opts)
    .then(async (r) => {
      await logActivity({
        ownerId,
        level: "success",
        category: "settings",
        message: r.skipped
          ? "Knowledge base: GitLab repo unchanged, nothing to pull."
          : `Knowledge base synced from GitLab — ${r.ingest?.units ?? 0} units.`,
      });
    })
    .catch(async (error) => {
      const msg = error instanceof Error ? error.message : "sync failed";
      try {
        const fresh = await getConfig(ownerId);
        if (fresh.knowledgeGit) {
          fresh.knowledgeGit = { ...fresh.knowledgeGit, syncStatus: "error", syncError: msg };
          await saveConfig(ownerId, fresh);
        }
      } catch {
        /* best effort */
      }
      await logActivity({
        ownerId,
        level: "error",
        category: "settings",
        message: `Knowledge base GitLab sync failed: ${msg}`,
      });
    });
}

const AUTO_SYNC_EVERY_MS = 20 * 60 * 60 * 1000; // ~daily

/** Scheduler tick: re-pull each auto-sync repo about once a day (SHA-gated, so an
 * unchanged repo costs one cheap API call and no re-embedding). */
export async function runDueGitSyncs(
  now: Date = new Date(),
): Promise<{ ownerId: string; status: string }[]> {
  const results: { ownerId: string; status: string }[] = [];
  let owners: { id: string }[] = [];
  try {
    owners = (
      await query<{ id: string }>(
        `SELECT id FROM app_config WHERE data->'knowledgeGit'->>'autoSync' = 'true'`,
      )
    ).rows;
  } catch {
    return results;
  }

  for (const { id: ownerId } of owners) {
    try {
      const config = await getConfig(ownerId);
      const src = config.knowledgeGit;
      if (!src?.autoSync || !src.repoUrl) continue;
      if (src.lastSyncedAt && now.getTime() - new Date(src.lastSyncedAt).getTime() < AUTO_SYNC_EVERY_MS) {
        continue;
      }
      const r = await syncKnowledgeFromGit(ownerId, config, { force: false });
      results.push({ ownerId, status: r.skipped ? "unchanged" : `synced ${r.ingest?.units ?? 0}` });
    } catch (error) {
      results.push({ ownerId, status: `error: ${error instanceof Error ? error.message : "failed"}` });
    }
  }
  return results;
}

export type { KnowledgeGitSource };
