import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { addCompetitor, listCompetitors, updateCompetitor } from "@/lib/competitors";

export const runtime = "nodejs";

/** List competitors for one product. */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const product = new URL(request.url).searchParams.get("product");
  if (!product) return NextResponse.json({ competitors: [] });
  return NextResponse.json({ competitors: await listCompetitors(user.id, product) });
}

/** Add a competitor by hand. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as {
    product?: string;
    name?: string;
    url?: string;
    note?: string;
  };
  if (!body.product || !body.name?.trim()) {
    return NextResponse.json({ error: "product and name are required." }, { status: 400 });
  }
  const competitors = await addCompetitor(user.id, body.product, {
    name: body.name,
    url: body.url,
    note: body.note,
  });
  return NextResponse.json({ competitors });
}

/** Edit a competitor's name/url/note. */
export async function PUT(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as {
    id?: string;
    product?: string;
    name?: string;
    url?: string;
    note?: string;
  };
  if (!body.id) return NextResponse.json({ error: "id is required." }, { status: 400 });
  await updateCompetitor(user.id, body.id, { name: body.name, url: body.url, note: body.note });
  const competitors = body.product ? await listCompetitors(user.id, body.product) : [];
  return NextResponse.json({ competitors });
}
