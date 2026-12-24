import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConfig } from "@/lib/store";
import { detectContentDecay } from "@/lib/content-decay";

export const runtime = "nodejs";
// GSC scans several posts across two windows; give it room beyond the default.
export const maxDuration = 120;

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const url = new URL(request.url);
  const num = (k: string, fallback: number, min: number, max: number) => {
    const v = Number(url.searchParams.get(k));
    return Number.isFinite(v) && v >= min && v <= max ? v : fallback;
  };

  const config = await getConfig(user.id);
  try {
    const result = await detectContentDecay(user.id, config, {
      days: num("days", 28, 7, 90),
      declinePct: num("declinePct", 20, 5, 90),
    });
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Decay scan failed." },
      { status: 500 },
    );
  }
}
