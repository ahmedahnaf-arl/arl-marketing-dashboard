import OpenAI from "openai";

/**
 * Text embeddings via OpenAI (text-embedding-3-small — 1536 dims, very cheap).
 * Used by the content graph for semantic relatedness: better reverse-link
 * candidates, cannibalization detection and clustering than word overlap. If no
 * OpenAI key is set, callers fall back to lexical matching, so this is an
 * enhancement, never a hard dependency.
 */

export const EMBEDDING_MODEL = "text-embedding-3-small";
const BATCH = 96;

export async function embedTexts(
  apiKey: string,
  texts: string[],
): Promise<number[][]> {
  if (!apiKey) throw new Error("OpenAI key required for embeddings.");
  const client = new OpenAI({ apiKey, maxRetries: 3 });
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += BATCH) {
    const slice = texts.slice(i, i + BATCH).map((t) => t.slice(0, 8000) || " ");
    const res = await client.embeddings.create({
      model: EMBEDDING_MODEL,
      input: slice,
    });
    for (const row of res.data) out.push(row.embedding);
  }
  return out;
}

export async function embedText(apiKey: string, text: string): Promise<number[]> {
  const [v] = await embedTexts(apiKey, [text]);
  return v;
}

/** Cosine similarity of two equal-length vectors. Returns 0 on mismatch. */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a || !b || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom === 0 ? 0 : dot / denom;
}
