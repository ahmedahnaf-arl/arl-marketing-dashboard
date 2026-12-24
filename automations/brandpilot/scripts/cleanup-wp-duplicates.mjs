#!/usr/bin/env node
/**
 * One-off WordPress duplicate-post cleanup.
 *
 * Groups every published post by its (normalised) title, KEEPS the oldest post
 * in each group, and removes the rest. Unique-title posts (your ~251 legit ones)
 * are never touched — only titles that appear more than once are affected.
 *
 * SAFE BY DEFAULT:
 *   - Dry-run unless you pass APPLY=1 (it only reports what it *would* do).
 *   - Deletes to TRASH (recoverable) unless you pass FORCE=1 (permanent).
 *
 * The Application Password is read from the environment — never hardcode it.
 * Create a NEW, temporary Application Password in WordPress just for this
 * cleanup (WP Admin → Users → your profile → Application Passwords → Add New),
 * run the script, then REVOKE that password.
 *
 * Usage (PowerShell):
 *   $env:WP_URL="https://aerodrop.ai"
 *   $env:WP_USER="Shahriar Shuvo"
 *   $env:WP_APP_PASSWORD="xxxx xxxx xxxx xxxx xxxx xxxx"
 *   node scripts/cleanup-wp-duplicates.mjs            # dry-run (report only)
 *   $env:APPLY="1"; node scripts/cleanup-wp-duplicates.mjs   # trash duplicates
 *
 * Usage (bash):
 *   WP_URL="https://aerodrop.ai" WP_USER="Shahriar Shuvo" \
 *   WP_APP_PASSWORD="xxxx xxxx xxxx xxxx xxxx xxxx" \
 *   node scripts/cleanup-wp-duplicates.mjs            # dry-run
 *   ... APPLY=1 node scripts/cleanup-wp-duplicates.mjs   # trash
 *   ... APPLY=1 FORCE=1 node ...                          # permanent delete
 *
 * Optional env:
 *   ONLY_TITLES="Title A||Title B"   restrict cleanup to these exact titles
 *   STATUSES="publish"               post statuses to scan (default: publish)
 *   DELAY_MS="150"                   pause between deletes (default 150ms)
 *   MAX_DELETE="100000"             hard safety cap on deletions
 */

const WP_URL = (process.env.WP_URL || "").replace(/\/+$/, "");
const WP_USER = process.env.WP_USER || "";
const WP_APP_PASSWORD = process.env.WP_APP_PASSWORD || "";
const APPLY = /^(1|true|yes|on)$/i.test(process.env.APPLY || "");
const FORCE = /^(1|true|yes|on)$/i.test(process.env.FORCE || "");
const STATUSES = process.env.STATUSES || "publish";
const DELAY_MS = Number(process.env.DELAY_MS || 150);
const MAX_DELETE = Number(process.env.MAX_DELETE || 100000);
const ONLY_TITLES = (process.env.ONLY_TITLES || "")
  .split("||")
  .map((t) => normalise(t))
  .filter(Boolean);

if (!WP_URL || !WP_USER || !WP_APP_PASSWORD) {
  console.error(
    "Missing env. Set WP_URL, WP_USER and WP_APP_PASSWORD.\n" +
      "See the header of this file for examples.",
  );
  process.exit(1);
}

const AUTH = "Basic " + Buffer.from(`${WP_USER}:${WP_APP_PASSWORD}`).toString("base64");
const API = `${WP_URL}/wp-json/wp/v2`;

function normalise(title) {
  return String(title || "")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&#8217;|&#039;|&rsquo;/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function wp(path, init = {}) {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: AUTH, Accept: "application/json", ...(init.headers || {}) },
  });
  return res;
}

