import type { AppConfig } from "./types";

/**
 * Google OAuth for DATA access (Analytics + Search Console, and Gmail sending) —
 * separate from the sign-in flow in lib/google.ts. Uses dashboard-configured
 * client ids/secrets, requests offline access to get a refresh token, and
 * exchanges that refresh token for short-lived access tokens when calling APIs.
 */

export const GOOGLE_DATA_SCOPES = [
  "https://www.googleapis.com/auth/analytics.readonly",
  "https://www.googleapis.com/auth/webmasters.readonly",
  "https://www.googleapis.com/auth/userinfo.email",
];

export interface OAuthClient {
  clientId: string;
  clientSecret: string;
}

/* ── Generic helpers (any Google OAuth client + scopes) ─────────────── */

export function googleAuthUrl(
  client: OAuthClient,
  redirectUri: string,
  state: string,
  scopes: string[],
): string {
  const params = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: scopes.join(" "),
    state,
    access_type: "offline",
    prompt: "consent", // force a refresh_token every time
    include_granted_scopes: "true",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export async function exchangeGoogleCode(
  client: OAuthClient,
  code: string,
  redirectUri: string,
): Promise<{ refreshToken: string; email?: string }> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: client.clientId,
      client_secret: client.clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }).toString(),
  });
  if (!res.ok) {
    throw new Error(`Google token exchange failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
  }
  const data = (await res.json()) as { refresh_token?: string; access_token?: string; id_token?: string };
  if (!data.refresh_token) {
    throw new Error(
      "Google did not return a refresh token. Remove BrandPilot from your Google account's third-party access and connect again (needs the consent screen).",
    );
  }
  let email: string | undefined;
  if (data.id_token) {
    try {
      const payload = JSON.parse(
        Buffer.from(data.id_token.split(".")[1], "base64url").toString(),
      ) as { email?: string };
      email = payload.email;
    } catch {
      /* email is a nicety */
    }
  }
  if (!email && data.access_token) {
    try {
      const info = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
        headers: { authorization: `Bearer ${data.access_token}` },
      });
      if (info.ok) email = ((await info.json()) as { email?: string }).email;
    } catch {
      /* email is a nicety */
    }
  }
  return { refreshToken: data.refresh_token, email };
}

export async function refreshGoogleAccessToken(
  client: OAuthClient,
  refreshToken: string,
): Promise<string> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: client.clientId,
      client_secret: client.clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }).toString(),
  });
  if (!res.ok) {
    throw new Error(`Google token refresh failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
  }
  const data = (await res.json()) as { access_token?: string };
  if (!data.access_token) throw new Error("Google returned no access token.");
  return data.access_token;
}

/* ── Analytics + Search Console client ─────────────────────────────── */

function dataClient(config: AppConfig): OAuthClient {
  return {
    clientId: config.googleClientId || process.env.GOOGLE_CLIENT_ID || "",
    clientSecret: config.googleClientSecret || process.env.GOOGLE_CLIENT_SECRET || "",
  };
}

export function googleDataConfigured(config: AppConfig): boolean {
  const c = dataClient(config);
  return Boolean(c.clientId && c.clientSecret);
}

export function dataAuthUrl(config: AppConfig, redirectUri: string, state: string): string {
  return googleAuthUrl(dataClient(config), redirectUri, state, GOOGLE_DATA_SCOPES);
}

export function exchangeCodeForTokens(
  config: AppConfig,
  code: string,
  redirectUri: string,
): Promise<{ refreshToken: string; email?: string }> {
  return exchangeGoogleCode(dataClient(config), code, redirectUri);
}

/** Exchanges the stored refresh token for a fresh access token. */
export async function getAccessToken(config: AppConfig): Promise<string> {
  const refreshToken = config.google?.refreshToken;
  if (!refreshToken) throw new Error("Google is not connected.");
  return refreshGoogleAccessToken(dataClient(config), refreshToken);
}
