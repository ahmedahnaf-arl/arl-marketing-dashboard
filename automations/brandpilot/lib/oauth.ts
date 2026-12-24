import crypto from "node:crypto";
import { query } from "./db";

/**
 * A minimal OAuth 2.1 authorization server for the remote MCP endpoint, built on
 * BrandPilot's existing login/session. Access and refresh tokens are HMAC-signed
 * (no storage); authorization codes are short-lived, single-use rows. Public
 * clients + PKCE only — no client secrets.
 */

function secret(): string {
  const s = process.env.AUTH_SECRET;
  if (!s) throw new Error("AUTH_SECRET is required for OAuth token signing.");
  return s;
}

const ACCESS_TTL = 60 * 60; // 1 hour
const REFRESH_TTL = 60 * 60 * 24 * 30; // 30 days
const CODE_TTL_MS = 5 * 60 * 1000; // 5 minutes

/* ── Signed tokens (access / refresh) ─────────────────────────────── */

type TokenType = "at" | "rt";
interface TokenPayload {
  sub: string; // user id
  cid: string; // client id
  typ: TokenType;
  exp: number;
}

function sign(payload: TokenPayload): string {
  const b64 = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", secret()).update(b64).digest("base64url");
  return `${b64}.${sig}`;
}

function verify(token: string, typ: TokenType): { sub: string; cid: string } | null {
  const [b64, sig] = token.split(".");
  if (!b64 || !sig) return null;
  const expected = crypto
    .createHmac("sha256", secret())
    .update(b64)
    .digest("base64url");
  if (
    sig.length !== expected.length ||
    !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))
  ) {
    return null;
  }
  try {
    const p = JSON.parse(Buffer.from(b64, "base64url").toString()) as TokenPayload;
    if (p.typ !== typ || p.exp < Math.floor(Date.now() / 1000)) return null;
    return { sub: p.sub, cid: p.cid };
  } catch {
    return null;
  }
}

export function issueTokens(userId: string, clientId: string) {
  const now = Math.floor(Date.now() / 1000);
  return {
    access_token: sign({ sub: userId, cid: clientId, typ: "at", exp: now + ACCESS_TTL }),
    refresh_token: sign({ sub: userId, cid: clientId, typ: "rt", exp: now + REFRESH_TTL }),
    token_type: "Bearer",
    expires_in: ACCESS_TTL,
  };
}

/** Validate an access token from an Authorization header — the /mcp gate. */
export function verifyAccessToken(token: string): { userId: string } | null {
  const r = verify(token, "at");
  return r ? { userId: r.sub } : null;
}

export function verifyRefreshToken(
  token: string,
): { userId: string; clientId: string } | null {
  const r = verify(token, "rt");
  return r ? { userId: r.sub, clientId: r.cid } : null;
}

/* ── PKCE ─────────────────────────────────────────────────────────── */

export function verifyPkce(verifier: string, challenge: string): boolean {
  const hashed = crypto
    .createHash("sha256")
    .update(verifier)
    .digest("base64url");
  return hashed === challenge;
}

/* ── Dynamic client registration ──────────────────────────────────── */

export interface OAuthClient {
  id: string;
  clientName: string | null;
  redirectUris: string[];
}

export async function registerClient(
  clientName: string | null,
  redirectUris: string[],
): Promise<OAuthClient> {
  const id = "cli_" + crypto.randomBytes(12).toString("hex");
  await query(
    "INSERT INTO oauth_clients (id, client_name, redirect_uris) VALUES ($1, $2, $3::jsonb)",
    [id, clientName, JSON.stringify(redirectUris)],
  );
  return { id, clientName, redirectUris };
}

export async function getClient(clientId: string): Promise<OAuthClient | null> {
  const res = await query<{
    id: string;
    client_name: string | null;
    redirect_uris: string[];
  }>("SELECT id, client_name, redirect_uris FROM oauth_clients WHERE id = $1", [
    clientId,
  ]);
  const row = res.rows[0];
  return row
    ? { id: row.id, clientName: row.client_name, redirectUris: row.redirect_uris }
    : null;
}

/* ── Authorization codes (short-lived, single-use) ────────────────── */

export async function createAuthCode(params: {
  clientId: string;
  userId: string;
  redirectUri: string;
  codeChallenge: string | null;
}): Promise<string> {
  const code = crypto.randomBytes(24).toString("base64url");
  const expiresAt = new Date(Date.now() + CODE_TTL_MS).toISOString();
  await query(
    `INSERT INTO oauth_codes (code, client_id, user_id, redirect_uri, code_challenge, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      code,
      params.clientId,
      params.userId,
      params.redirectUri,
      params.codeChallenge,
      expiresAt,
    ],
  );
  return code;
}

export interface AuthCodeRow {
  clientId: string;
  userId: string;
  redirectUri: string;
  codeChallenge: string | null;
}

/** Read and delete a code (single-use). Returns null if missing or expired. */
export async function consumeAuthCode(code: string): Promise<AuthCodeRow | null> {
  const res = await query<{
    client_id: string;
    user_id: string;
    redirect_uri: string;
    code_challenge: string | null;
    expires_at: Date;
  }>("DELETE FROM oauth_codes WHERE code = $1 RETURNING *", [code]);
  const row = res.rows[0];
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) return null;
  return {
    clientId: row.client_id,
    userId: row.user_id,
    redirectUri: row.redirect_uri,
    codeChallenge: row.code_challenge,
  };
}

/* ── Base URL (issuer / resource) from the request ────────────────── */

export function baseUrl(request: Request): string {
  const h = request.headers.get("x-forwarded-host") || request.headers.get("host") || "";
  const proto =
    request.headers.get("x-forwarded-proto") ||
    (h.startsWith("localhost") || h.startsWith("127.") ? "http" : "https");
  return `${proto}://${h}`;
}
