import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConfig, redactConfig, saveConfig } from "@/lib/store";
import { isValidTimezone } from "@/lib/timezone";
import type { AppConfig, BrandProfile } from "@/lib/types";

export const runtime = "nodejs";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const config = await getConfig(user.id);
  return NextResponse.json(redactConfig(config));
}

export async function PUT(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await request.json()) as Partial<AppConfig>;
  const current = await getConfig(user.id);

  // "__SET__" is the placeholder the client sends back for an unchanged key —
  // never let it overwrite the real secret.
  const anthropicApiKey =
    body.anthropicApiKey === undefined || body.anthropicApiKey === "__SET__"
      ? current.anthropicApiKey
      : body.anthropicApiKey;
  const openaiApiKey =
    body.openaiApiKey === undefined || body.openaiApiKey === "__SET__"
      ? current.openaiApiKey
      : body.openaiApiKey;
  const deepseekApiKey =
    body.deepseekApiKey === undefined || body.deepseekApiKey === "__SET__"
      ? current.deepseekApiKey
      : body.deepseekApiKey;

  const ahrefsApiKey =
    body.ahrefsApiKey === undefined || body.ahrefsApiKey === "__SET__"
      ? current.ahrefsApiKey
      : body.ahrefsApiKey;
  const openseoApiKey =
    body.openseoApiKey === undefined || body.openseoApiKey === "__SET__"
      ? current.openseoApiKey
      : body.openseoApiKey;
  const magnificApiKey =
    body.magnificApiKey === undefined || body.magnificApiKey === "__SET__"
      ? current.magnificApiKey
      : body.magnificApiKey;
  const googleClientId =
    body.googleClientId === undefined ? current.googleClientId : body.googleClientId;
  const googleClientSecret =
    body.googleClientSecret === undefined || body.googleClientSecret === "__SET__"
      ? current.googleClientSecret
      : body.googleClientSecret;
  const gmailClientId =
    body.gmailClientId === undefined ? current.gmailClientId : body.gmailClientId;
  const gmailClientSecret =
    body.gmailClientSecret === undefined || body.gmailClientSecret === "__SET__"
      ? current.gmailClientSecret
      : body.gmailClientSecret;

  // Daily email report: keep only plausible addresses, a valid HH:MM and a real
  // IANA timezone so the scheduler tick never trips over bad input.
  const digestIn = body.emailDigest ?? current.emailDigest;
  const emailDigest = digestIn
    ? {
        enabled: Boolean(digestIn.enabled),
        recipients: (digestIn.recipients ?? [])
          .map((r) => r.trim())
          .filter((r) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r))
          .slice(0, 20),
        timeOfDay: /^([01]\d|2[0-3]):[0-5]\d$/.test(digestIn.timeOfDay ?? "")
          ? digestIn.timeOfDay
          : "09:00",
        timezone:
          digestIn.timezone && isValidTimezone(digestIn.timezone)
            ? digestIn.timezone
            : "Asia/Dhaka",
      }
    : undefined;

  // Same placeholder rule per site — never let "__SET__" overwrite a real secret.
  const wordpressSites = (body.wordpressSites ?? current.wordpressSites).map(
    (site) => {
      const existing = current.wordpressSites.find((s) => s.id === site.id);
      const password =
        site.applicationPassword === undefined ||
        site.applicationPassword === "__SET__"
          ? (existing?.applicationPassword ?? "")
          : site.applicationPassword;
      return { ...site, applicationPassword: password };
    },
  );

  const headlessSites = (body.headlessSites ?? current.headlessSites).map(
    (site) => {
      const existing = current.headlessSites.find((s) => s.id === site.id);
      const token =
        site.token === undefined || site.token === "__SET__"
          ? (existing?.token ?? "")
          : site.token;
      // Custom headers: drop blank-key rows; a "__SET__" value means unchanged,
      // so restore the stored secret for that header (matched by key).
      const headers = (site.headers ?? [])
        .filter((h) => h.key?.trim())
        .map((h) => {
          if (h.value !== "__SET__") return { key: h.key.trim(), value: h.value ?? "" };
          const prev = existing?.headers?.find((e) => e.key === h.key.trim());
          return { key: h.key.trim(), value: prev?.value ?? "" };
        });
      return { ...site, token, headers };
    },
  );

  // A brand template image sent as "__SET__" is unchanged — restore the stored
  // base64 so the client never has to re-upload megabytes on every save (the
  // bloated payload is what broke Settings saves once a few brands had templates).
  const mergeBrandTemplate = (b: BrandProfile): BrandProfile => {
    if (b.template?.imageDataUrl !== "__SET__") return b;
    const prev = current.brandProfiles.find((x) => x.id === b.id);
    if (prev?.template?.imageDataUrl) {
      return { ...b, template: { ...b.template, imageDataUrl: prev.template.imageDataUrl } };
    }
    const { template: _omit, ...rest } = b;
    return rest;
  };
  const brandProfiles = (
    body.brandProfiles?.length ? body.brandProfiles : current.brandProfiles
  ).map(mergeBrandTemplate);

  const next: AppConfig = {
    anthropicApiKey,
    openaiApiKey,
    deepseekApiKey,
    ahrefsApiKey,
    openseoApiKey,
    magnificApiKey,
    wordpressSites,
    headlessSites,
    brandProfiles,
    agents: { ...current.agents, ...(body.agents ?? {}) },
    autopilot: body.autopilot ?? current.autopilot ?? {},
    googleClientId,
    googleClientSecret,
    // The Google / Gmail connections are set by the OAuth callbacks, never by the form.
    google: current.google,
    gmailClientId,
    gmailClientSecret,
    gmail: current.gmail,
    emailDigest,
  };

  try {
    await saveConfig(user.id, next);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Could not save settings." },
      { status: 500 },
    );
  }
  return NextResponse.json(redactConfig(next));
}
