import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConfig, resolveWordPressSite } from "@/lib/store";
import { fetchCategories } from "@/lib/wordpress";

export const runtime = "nodejs";

/** Returns a site's WordPress categories (for the schedule category picker). */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const siteId = new URL(request.url).searchParams.get("siteId") ?? undefined;
  const config = await getConfig(user.id);
  const site = resolveWordPressSite(config, siteId);
  if (!site) return NextResponse.json({ categories: [] });
  try {
    const categories = await fetchCategories(site);
    return NextResponse.json({ categories });
  } catch (error) {
    return NextResponse.json({
      categories: [],
      error: error instanceof Error ? error.message : "Could not fetch categories",
    });
  }
}
