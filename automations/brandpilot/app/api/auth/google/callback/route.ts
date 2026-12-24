import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  signSession,
  upsertGoogleUser,
} from "@/lib/auth";
import { exchangeGoogleCode } from "@/lib/google";
import { baseUrl } from "@/lib/oauth";

export const runtime = "nodejs";

/** Google redirects back here with an authorization code. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const oauthError = url.searchParams.get("error");

  const store = await cookies();
  const cookieState = store.get("g_state")?.value;
  const next = store.get("g_next")?.value || "/";

  const base = baseUrl(request);
  const fail = (reason: string) => {
    const res = NextResponse.redirect(new URL(`/login?error=${reason}`, base));
    res.cookies.delete("g_state");
    res.cookies.delete("g_next");
    return res;
  };

  if (oauthError) return fail("google");
  if (!code || !state || !cookieState || state !== cookieState) {
    return fail("google");
  }

  let profile;
  try {
    profile = await exchangeGoogleCode(
      code,
      `${baseUrl(request)}/api/auth/google/callback`,
    );
  } catch {
    return fail("google");
  }
  if (!profile.emailVerified) return fail("email");

  const user = await upsertGoogleUser(profile);

  // Pending (new) accounts still need admin approval before they can enter.
  if (user.status !== "approved") {
    const res = NextResponse.redirect(new URL("/login?pending=1", base));
    res.cookies.delete("g_state");
    res.cookies.delete("g_next");
    return res;
  }

  const token = signSession({ id: user.id, username: user.username });
  const res = NextResponse.redirect(new URL(next, base));
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
  res.cookies.delete("g_state");
  res.cookies.delete("g_next");
  return res;
}
