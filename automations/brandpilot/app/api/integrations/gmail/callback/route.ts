import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConfig, saveConfig } from "@/lib/store";
import { baseUrl } from "@/lib/oauth";
import { exchangeGmailCode } from "@/lib/gmail";
import { logActivity } from "@/lib/activity";

export const runtime = "nodejs";

/** Google redirects back here after the Gmail consent. */
export async function GET(request: Request) {
  const base = baseUrl(request);
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login", base));

  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const store = await cookies();
  const cookieState = store.get("gm_state")?.value;

  const done = (params: string) => {
    const res = NextResponse.redirect(new URL(`/settings?${params}#email-report`, base));
    res.cookies.delete("gm_state");
    return res;
  };

  if (url.searchParams.get("error") || !code || !state || state !== cookieState) {
    return done("gmerror=denied");
  }

  try {
    const config = await getConfig(user.id);
    const { refreshToken, email } = await exchangeGmailCode(
      config,
      code,
      `${base}/api/integrations/gmail/callback`,
    );
    config.gmail = {
      refreshToken,
      email,
      connectedAt: new Date().toISOString(),
      appUrl: base,
    };
    await saveConfig(user.id, config);
    await logActivity({
      ownerId: user.id,
      level: "success",
      category: "settings",
      message: `Gmail connected${email ? ` as ${email}` : ""} for the daily email report.`,
    });
    return done("connected=gmail");
  } catch (error) {
    return done(
      `gmerror=${encodeURIComponent(error instanceof Error ? error.message.slice(0, 120) : "failed")}`,
    );
  }
}