async function fetchAllPosts() {
  const posts = [];
  let page = 1;
  let totalPages = 1;
  do {
    const res = await wp(
      `/posts?status=${encodeURIComponent(STATUSES)}&per_page=100&page=${page}&orderby=id&order=asc&_fields=id,slug,date,title,status`,
    );
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`List posts failed (page ${page}): ${res.status} ${body.slice(0, 200)}`);
    }
    totalPages = Number(res.headers.get("x-wp-totalpages") || totalPages);
    const rows = await res.json();
    for (const p of rows) {
      posts.push({
        id: p.id,
        slug: p.slug,
        date: p.date,
        title: typeof p.title === "object" ? p.title.rendered : p.title,
        status: p.status,
      });
    }
    process.stdout.write(`\r  fetched ${posts.length} posts (page ${page}/${totalPages})…`);
    page += 1;
  } while (page <= totalPages);
  process.stdout.write("\n");
  return posts;
}

async function main() {
  console.log(`WordPress: ${WP_URL}  (user: ${WP_USER})`);
  console.log(`Mode: ${APPLY ? (FORCE ? "APPLY — PERMANENT DELETE" : "APPLY — move to Trash") : "DRY-RUN (report only)"}`);
  console.log(`Scanning statuses: ${STATUSES}\n`);

  const posts = await fetchAllPosts();
  console.log(`Total posts scanned: ${posts.length}\n`);

  // Group by normalised title; keep the smallest id (oldest) in each group.
  const groups = new Map();
  for (const p of posts) {
    const key = normalise(p.title);
    if (!key) continue;
    if (ONLY_TITLES.length && !ONLY_TITLES.includes(key)) continue;
    (groups.get(key) || groups.set(key, []).get(key)).push(p);
  }

  const toDelete = [];
  const summary = [];
  for (const [key, list] of groups) {
    if (list.length < 2) continue;
    list.sort((a, b) => a.id - b.id); // oldest first
    const keep = list[0];
    const rest = list.slice(1);
    summary.push({ title: list[0].title, total: list.length, keepId: keep.id, remove: rest.length });
    for (const p of rest) toDelete.push(p);
  }

  summary.sort((a, b) => b.remove - a.remove);
  console.log("Duplicate titles found:");
  for (const s of summary) {
    console.log(`  • "${trunc(s.title, 70)}" — ${s.total} copies, keep #${s.keepId}, remove ${s.remove}`);
  }
  console.log(`\nPosts to remove: ${toDelete.length} (keeping ${summary.length} originals; ${posts.length - toDelete.length} posts stay).`);

  if (!toDelete.length) {
    console.log("Nothing to do.");
    return;
  }
  if (toDelete.length > MAX_DELETE) {
    console.error(`Refusing: ${toDelete.length} exceeds MAX_DELETE=${MAX_DELETE}. Raise MAX_DELETE if this is expected.`);
    process.exit(1);
  }

  if (!APPLY) {
    console.log("\nDRY-RUN — nothing was changed. Re-run with APPLY=1 to move these to Trash.");
    return;
  }

  console.log(`\n${FORCE ? "PERMANENTLY DELETING" : "Trashing"} ${toDelete.length} posts…`);
  let done = 0;
  let failed = 0;
  for (const p of toDelete) {
    try {
      const res = await wp(`/posts/${p.id}${FORCE ? "?force=true" : ""}`, { method: "DELETE" });
      if (!res.ok) {
        failed++;
        const body = await res.text().catch(() => "");
        console.log(`  ✗ #${p.id} (${p.slug}) — ${res.status} ${body.slice(0, 120)}`);
      } else {
        done++;
        if (done % 100 === 0) process.stdout.write(`\r  ${FORCE ? "deleted" : "trashed"} ${done}/${toDelete.length}…`);
      }
    } catch (e) {
      failed++;
      console.log(`  ✗ #${p.id} — ${e.message}`);
    }
    if (DELAY_MS) await sleep(DELAY_MS);
  }
  process.stdout.write("\n");
  console.log(`Done. ${FORCE ? "Deleted" : "Trashed"}: ${done}. Failed: ${failed}.`);
  if (!FORCE) console.log("They are in Trash (recoverable). Empty Trash in WP admin once you've verified.");
}

function trunc(s, n) {
  s = String(s);
  return s.length > n ? s.slice(0, n) + "…" : s;
}

main().catch((e) => {
  console.error("\nFATAL:", e.message);
  process.exit(1);
});
