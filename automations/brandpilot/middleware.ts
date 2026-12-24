import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

/**
 * Gate every page and API route behind a valid session. Runs on the edge
 * runtime, so it verifies the HMAC-signed cookie with Web Crypto (Node's
 * `crypto` is not available here) — the same token format lib/auth.ts signs.
 *
 * Unauthenticated: pages redirect to /login, API routes get a 401. The only
 * things reachable without a session are /login and the auth endpoints.
 */

const SESSION_COOKIE = "bp_session";

function hex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function decodePayload(payloadB64: string): { exp?: number } | null {
  try {
    let b64 = payloadB64.replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    const binary = atob(b64);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

async function isValidSession(token: string, secret: string): Promise<boolean> {
  const [payloadB64, sig] = token.split(".");
  if (!payloadB64 || !sig) return false;

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(payloadB64),
  );
  if (!timingSafeEqualHex(sig, hex(mac))) return false;

  const payload = decodePayload(payloadB64);
  if (!payload || typeof payload.exp !== "number") return false;
  return payload.exp >= Date.now() / 1000;
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const secret = process.env.AUTH_SECRET;
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const authed = Boolean(
    secret && token && (await isValidSession(token, secret)),
  );

  const isLogin = pathname === "/login";
  const isSignup = pathname === "/signup";
  const isAuthApi = pathname.startsWith("/api/auth/");
  // The programmatic API, the remote MCP endpoint, and the OAuth surface
  // authenticate inside the route (API key / OAuth), not via a session cookie,
  // so they bypass the session gate here. (/oauth/authorize handles its own
  // login redirect when it needs one.)
  const isPublicApi =
    pathname.startsWith("/api/v1/") ||
    pathname === "/mcp" ||
    // The scheduler heartbeat authenticates with SCHEDULER_SECRET inside the
    // route, so a cron/CronJob can call it with no session cookie.
    pathname === "/api/scheduler/tick" ||
    pathname.startsWith("/oauth/") ||
    pathname.startsWith("/.well-known/");

  if (authed) {
    // Already logged in — no reason to see the login or signup page again.
    if (isLogin || isSignup) return NextResponse.redirect(new URL("/", req.url));
    return NextResponse.next();
  }

  if (isLogin || isSignup || isAuthApi || isPublicApi) {
    return NextResponse.next();
  }

  // A redirect is meaningless to a fetch/API caller — answer with 401.
  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const loginUrl = new URL("/login", req.url);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  // Everything except Next internals and the favicon.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
