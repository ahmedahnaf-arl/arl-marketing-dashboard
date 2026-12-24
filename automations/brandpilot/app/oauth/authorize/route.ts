import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { baseUrl, createAuthCode, getClient } from "@/lib/oauth";

export const runtime = "nodejs";

/**
 * Authorization endpoint. Requires a BrandPilot login, then shows a consent
 * screen; on approval it issues a single-use authorization code bound to the
 * user and PKCE challenge, and redirects back to the client.
 */

function errorPage(message: string): Response {
  return new Response(consentHtml({ error: message }), {
    status: 400,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const p = url.searchParams;
  const clientId = p.get("client_id") ?? "";
  const redirectUri = p.get("redirect_uri") ?? "";
  const responseType = p.get("response_type") ?? "";
  const codeChallengeMethod = p.get("code_challenge_method") ?? "";

  const client = await getClient(clientId);
  if (!client) return errorPage("Unknown client_id.");
  if (!client.redirectUris.includes(redirectUri)) {
    return errorPage("redirect_uri is not registered for this client.");
  }
  if (responseType !== "code") return errorPage("response_type must be 'code'.");
  if (p.get("code_challenge") && codeChallengeMethod !== "S256") {
    return errorPage("Only PKCE method S256 is supported.");
  }

  // Not logged in → send to login, then straight back here.
  const user = await getCurrentUser();
  if (!user) {
    const next = encodeURIComponent(url.pathname + url.search);
    return NextResponse.redirect(
      new URL(`/login?next=${next}`, baseUrl(request)),
    );
  }

  return new Response(
    consentHtml({
      username: user.username,
      clientName: client.clientName || clientId,
      params: {
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: responseType,
        scope: p.get("scope") ?? "",
        state: p.get("state") ?? "",
        code_challenge: p.get("code_challenge") ?? "",
        code_challenge_method: codeChallengeMethod,
      },
    }),
    { headers: { "content-type": "text/html; charset=utf-8" } },
  );
}

export async function POST(request: Request) {
  const form = await request.formData();
  const clientId = String(form.get("client_id") ?? "");
  const redirectUri = String(form.get("redirect_uri") ?? "");
  const state = String(form.get("state") ?? "");
  const codeChallenge = String(form.get("code_challenge") ?? "");
  const decision = String(form.get("decision") ?? "");

  const client = await getClient(clientId);
  if (!client || !client.redirectUris.includes(redirectUri)) {
    return errorPage("Invalid client or redirect_uri.");
  }
  const user = await getCurrentUser();
  if (!user) return errorPage("Session expired — please sign in again.");

  const back = new URL(redirectUri);
  if (decision !== "approve") {
    back.searchParams.set("error", "access_denied");
    if (state) back.searchParams.set("state", state);
    return NextResponse.redirect(back);
  }

  const code = await createAuthCode({
    clientId,
    userId: user.id,
    redirectUri,
    codeChallenge: codeChallenge || null,
  });
  back.searchParams.set("code", code);
  if (state) back.searchParams.set("state", state);
  return NextResponse.redirect(back);
}

/* ── Consent page ─────────────────────────────────────────────────── */

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
}

function consentHtml(opts: {
  error?: string;
  username?: string;
  clientName?: string;
  params?: Record<string, string>;
}): string {
  const hidden = opts.params
    ? Object.entries(opts.params)
        .map(
          ([k, v]) =>
            `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`,
        )
        .join("")
    : "";
  const body = opts.error
    ? `<p class="err">${esc(opts.error)}</p><a href="/">← Back</a>`
    : `<h1>Authorize access</h1>
       <p><b>${esc(opts.clientName || "An app")}</b> wants to connect to BrandPilot
       as <b>${esc(opts.username || "")}</b>. It will be able to generate content
       and read your runs on your behalf.</p>
       <form method="post">${hidden}
         <div class="row">
           <button name="decision" value="approve" class="approve">Approve</button>
           <button name="decision" value="deny" class="deny">Deny</button>
         </div>
       </form>`;
  return `<!doctype html><html><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Authorize — BrandPilot</title>
    <style>
      body{background:#0a0b0d;color:#e6e7e9;font-family:system-ui,sans-serif;
        display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0}
      .card{max-width:400px;padding:32px;border:1px solid #23252a;border-radius:12px;
        background:#111317}
      h1{font-size:19px;margin:0 0 12px}
      p{font-size:13.5px;line-height:1.6;color:#b6b8bc}
      .err{color:#e5736a}
      .row{display:flex;gap:10px;margin-top:22px}
      button{flex:1;padding:10px;border-radius:8px;border:1px solid #2c2f36;
        font-size:13px;font-weight:600;cursor:pointer}
      .approve{background:#d6a550;color:#0a0b0d;border-color:#d6a550}
      .deny{background:transparent;color:#b6b8bc}
      a{color:#d6a550}
    </style></head>
    <body><div class="card">${body}</div></body></html>`;
}
