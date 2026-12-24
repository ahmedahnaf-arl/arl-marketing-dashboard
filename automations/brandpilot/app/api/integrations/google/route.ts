import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConfig } from "@/lib/store";
import { baseUrl } from "@/lib/oauth";
import { dataAuthUrl, googleDataConfigured } from "@/lib/google-oauth";

export const runtime = "nodejs";

/** Starts the Google Analytics + Search Console connect flow. */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const config = await getConfig(user.id);
  const base = baseUrl(request);
  if (!googleDataConfigured(config)) {
    return NextResponse.redirect(new URL("/settings?gerror=noclient", base));
  }
  const state = crypto.randomBytes(16).toString("hex");
  const redirectUri = `${base}/api/integrations/google/callback`;
  const res = NextResponse.redirect(dataAuthUrl(config, redirectUri, state));
  res.cookies.set("gd_state", state, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 600,
  });
  return res;
}
