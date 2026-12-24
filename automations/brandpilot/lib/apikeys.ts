import crypto from "node:crypto";
import { findUserById, type SessionUser } from "./auth";
import { query } from "./db";

/**
 * API keys let non-browser clients (the MCP server) act as a specific user.
 * The token is high-entropy random, so a fast SHA-256 hash is enough — we store
 * only the hash and show the plaintext once at creation.
 */

const PREFIX = "bpk_";

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export interface ApiKeyInfo {
  id: string;
  label: string | null;
  createdAt: string;
  lastUsedAt: string | null;
}

/** Create a key for a user. Returns the plaintext token ONCE — never stored. */
export async function createApiKey(
  userId: string,
  label?: string,
): Promise<{ token: string; info: ApiKeyInfo }> {
  const token = PREFIX + crypto.randomBytes(24).toString("hex");
  const id = "key_" + crypto.randomBytes(6).toString("hex");
  const res = await query<{ created_at: Date }>(
    `INSERT INTO api_keys (id, user_id, token_hash, label)
       VALUES ($1, $2, $3, $4) RETURNING created_at`,
    [id, userId, hashToken(token), label?.trim() || null],
  );
  return {
    token,
    info: {
      id,
      label: label?.trim() || null,
      createdAt: res.rows[0].created_at.toISOString(),
      lastUsedAt: null,
    },
  };
}

export async function listApiKeys(userId: string): Promise<ApiKeyInfo[]> {
  const res = await query<{
    id: string;
    label: string | null;
    created_at: Date;
    last_used_at: Date | null;
  }>(
    "SELECT id, label, created_at, last_used_at FROM api_keys WHERE user_id = $1 ORDER BY created_at DESC",
    [userId],
  );
  return res.rows.map((r) => ({
    id: r.id,
    label: r.label,
    createdAt: r.created_at.toISOString(),
    lastUsedAt: r.last_used_at ? r.last_used_at.toISOString() : null,
  }));
}

export async function revokeApiKey(
  id: string,
  userId: string,
): Promise<boolean> {
  const res = await query(
    "DELETE FROM api_keys WHERE id = $1 AND user_id = $2",
    [id, userId],
  );
  return (res.rowCount ?? 0) > 0;
}

/**
 * Resolve the user behind an `Authorization: Bearer <token>` header, or null.
 * Updates last_used_at so a key's activity is visible. This is the auth gate for
 * every /api/v1 route.
 */
export async function resolveApiKeyUser(
  request: Request,
): Promise<SessionUser | null> {
  const header = request.headers.get("authorization") || "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  const token = match?.[1]?.trim();
  if (!token || !token.startsWith(PREFIX)) return null;

  const res = await query<{ id: string; user_id: string }>(
    "SELECT id, user_id FROM api_keys WHERE token_hash = $1",
    [hashToken(token)],
  );
  const row = res.rows[0];
  if (!row) return null;

  // Best-effort activity stamp; never block auth on it.
  query("UPDATE api_keys SET last_used_at = now() WHERE id = $1", [
    row.id,
  ]).catch(() => {});

  const user = await findUserById(row.user_id);
  if (!user || user.status !== "approved") return null;
  return { id: user.id, username: user.username };
}
