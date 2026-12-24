import { netFetch } from "./doh";
import type { Article } from "./deliverable";
import { markdownToHtml, type ResolvedMedia } from "./markdown";
import type { HeadlessSite } from "./types";

/**
 * Publisher for non-WordPress sites (Next.js, Laravel, PHP) that read their blog
 * from a headless CMS or a custom JSON endpoint.
 *
 * Unlike WordPress there is no universal content model, so the target is
 * described by a field mapping the user fills in once: which JSON field holds
 * the title, the body, the slug, and so on. The default shape matches Strapi
 * (fields nested under `data`, draft = no `publishedAt`); flip `wrapInData` off
 * and it posts a flat object that suits most custom Laravel/PHP receivers.
 *
 * Images are referenced at their original URLs rather than re-uploaded: a
 * headless CMS has no standard media endpoint, so re-hosting cannot be done
 * generically. The client keeps the pictures wherever they already live.
 */

function authHeaders(site: HeadlessSite): Record<string, string> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (site.token) headers.Authorization = `Bearer ${site.token}`;
  // Custom headers augment (and can override) the defaults — this is how a
  // cookie-auth or x-api-key endpoint is supported. A custom "Authorization" or
  // "Cookie" header wins over the Bearer default above.
  for (const h of site.headers ?? []) {
    const key = h.key?.trim();
    if (key) headers[key] = h.value ?? "";
  }
  return headers;
}

export interface HeadlessCheck {
  ok: boolean;
  message: string;
}

/** GETs the collection endpoint to confirm the URL and token are usable. */
export async function checkConnection(
  site: HeadlessSite,
): Promise<HeadlessCheck> {
  if (!site.apiUrl) {
    return { ok: false, message: "API endpoint URL is required." };
  }
  let res: Response;
  try {
    res = await netFetch(site.apiUrl, { headers: authHeaders(site) });
  } catch (error) {
    const code = (error as { cause?: { code?: string } })?.cause?.code;
    return {
      ok: false,
      message: `Could not reach ${site.apiUrl}${code ? ` (${code})` : ""}.`,
    };
  }
  if (res.status === 401 || res.status === 403) {
    return {
      ok: false,
      message: `The endpoint rejected the token (${res.status}). Check the API token and its permissions.`,
    };
  }
  // 404 on a bare collection URL usually means the path is wrong; 405 means the
  // endpoint exists but does not allow GET, which is fine — POST may still work.
  if (res.status === 404) {
    return {
      ok: false,
      message: `${site.apiUrl} returned 404 — check the collection path.`,
    };
  }
  if (!res.ok && res.status !== 405) {
    return {
      ok: false,
      message: `Endpoint returned ${res.status}: ${(await res.text()).slice(0, 160)}`,
    };
  }
  return { ok: true, message: "Reachable." };
}

export interface HeadlessResult {
  ok: boolean;
  /** The created record's id, when the response exposes one. */
  id?: string | number;
  status: string;
  message: string;
}

/** Extra, non-article values the caller can supply (from the run's POLISH step). */
export interface HeadlessExtras {
  category?: string;
  tag?: string;
}

/**
 * Builds the request body from the field mapping. Only mapped fields with a
 * value are sent. The left side is BrandPilot's source; `m.<x>` is the exact
 * JSON key to send it as, so one mapping serves any Next.js schema. Author,
 * image, canonical and date come from the site config / derived values because
 * BrandPilot does not produce them itself for a headless target. Static fields
 * are applied last so a fixed value always wins.
 */
function buildBody(
  site: HeadlessSite,
  article: Article,
  html: string,
  extras: HeadlessExtras,
): unknown {
  const m = site.fields;
  const fields: Record<string, unknown> = {};
  const set = (key: string | undefined, value: unknown) => {
    if (key && value !== undefined && value !== null && value !== "") fields[key] = value;
  };

  const desc = article.metaDescription;
  set(m.title, article.title);
  set(m.content, html);
  set(m.slug, article.slug);
  set(m.excerpt, desc);
  set(m.metaTitle, article.metaTitle);
  set(m.metaDescription, desc);
  set(m.focusKeyword, article.focusKeyword);
  set(m.subtitle, desc);
  set(m.category, extras.category);
  set(m.tag, extras.tag);
  set(m.author, site.authorName);
  set(m.date, new Date().toISOString().slice(0, 10));
  set(m.image, site.defaultImageUrl);
  set(m.ogImage, site.defaultImageUrl);
  set(m.heroAlt, article.title);
  set(m.ogTitle, article.title);
  set(m.ogDescription, desc);
  if (m.canonicalUrl && site.canonicalBase && article.slug) {
    set(m.canonicalUrl, `${site.canonicalBase.replace(/\/$/, "")}/${article.slug}`);
  }

  // Draft strategy: keep the post unpublished so a human still presses publish,
  // matching the WordPress adapter's draft-only promise.
  if (site.draftStrategy === "publishedAtNull") fields.publishedAt = null;
  else if (site.draftStrategy === "statusDraft") fields.status = "draft";
  else if (site.draftStrategy === "publishedBool") fields.published = false;

  // Constant fields sent verbatim always win (robots, a fixed tag, etc.).
  for (const s of site.staticFields ?? []) {
    const key = s.key?.trim();
    if (key) fields[key] = s.value ?? "";
  }

  return site.wrapInData ? { data: fields } : fields;
}

/** Creates an unpublished post on the headless target. */
export async function createPost(
  site: HeadlessSite,
  article: Article,
  media: Map<number, ResolvedMedia> = new Map(),
  extras: HeadlessExtras = {},
): Promise<HeadlessResult> {
  const html = markdownToHtml(article.markdown, media);
  const body = JSON.stringify(buildBody(site, article, html, extras));

  let res: Response;
  try {
    res = await netFetch(site.apiUrl, {
      method: "POST",
      headers: { ...authHeaders(site), "Content-Type": "application/json" },
      body,
    });
  } catch (error) {
    const code = (error as { cause?: { code?: string } })?.cause?.code;
    throw new Error(
      `Could not reach ${site.apiUrl}${code ? ` (${code})` : ""}. This is a network problem, not a content one.`,
    );
  }

  if (!res.ok) {
    throw new Error(
      `${site.label || site.apiUrl} returned ${res.status}: ${(await res.text()).slice(0, 240)}`,
    );
  }

  // Pull an id out of the common response shapes without assuming any one CMS.
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  const data = (json.data ?? json) as Record<string, unknown>;
  const id =
    (data.id as string | number | undefined) ??
    (data.documentId as string | undefined) ??
    ((data.attributes as Record<string, unknown> | undefined)?.id as
      | string
      | number
      | undefined);

  return {
    ok: true,
    id,
    status: "draft",
    message: id ? `Created record ${id}.` : "Created.",
  };
}
