import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConfig } from "@/lib/store";
import { baseUrl } from "@/lib/oauth";
import { gmailAuthUrl, gmailConfigured } from "@/lib/gmail";

export const runtime = "nodejs";

/** Starts the Gmail connect flow (sending the daily email report). */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const config = await getConfig(user.id);
  const base = baseUrl(request);
  if (!gmailConfigured(config)) {
    return NextResponse.redirect(new URL("/settings?gmerror=noclient#email-report", base));
  }
  const state = crypto.randomBytes(16).toString("hex");
  const redirectUri = `${base}/api/integrations/gmail/callback`;
  const res = NextResponse.redirect(gmailAuthUrl(config, redirectUri, state));
  res.cookies.set("gm_state", state, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 600,
  });
  return res;
}
