import { NextResponse } from "next/server";
import {
  consumeAuthCode,
  issueTokens,
  verifyPkce,
  verifyRefreshToken,
} from "@/lib/oauth";

export const runtime = "nodejs";

const CORS = { "access-control-allow-origin": "*" };

function oauthError(error: string, description?: string, status = 400) {
  return NextResponse.json(
    { error, error_description: description },
    { status, headers: CORS },
  );
}

/** Accept form-encoded (OAuth standard) or JSON bodies. */
async function readParams(request: Request): Promise<Record<string, string>> {
  const ct = request.headers.get("content-type") || "";
  if (ct.includes("application/json")) {
    return (await request.json().catch(() => ({}))) as Record<string, string>;
  }
  const form = await request.formData().catch(() => null);
  if (!form) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of form.entries()) out[k] = String(v);
  return out;
}

export async function POST(request: Request) {
  const p = await readParams(request);
  const grantType = p.grant_type;

  if (grantType === "authorization_code") {
    const { code, redirect_uri, client_id, code_verifier } = p;
    if (!code) return oauthError("invalid_request", "code required");

    const row = await consumeAuthCode(code);
    if (!row) return oauthError("invalid_grant", "code invalid or expired");
    if (client_id && row.clientId !== client_id) {
      return oauthError("invalid_grant", "client mismatch");
    }
    if (redirect_uri && row.redirectUri !== redirect_uri) {
      return oauthError("invalid_grant", "redirect_uri mismatch");
    }
    if (row.codeChallenge) {
      if (!code_verifier || !verifyPkce(code_verifier, row.codeChallenge)) {
        return oauthError("invalid_grant", "PKCE verification failed");
      }
    }
    return NextResponse.json(issueTokens(row.userId, row.clientId), {
      headers: CORS,
    });
  }

  if (grantType === "refresh_token") {
    const r = p.refresh_token ? verifyRefreshToken(p.refresh_token) : null;
    if (!r) return oauthError("invalid_grant", "refresh_token invalid");
    return NextResponse.json(issueTokens(r.userId, r.clientId), {
      headers: CORS,
    });
  }

  return oauthError("unsupported_grant_type", `grant_type: ${grantType}`);
}

export async function OPTIONS() {
  return new Response(null, { headers: CORS });
}
