import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import {
  deleteUnitsBySource,
  getKnowledgeSummary,
  listUnitsBySource,
  listUnitsForProduct,
  type KnowledgeSource,
} from "@/lib/knowledge";

export const runtime = "nodejs";

/** Unit metadata for one product, or for one source ('zip'|'gitlab'|'github'). */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const params = new URL(request.url).searchParams;
  const source = params.get("source");
  if (source === "zip" || source === "gitlab" || source === "github") {
    return NextResponse.json({ units: await listUnitsBySource(user.id, source as KnowledgeSource) });
  }
  const product = params.get("product");
  if (!product) return NextResponse.json({ units: [] });
  return NextResponse.json({ units: await listUnitsForProduct(user.id, product) });
}

/** Remove every unit from one source; keeps the other sources. */
export async function DELETE(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const source = new URL(request.url).searchParams.get("source");
  if (source !== "zip" && source !== "gitlab" && source !== "github") {
    return NextResponse.json({ error: "source must be zip, gitlab, or github." }, { status: 400 });
  }
  await deleteUnitsBySource(user.id, source as KnowledgeSource);
  return NextResponse.json({ ok: true, summary: await getKnowledgeSummary(user.id) });
}
