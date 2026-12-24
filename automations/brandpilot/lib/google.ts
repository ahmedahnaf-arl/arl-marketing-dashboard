/**
 * Google Sign-In (OAuth 2.0 authorization code flow). We are a confidential
 * client, so the code is exchanged for tokens over Google's TLS token endpoint;
 * the returned id_token is authentic by that channel — we still check its
 * audience, issuer and expiry before trusting the claims.
 */

// Google OAuth credentials come from the environment only. Set GOOGLE_CLIENT_ID
// and GOOGLE_CLIENT_SECRET on the deployment; without them, Google sign-in is
// disabled (googleConfigured() returns false).
function clientId(): string {
  return process.env.GOOGLE_CLIENT_ID ?? "";
}
function clientSecret(): string {
  return process.env.GOOGLE_CLIENT_SECRET ?? "";
}

export function googleConfigured(): boolean {
  return Boolean(clientId() && clientSecret());
}

export function googleAuthUrl(redirectUri: string, state: string): string {
  const params = new URLSearchParams({
    client_id: clientId(),
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state,
    access_type: "online",
    prompt: "select_account",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export interface GoogleProfile {
  googleId: string;
  email: string;
  name?: string;
  emailVerified: boolean;
}

export async function exchangeGoogleCode(
  code: string,
  redirectUri: string,
): Promise<GoogleProfile> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId(),
      client_secret: clientSecret(),
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }).toString(),
  });
  if (!res.ok) {
    throw new Error(
      `Google token exchange failed: ${res.status} ${await res.text()}`,
    );
  }
  const data = (await res.json()) as { id_token?: string };
  if (!data.id_token) throw new Error("No id_token returned by Google.");

  const payloadB64 = data.id_token.split(".")[1];
  const payload = JSON.parse(
    Buffer.from(payloadB64, "base64url").toString(),
  ) as {
    sub: string;
    email: string;
    email_verified?: boolean;
    name?: string;
    aud: string;
    iss: string;
    exp: number;
  };

  if (payload.aud !== clientId()) {
    throw new Error("Google token audience mismatch.");
  }
  const iss = payload.iss.replace(/^https?:\/\//, "");
  if (iss !== "accounts.google.com") {
    throw new Error("Google token issuer invalid.");
  }
  if (payload.exp < Math.floor(Date.now() / 1000)) {
    throw new Error("Google token expired.");
  }
  if (!payload.email) throw new Error("Google account has no email.");

  return {
    googleId: payload.sub,
    email: payload.email,
    name: payload.name,
    emailVerified: Boolean(payload.email_verified),
  };
}
