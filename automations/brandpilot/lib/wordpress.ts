import { dohEnabled, fetchViaDoh, netFetch } from "./doh";
import type { MediaAsset, WordPressSite } from "./types";

/**
 * WordPress REST client. It checks the connection, creates DRAFT posts (the
 * human-in-the-loop SEO track), and — for the Autopilot track — publishes live
 * posts, reads the site's post/page inventory for internal linking, and edits
 * existing posts to add reverse links. Publishing is gated by the caller's
 * explicit `status`; the SEO track never passes anything but "draft".
 */

function authHeader(site: WordPressSite): string {
  const pair = `${site.username}:${site.applicationPassword}`;
  return `Basic ${Buffer.from(pair).toString("base64")}`;
}

/**
 * Emergency publish guards, read from the environment on every call:
 * - WP_PUBLISH_DISABLED / BRANDPILOT_PUBLISH_DISABLED — global kill switch:
 *   no live post is ever created while set.
 * - WP_DRY_RUN — logs what WOULD be posted and returns a fake result without
 *   calling WordPress.
 */
export function publishDisabled(): boolean {
  return (
    /^(1|true|yes|on)$/i.test(process.env.WP_PUBLISH_DISABLED ?? "") ||
    /^(1|true|yes|on)$/i.test(process.env.BRANDPILOT_PUBLISH_DISABLED ?? "")
  );
}

export function publishDryRun(): boolean {
  return /^(1|true|yes|on)$/i.test(process.env.WP_DRY_RUN ?? "");
}

/** Settings accepts a bare host like "ibos.io"; the URL parser will not. */
export function siteOrigin(site: WordPressSite): string {
  const trimmed = site.siteUrl.trim().replace(/\/+$/, "");
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

const apiBase = (site: WordPressSite) => `${siteOrigin(site)}/wp-json/wp/v2`;

export async function wpFetch(
  site: WordPressSite,
  path: string,
  init: {
    method?: string;
    body?: string | ArrayBuffer;
    headers?: Record<string, string>;
  } = {},
): Promise<Response> {
  const url = `${apiBase(site)}${path}`;
  const headers = {
    Authorization: authHeader(site),
    Accept: "application/json",
    "Content-Type": "application/json",
    ...(init.headers ?? {}),
  };

  // Some networks resolve these hosts to the wrong address; see lib/doh.ts.
  if (dohEnabled()) {
    return fetchViaDoh(url, { ...init, headers });
  }
  return fetch(url, { ...init, headers });
}

export interface ConnectionCheck {
  ok: boolean;
  message: string;
  user?: string;
  roles?: string[];
  canEdit?: boolean;
  canPublish?: boolean;
  /** True when the Rank Math REST snippet is installed and working. */
  rankMathReady?: boolean;
}

/** Verifies credentials, reports the role, and probes for the Rank Math fields. */
export async function checkConnection(
  site: WordPressSite,
): Promise<ConnectionCheck> {
  if (!site.siteUrl || !site.username || !site.applicationPassword) {
    return { ok: false, message: "Site URL, username and application password are all required." };
  }

  let res: Response;
  try {
    res = await wpFetch(site, "/users/me?context=edit");
  } catch (error) {
    const cause = (error as { cause?: { code?: string } })?.cause?.code;
    return {
      ok: false,
      message: `Could not reach ${site.siteUrl}${cause ? ` (${cause})` : ""}. A TLS alert or ENOTFOUND here usually means this network's DNS is returning the wrong address — set WP_DNS_OVER_HTTPS=1 to resolve over HTTPS instead.`,
    };
  }

  if (res.status === 401 || res.status === 403) {
    return {
      ok: false,
      message: `WordPress rejected the credentials (${res.status}). Check the username and regenerate the Application Password.`,
    };
  }
  if (!res.ok) {
    return { ok: false, message: `WordPress returned ${res.status}: ${(await res.text()).slice(0, 160)}` };
  }

  const me = (await res.json()) as {
    name: string;
    roles?: string[];
    capabilities?: Record<string, boolean>;
  };
  const caps = me.capabilities ?? {};

  return {
    ok: true,
    message: "Connected.",
    user: me.name,
    roles: me.roles ?? [],
    canEdit: Boolean(caps.edit_posts),
    canPublish: Boolean(caps.publish_posts),
    rankMathReady: await probeRankMath(site),
  };
}

/**
 * The snippet registers the meta for REST; without it WordPress accepts a write
 * and silently drops it, so we check before relying on it.
 */
async function probeRankMath(site: WordPressSite): Promise<boolean> {
  try {
    const res = await wpFetch(site, "/posts?context=edit&per_page=1");
    if (!res.ok) return false;
    const posts = (await res.json()) as { meta?: Record<string, unknown> }[];
    const meta = posts[0]?.meta;
    return Boolean(meta && "rank_math_title" in meta);
  } catch {
    return false;
  }
}

export interface DraftInput {
  title: string;
  content: string;
  slug?: string;
  excerpt?: string;
  metaTitle?: string;
  metaDescription?: string;
  focusKeyword?: string;
  /** Media library id to set as the featured image. */
  featuredMediaId?: number;
}

export interface DraftResult {
  id: number;
  editUrl: string;
  /** Public URL of the post. */
  link: string;
  status: string;
  rankMathApplied: boolean;
  featuredImageSet?: boolean;
}

/** WordPress post status. Autopilot uses "publish"; the SEO track uses "draft". */
export type PostStatus = "draft" | "publish" | "pending" | "future";

export interface UploadedMedia {
  slot: number;
  id: number;
  sourceUrl: string;
}

const FILE_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
};

