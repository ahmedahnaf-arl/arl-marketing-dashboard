import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConfig, saveConfig } from "@/lib/store";
import { baseUrl } from "@/lib/oauth";
import { exchangeCodeForTokens } from "@/lib/google-oauth";

export const runtime = "nodejs";

/** Google redirects back here after the connect consent. */
export async function GET(request: Request) {
  const base = baseUrl(request);
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login", base));

  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const store = await cookies();
  const cookieState = store.get("gd_state")?.value;

  const done = (params: string) => {
    const res = NextResponse.redirect(new URL(`/settings?${params}`, base));
    res.cookies.delete("gd_state");
    return res;
  };

  if (url.searchParams.get("error") || !code || !state || state !== cookieState) {
    return done("gerror=denied");
  }

  try {
    const config = await getConfig(user.id);
    const { refreshToken, email } = await exchangeCodeForTokens(
      config,
      code,
      `${base}/api/integrations/google/callback`,
    );
    config.google = { refreshToken, email, connectedAt: new Date().toISOString() };
    await saveConfig(user.id, config);
    return done("connected=google");
  } catch (error) {
    return done(`gerror=${encodeURIComponent(error instanceof Error ? error.message.slice(0, 80) : "failed")}`);
  }
}
