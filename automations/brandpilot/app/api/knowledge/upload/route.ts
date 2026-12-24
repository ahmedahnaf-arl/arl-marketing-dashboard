import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConfig } from "@/lib/store";
import { ingestKnowledgeZip } from "@/lib/knowledge";
import { logActivity } from "@/lib/activity";

export const runtime = "nodejs";
export const maxDuration = 300;

const MAX_BYTES = 60 * 1024 * 1024;

/** Upload a .zip of markdown knowledge units; replaces the existing corpus. */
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
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No zip file provided." }, { status: 400 });
  }
  if (!/\.zip$/i.test(file.name)) {
    return NextResponse.json({ error: "Please upload a .zip of the knowledge folder." }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: "Zip is larger than 60MB." }, { status: 400 });
  }

  try {
    const config = await getConfig(user.id);
    const buffer = Buffer.from(await file.arrayBuffer());
    const result = await ingestKnowledgeZip(user.id, config, buffer, file.name);
    await logActivity({
      ownerId: user.id,
      level: "success",
      category: "settings",
      message: `Knowledge base ingested from ${file.name}: ${result.units} units across ${result.products.length} products${result.embedded ? " (embedded)" : ""}.`,
    });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not read the zip." },
      { status: 422 },
    );
  }
}
