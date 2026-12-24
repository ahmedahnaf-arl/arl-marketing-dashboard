import { NextResponse } from "next/server";
import { resolveApiKeyUser } from "@/lib/apikeys";
import { getConfig } from "@/lib/store";

export const runtime = "nodejs";

/** GET /api/v1/brands — the caller's brand profiles (for use in a brief). */
export async function GET(request: Request) {
  const user = await resolveApiKeyUser(request);
  if (!user) {
    return NextResponse.json(
      { error: "Invalid or missing API key." },
      { status: 401 },
    );
  }
  const config = await getConfig(user.id);
  return NextResponse.json({
    brands: config.brandProfiles.map((p) => ({
      id: p.id,
      name: p.name,
      websiteUrl: p.websiteUrl,
    })),
  });
}