/**
 * Copies one of the client's images into the WordPress media library.
 *
 * Hot-linking the original would leave the post depending on someone else's
 * host, and a featured image has to be a library attachment anyway. Alt text is
 * set in the same pass, since an image without it is an accessibility and SEO
 * defect the QA checklist would only catch later.
 */
export async function uploadImage(
  site: WordPressSite,
  asset: MediaAsset,
): Promise<UploadedMedia> {
  const source = await netFetch(asset.url);
  if (!source.ok) {
    throw new Error(`Could not download ${asset.url} (HTTP ${source.status}).`);
  }

  const contentType = (source.headers.get("content-type") ?? "").split(";")[0].trim();
  if (!contentType.startsWith("image/")) {
    throw new Error(
      `${asset.url} returned "${contentType || "no content type"}", not an image.`,
    );
  }

  const bytes = await source.arrayBuffer();
  const extension =
    FILE_EXTENSIONS[contentType] ??
    /\.([a-z0-9]{3,4})(?:\?|$)/i.exec(asset.url)?.[1]?.toLowerCase() ??
    "jpg";
  // The slot keeps filenames unique within a run without leaking the whole
  // description into the URL.
  const base =
    (asset.description || "image")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "image";
  const filename = `${base}-${asset.slot}.${extension}`;

  const res = await wpFetch(site, "/media", {
    method: "POST",
    headers: {
      "Content-Type": contentType,
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
    body: bytes,
  });

  if (!res.ok) {
    throw new Error(
      `WordPress rejected the upload of slot #${asset.slot} (${res.status}): ${(
        await res.text()
      ).slice(0, 200)}`,
    );
  }

  const media = (await res.json()) as { id: number; source_url: string };

  if (asset.description.trim()) {
    // Separate call: the upload endpoint takes the binary, not JSON fields.
    await wpFetch(site, `/media/${media.id}`, {
      method: "POST",
      body: JSON.stringify({
        alt_text: asset.description.trim(),
        caption: asset.description.trim(),
      }),
    }).catch(() => undefined);
  }

  return { slot: asset.slot, id: media.id, sourceUrl: media.source_url };
}

/**
 * Uploads raw image bytes (e.g. a rendered template image) to the media library
 * and sets its alt text. Returns the attachment id + public URL.
 */
export async function uploadImageBuffer(
  site: WordPressSite,
  opts: { bytes: Buffer | ArrayBuffer; contentType: string; filename: string; alt?: string },
): Promise<UploadedMedia> {
  const view: Uint8Array =
    opts.bytes instanceof Buffer ? opts.bytes : new Uint8Array(opts.bytes);
  const body: ArrayBuffer = view.buffer.slice(
    view.byteOffset,
    view.byteOffset + view.byteLength,
  ) as ArrayBuffer;

  const res = await wpFetch(site, "/media", {
    method: "POST",
    headers: {
      "Content-Type": opts.contentType,
      "Content-Disposition": `attachment; filename="${opts.filename}"`,
    },
    body,
  });
  if (!res.ok) {
    throw new Error(
      `WordPress rejected the image upload (${res.status}): ${(await res.text()).slice(0, 200)}`,
    );
  }
  const media = (await res.json()) as { id: number; source_url: string };

  if (opts.alt?.trim()) {
    await wpFetch(site, `/media/${media.id}`, {
      method: "POST",
      body: JSON.stringify({ alt_text: opts.alt.trim(), caption: opts.alt.trim() }),
    }).catch(() => undefined);
  }
  return { slot: 0, id: media.id, sourceUrl: media.source_url };
}

/** Creates a draft post. Never publishes — status is hard-coded to "draft". */
export async function createDraft(
  site: WordPressSite,
  input: DraftInput,
): Promise<DraftResult> {
  return createPost(site, input, "draft");
}

/**
 * Creates a post with an explicit status. Autopilot passes "publish" to go
 * straight live; the interactive SEO track only ever calls {@link createDraft}.
 * Publishing is therefore always a deliberate choice at the call site, never a
 * default of this function.
 */
export async function createPost(
  site: WordPressSite,
  input: DraftInput,
  status: PostStatus,
  extra?: { categories?: number[]; tags?: number[] },
): Promise<DraftResult> {
  const meta: Record<string, string> = {};
  if (input.metaTitle) meta.rank_math_title = input.metaTitle;
  if (input.metaDescription) meta.rank_math_description = input.metaDescription;
  if (input.focusKeyword) meta.rank_math_focus_keyword = input.focusKeyword;

  // Defense in depth: honour the kill switch / dry-run for LIVE publishes here
  // too, so no code path can create a live post while disabled. Drafts are fine.
  if (status === "publish") {
    if (publishDisabled()) {
      throw new Error("Live publishing is disabled (WP_PUBLISH_DISABLED) — refusing to create a post.");
    }
    if (publishDryRun()) {
      return {
        id: 0,
        status: "dry-run",
        link: `${siteOrigin(site)}/?dry-run=${encodeURIComponent(input.slug ?? input.title)}`,
        rankMathApplied: false,
        featuredImageSet: false,
        editUrl: "",
      };
    }
  }

  const body: Record<string, unknown> = {
    title: input.title,
    content: input.content,
    status,
  };
  if (input.slug) body.slug = input.slug;
  if (input.excerpt) body.excerpt = input.excerpt;
  if (input.featuredMediaId) body.featured_media = input.featuredMediaId;
  if (extra?.categories?.length) body.categories = extra.categories;
  if (extra?.tags?.length) body.tags = extra.tags;
  if (Object.keys(meta).length) body.meta = meta;

  let res: Response;
  try {
    res = await wpFetch(site, "/posts", {
      method: "POST",
      body: JSON.stringify(body),
    });
  } catch (error) {
    // A bare "fetch failed" tells the user nothing — surface the network cause.
    const code = (error as { cause?: { code?: string } })?.cause?.code;
    throw new Error(
      `Could not reach ${site.siteUrl}${code ? ` (${code})` : ""}. ` +
        "This is a network problem, not a credential one. If the DNS records are " +
        "correct at the registrar, this network's resolver is likely shadowing them — " +
        "set WP_DNS_OVER_HTTPS=1 to resolve over HTTPS instead.",
    );
  }

  if (!res.ok) {
    throw new Error(`WordPress returned ${res.status}: ${(await res.text()).slice(0, 240)}`);
  }

  const post = (await res.json()) as {
    id: number;
    status: string;
    link?: string;
    featured_media?: number;
    meta?: Record<string, unknown>;
  };

  return {
    id: post.id,
    status: post.status,
    link: post.link ?? `${siteOrigin(site)}/?p=${post.id}`,
    // Confirms the meta actually persisted rather than being silently dropped.
    rankMathApplied: Boolean(
      input.metaTitle && post.meta?.rank_math_title === input.metaTitle,
    ),
    featuredImageSet: Boolean(
      input.featuredMediaId && post.featured_media === input.featuredMediaId,
    ),
    editUrl: `${siteOrigin(site)}/wp-admin/post.php?post=${post.id}&action=edit`,
  };
}

/**
 * Update an EXISTING published post in place — used to refresh a decaying post.
 * Mirrors createPost's body (title, content, Rank Math meta, featured image,
 * categories, tags) but POSTs to /posts/{id} and never changes the slug, so the
 * URL and its SEO equity are preserved. Bumping the content also refreshes the
 * post's modified date.
 */
export async function updatePost(
  site: WordPressSite,
  id: number,
  input: DraftInput,
  extra?: { categories?: number[]; tags?: number[] },
): Promise<DraftResult> {
  if (publishDisabled()) {
    throw new Error("Live publishing is disabled (WP_PUBLISH_DISABLED) — refusing to update a post.");
  }
  if (publishDryRun()) {
    return {
      id,
      status: "dry-run",
      link: `${siteOrigin(site)}/?p=${id}&dry-run=1`,
      rankMathApplied: false,
      featuredImageSet: false,
      editUrl: `${siteOrigin(site)}/wp-admin/post.php?post=${id}&action=edit`,
    };
  }

  const meta: Record<string, string> = {};
  if (input.metaTitle) meta.rank_math_title = input.metaTitle;
  if (input.metaDescription) meta.rank_math_description = input.metaDescription;
  if (input.focusKeyword) meta.rank_math_focus_keyword = input.focusKeyword;

  const body: Record<string, unknown> = {
    title: input.title,
    content: input.content,
    status: "publish",
  };
  if (input.featuredMediaId) body.featured_media = input.featuredMediaId;
  if (extra?.categories?.length) body.categories = extra.categories;
  if (extra?.tags?.length) body.tags = extra.tags;
  if (Object.keys(meta).length) body.meta = meta;

  const res = await wpFetch(site, `/posts/${id}`, {
    method: "POST",
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`WordPress returned ${res.status}: ${(await res.text()).slice(0, 240)}`);
  }
  const post = (await res.json()) as {
    id: number;
    status: string;
    link?: string;
    featured_media?: number;
    meta?: Record<string, unknown>;
  };
  return {
    id: post.id,
    status: post.status,
    link: post.link ?? `${siteOrigin(site)}/?p=${post.id}`,
    rankMathApplied: Boolean(input.metaTitle && post.meta?.rank_math_title === input.metaTitle),
    featuredImageSet: Boolean(input.featuredMediaId && post.featured_media === input.featuredMediaId),
    editUrl: `${siteOrigin(site)}/wp-admin/post.php?post=${post.id}&action=edit`,
  };
}

/** Idempotency probe: an existing post with this exact slug, if any. Used to
 * avoid creating a duplicate when a previous publish timed out after WordPress
 * had actually created the post. Returns null on any lookup failure (fail-open
 * only for the lookup — the caller still decides whether to create). */
export async function findPostBySlug(
  site: WordPressSite,
  slug: string,
): Promise<{ id: number; link: string; status: string } | null> {
  if (!slug.trim()) return null;
  const s = encodeURIComponent(slug.trim());
  const fields = "&per_page=1&_fields=id,link,slug,status";
  // Broad check first. Some sites reject the non-public statuses (the application
  // password's user can't read draft/pending/private) with a 400, which would
  // otherwise block publishing entirely — fall back to public posts only. A
  // post created by a timed-out publish is always 'publish', so that is enough.
  let res = await wpFetch(site, `/posts?slug=${s}&status=publish,future,draft,pending,private${fields}`);
  if (!res.ok) {
    res = await wpFetch(site, `/posts?slug=${s}&status=publish${fields}`);
  }
  if (!res.ok) throw new Error(`slug lookup failed (${res.status})`);
  const rows = (await res.json()) as { id: number; link?: string; status: string }[];
  const hit = rows[0];
  if (!hit) return null;
  return { id: hit.id, link: hit.link ?? `${siteOrigin(site)}/?p=${hit.id}`, status: hit.status };
}

/* ── Site inventory & reverse linking (Autopilot) ────────────────── */

export interface SitePage {
  id: number;
  type: "post" | "page";
  url: string;
  title: string;
  excerpt: string;
  status: string;
  categories: number[];
  date: string;
}

/**
 * Reads the site's published posts and pages so the linking agents can pick real
 * internal-link targets, check for cannibalization against existing content, and
 * find reverse-link candidates. Excerpts are stripped of markup. Paginated, with
 * a hard page cap so a large site cannot stall a run.
 */
export async function fetchSiteIndex(
  site: WordPressSite,
  opts: { perType?: number } = {},
): Promise<SitePage[]> {
  const perType = opts.perType ?? 100;
  const out: SitePage[] = [];

  for (const [endpoint, type] of [
    ["/posts", "post"],
    ["/pages", "page"],
  ] as const) {
    let page = 1;
    const maxPages = Math.ceil(perType / 100);
    while (page <= maxPages) {
      const perPage = Math.min(100, perType - (page - 1) * 100);
      if (perPage <= 0) break;
      let res: Response;
      try {
        res = await wpFetch(
          site,
          `${endpoint}?status=publish&per_page=${perPage}&page=${page}&_fields=id,link,title,excerpt,status,categories,date&orderby=date&order=desc`,
        );
      } catch {
        break;
      }
      if (!res.ok) break;
      const rows = (await res.json()) as {
        id: number;
        link: string;
        title?: { rendered?: string };
        excerpt?: { rendered?: string };
        status: string;
        categories?: number[];
        date: string;
      }[];
      if (!Array.isArray(rows) || rows.length === 0) break;
      for (const r of rows) {
        out.push({
          id: r.id,
          type,
          url: r.link,
          title: stripTags(r.title?.rendered ?? ""),
          excerpt: stripTags(r.excerpt?.rendered ?? "").slice(0, 300),
          status: r.status,
          categories: r.categories ?? [],
          date: r.date,
        });
      }
      if (rows.length < perPage) break;
      page++;
    }
  }
  return out;
}

/** Reads a post's raw content (context=edit) and its latest revision id. */
export async function getPostContent(
  site: WordPressSite,
  id: number,
): Promise<{ content: string; revisionId?: number } | null> {
  const res = await wpFetch(site, `/posts/${id}?context=edit`);
  if (!res.ok) return null;
  const post = (await res.json()) as { content?: { raw?: string } };
  const content = post.content?.raw ?? "";
  let revisionId: number | undefined;
  try {
    const rev = await wpFetch(site, `/posts/${id}/revisions?per_page=1&_fields=id`);
    if (rev.ok) {
      const revs = (await rev.json()) as { id: number }[];
      revisionId = revs[0]?.id;
    }
  } catch {
    // revisions are a nicety for rollback, not required
  }
  return { content, revisionId };
}

/* ── Taxonomies (categories & tags) ──────────────────────────────── */

export interface Taxonomy {
  id: number;
  name: string;
  slug: string;
}

async function fetchTaxonomy(
  site: WordPressSite,
  kind: "categories" | "tags",
): Promise<Taxonomy[]> {
  const out: Taxonomy[] = [];
  for (let page = 1; page <= 5; page++) {
    let res: Response;
    try {
      res = await wpFetch(
        site,
        `/${kind}?per_page=100&page=${page}&_fields=id,name,slug&orderby=count&order=desc`,
      );
    } catch {
      break;
    }
    if (!res.ok) break;
    const rows = (await res.json()) as Taxonomy[];
    if (!Array.isArray(rows) || rows.length === 0) break;
    out.push(...rows.map((r) => ({ id: r.id, name: r.name, slug: r.slug })));
    if (rows.length < 100) break;
  }
  return out;
}

export const fetchCategories = (site: WordPressSite) => fetchTaxonomy(site, "categories");
export const fetchTags = (site: WordPressSite) => fetchTaxonomy(site, "tags");

/**
 * Resolves tag names to ids, creating any that do not exist yet (tags are meant
 * to proliferate). Unknown/failed creates are skipped rather than failing the
 * whole publish.
 */
export async function ensureTags(
  site: WordPressSite,
  names: string[],
): Promise<number[]> {
  const wanted = names.map((n) => n.trim()).filter(Boolean).slice(0, 10);
  if (!wanted.length) return [];
  const existing = await fetchTags(site).catch(() => [] as Taxonomy[]);
  const byName = new Map(existing.map((t) => [t.name.toLowerCase(), t.id]));
  const ids: number[] = [];
  for (const name of wanted) {
    const hit = byName.get(name.toLowerCase());
    if (hit) {
      ids.push(hit);
      continue;
    }
    try {
      const res = await wpFetch(site, "/tags", {
        method: "POST",
        body: JSON.stringify({ name }),
      });
      if (res.ok) {
        const created = (await res.json()) as { id: number };
        if (created.id) ids.push(created.id);
      }
    } catch {
      // skip a tag we could not create
    }
  }
  return ids;
}

/** Best match of a category name against existing categories (exact, then loose). */
export function matchCategory(
  categories: Taxonomy[],
  name: string | undefined,
): number | undefined {
  if (!name?.trim()) return undefined;
  const n = name.trim().toLowerCase();
  const exact = categories.find((c) => c.name.toLowerCase() === n);
  if (exact) return exact.id;
  // Loose match, but WHOLE-WORD and length-guarded — a bare substring match let a
  // short category like "IT" match "Remote monitoring" (mon·it·oring) and file the
  // post under the wrong category. Require the name to appear as a full word, and
  // ignore very short names where an accidental word match is still too likely.
  const hasWord = (haystack: string, needle: string) => {
    if (needle.length < 4) return false;
    const esc = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?:^|\\s)${esc}(?:$|\\s)`).test(haystack);
  };
  const loose = categories.find((c) => {
    const cn = c.name.toLowerCase();
    return hasWord(n, cn) || hasWord(cn, n);
  });
  return loose?.id;
}

/** Rendered content of a post OR page, for parsing internal links (content graph). */
export async function getEntryContent(
  site: WordPressSite,
  type: "post" | "page",
  id: number,
): Promise<string | null> {
  const endpoint = type === "page" ? "/pages" : "/posts";
  const res = await wpFetch(site, `${endpoint}/${id}?_fields=content`);
  if (!res.ok) return null;
  const entry = (await res.json()) as { content?: { rendered?: string } };
  return entry.content?.rendered ?? "";
}

/** Overwrites a post's content. Used only to add reverse internal links. */
export async function updatePostContent(
  site: WordPressSite,
  id: number,
  content: string,
): Promise<boolean> {
  const res = await wpFetch(site, `/posts/${id}`, {
    method: "POST",
    body: JSON.stringify({ content }),
  });
  return res.ok;
}

function stripTags(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&hellip;/g, "…")
    .replace(/&#8217;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
