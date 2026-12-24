import { getCurrentUser } from "@/lib/auth";
import { buildRunDocx } from "@/lib/docx";
import { getRun } from "@/lib/store";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "content-type": "application/json" },
    });
  }
  const { id } = await params;
  const run = await getRun(id, user.id);
  if (!run) {
    return new Response(JSON.stringify({ error: "Run পাওয়া যায়নি" }), {
      status: 404,
      headers: { "content-type": "application/json" },
    });
  }

  const buffer = await buildRunDocx(run);
  const safeTitle = (run.brief.title || "campaign")
    .replace(/[^a-zA-Z0-9ঀ-৿ -]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 60) || "campaign";

  return new Response(new Uint8Array(buffer), {
    headers: {
      "content-type":
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "content-disposition": `attachment; filename="${safeTitle}-${run.id}.docx"`,
    },
  });
}
