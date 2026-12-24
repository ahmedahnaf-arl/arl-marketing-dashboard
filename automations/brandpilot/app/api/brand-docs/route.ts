import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { addBrandDocument, listBrandDocumentsMeta, newDocId } from "@/lib/store";
import { extractDocText } from "@/lib/extract-doc";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_BYTES = 15 * 1024 * 1024;

/** Lists a brand's document metadata (no text). */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const brandProfileId = new URL(request.url).searchParams.get("brandProfileId");
  if (!brandProfileId) return NextResponse.json({ documents: [] });
  const documents = await listBrandDocumentsMeta(user.id, brandProfileId);
  return NextResponse.json({ documents });
}

/** Uploads a brand document: extracts text, stores it, returns metadata. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Expected a file upload." }, { status: 400 });
  }
  const file = form.get("file");
  const brandProfileId = String(form.get("brandProfileId") ?? "");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No file provided." }, { status: 400 });
  }
  if (!brandProfileId) {
    return NextResponse.json({ error: "brandProfileId is required." }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: "File is larger than 15MB." }, { status: 400 });
  }

  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    const { text, kind } = await extractDocText(buffer, file.name);
    if (!text.trim()) {
      return NextResponse.json(
        { error: "Could not read any text (is it a scanned/image-only PDF?)." },
        { status: 422 },
      );
    }
    const id = newDocId();
    await addBrandDocument({
      id,
      ownerId: user.id,
      brandProfileId,
      name: file.name,
      kind,
      chars: text.length,
      text,
    });
    const websiteUrl = /(https?:\/\/[^\s)>\]]+)/i.exec(text)?.[1]?.replace(/[.,);]+$/, "");
    return NextResponse.json({ id, name: file.name, kind, chars: text.length, websiteUrl });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not read the file." },
      { status: 422 },
    );
  }
}
