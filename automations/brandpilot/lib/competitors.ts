import { query } from "./db";
import type { ProductCompetitor } from "./types";

/**
 * Per-product competitor store. Competitors are hybrid: some are extracted from
 * the company knowledge base (`source: "kb"`), some auto-discovered via web
 * search (`source: "discovered"`), and some added by the operator by hand
 * (`source: "manual"`). They are shown in the Knowledge tab and fed to the
 * content-planner's GAP research through `competitorsPromptList`.
 */

export type CompetitorSource = "manual" | "discovered" | "kb";

export interface CompetitorInput {
  name: string;
  url?: string;
  note?: string;
}

function newId(): string {
  return `cmp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function toCompetitor(r: {
  id: string;
  product: string;
  name: string;
  url: string | null;
  source: string;
  note: string | null;
}): ProductCompetitor {
  const source: CompetitorSource =
    r.source === "manual" || r.source === "discovered" || r.source === "kb"
      ? (r.source as CompetitorSource)
      : "manual";
  return {
    id: r.id,
    product: r.product,
    name: r.name,
    url: r.url ?? undefined,
    source,
    note: r.note ?? undefined,
  };
}

export async function listCompetitors(
  ownerId: string,
  product: string,
): Promise<ProductCompetitor[]> {
  const res = await query<{
    id: string;
    product: string;
    name: string;
    url: string | null;
    source: string;
    note: string | null;
  }>(
    `SELECT id, product, name, url, source, note
       FROM product_competitors WHERE owner_id = $1 AND product = $2
       ORDER BY source = 'manual' DESC, name ASC`,
    [ownerId, product],
  );
  return res.rows.map(toCompetitor);
}

/**
 * Bulk upsert. Dedupes on lower(trim(name)). On conflict it never downgrades a
 * manual row to a discovered/kb one, and only overwrites url/note when the new
 * value is non-empty.
 */
export async function upsertCompetitors(
  ownerId: string,
  product: string,
  items: CompetitorInput[],
  source: CompetitorSource,
): Promise<void> {
  const seen = new Set<string>();
  for (const item of items) {
    const name = item.name?.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    await query(
      `INSERT INTO product_competitors (id, owner_id, product, name, url, source, note, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7, now(), now())
       ON CONFLICT (owner_id, product, lower(name)) DO UPDATE SET
         url = COALESCE(NULLIF(EXCLUDED.url, ''), product_competitors.url),
         note = COALESCE(NULLIF(EXCLUDED.note, ''), product_competitors.note),
         source = CASE WHEN product_competitors.source = 'manual' THEN 'manual' ELSE EXCLUDED.source END,
         updated_at = now()`,
      [newId(), ownerId, product, name, item.url?.trim() || null, source, item.note?.trim() || null],
    );
  }
}

/** Add one competitor by hand (source = manual). Returns the merged list. */
export async function addCompetitor(
  ownerId: string,
  product: string,
  input: CompetitorInput,
): Promise<ProductCompetitor[]> {
  await upsertCompetitors(ownerId, product, [input], "manual");
  return listCompetitors(ownerId, product);
}

export async function updateCompetitor(
  ownerId: string,
  id: string,
  patch: { name?: string; url?: string; note?: string },
): Promise<void> {
  const sets: string[] = [];
  const params: unknown[] = [id, ownerId];
  if (patch.name?.trim()) {
    params.push(patch.name.trim());
    sets.push(`name = $${params.length}`);
  }
  if (patch.url !== undefined) {
    params.push(patch.url.trim() || null);
    sets.push(`url = $${params.length}`);
  }
  if (patch.note !== undefined) {
    params.push(patch.note.trim() || null);
    sets.push(`note = $${params.length}`);
  }
  if (!sets.length) return;
  await query(
    `UPDATE product_competitors SET ${sets.join(", ")}, updated_at = now()
       WHERE id = $1 AND owner_id = $2`,
    params,
  );
}

export async function deleteCompetitor(ownerId: string, id: string): Promise<void> {
  await query("DELETE FROM product_competitors WHERE id = $1 AND owner_id = $2", [id, ownerId]);
}

/**
 * The newline-joined competitor list consumed by `buildCompetitorBlock`
 * (lib/pipeline.ts) — "Name — url" per line, capped at 25.
 */
export async function competitorsPromptList(
  ownerId: string,
  product: string,
): Promise<string> {
  const list = await listCompetitors(ownerId, product);
  return list
    .slice(0, 25)
    .map((c) => (c.url ? `${c.name} — ${c.url}` : c.name))
    .join("\n");
}
