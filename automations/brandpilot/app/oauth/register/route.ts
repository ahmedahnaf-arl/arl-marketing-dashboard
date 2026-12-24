import { NextResponse } from "next/server";
import { registerClient } from "@/lib/oauth";

export const runtime = "nodejs";

const CORS = { "access-control-allow-origin": "*" };

/**
 * RFC 7591 — dynamic client registration. Public clients only (PKCE, no secret),
 * which is what claude.ai / Claude Desktop use.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as {
    client_name?: string;
    redirect_uris?: string[];
  };
  const redirectUris = Array.isArray(body.redirect_uris)
    ? body.redirect_uris.filter((u) => typeof u === "string")
    : [];
  if (redirectUris.length === 0) {
    return NextResponse.json(
      { error: "invalid_redirect_uri", error_description: "redirect_uris required." },
      { status: 400, headers: CORS },
    );
  }

  const client = await registerClient(body.client_name ?? null, redirectUris);
  return NextResponse.json(
    {
      client_id: client.id,
      client_name: client.clientName ?? undefined,
      redirect_uris: client.redirectUris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      client_id_issued_at: Math.floor(Date.now() / 1000),
    },
    { status: 201, headers: CORS },
  );
}

export async function OPTIONS() {
  return new Response(null, { headers: CORS });
}
