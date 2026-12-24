/**
 * Extracts plain text from an uploaded brand document (Markdown, text, PDF, or
 * Word .docx) so it can be injected as brand context for the agents. Old binary
 * .doc is not supported. Text is capped so one file cannot blow up the prompt.
 */

const MAX_CHARS = 120_000;

function clean(text: string): string {
  const t = text.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return t.length > MAX_CHARS ? `${t.slice(0, MAX_CHARS)}\n\n[…truncated…]` : t;
}

export async function extractDocText(
  buffer: Buffer,
  filename: string,
): Promise<{ text: string; kind: string }> {
  const ext = (filename.split(".").pop() || "").toLowerCase();

  if (ext === "pdf") {
    const mod = (await import("pdf-parse")) as unknown as {
      default?: (b: Buffer) => Promise<{ text: string }>;
    };
    const pdf = mod.default ?? (mod as unknown as (b: Buffer) => Promise<{ text: string }>);
    const data = await pdf(buffer);
    return { text: clean(data.text || ""), kind: "pdf" };
  }

  if (ext === "docx") {
    const mammoth = (await import("mammoth")) as unknown as {
      extractRawText: (o: { buffer: Buffer }) => Promise<{ value: string }>;
      default?: { extractRawText: (o: { buffer: Buffer }) => Promise<{ value: string }> };
    };
    const extractRawText = mammoth.extractRawText ?? mammoth.default?.extractRawText;
    if (!extractRawText) throw new Error("Word parser unavailable.");
    const res = await extractRawText({ buffer });
    return { text: clean(res.value || ""), kind: "docx" };
  }

  if (ext === "doc") {
    throw new Error("Old .doc format isn't supported — save it as .docx or PDF and re-upload.");
  }

  // Markdown / plain text / anything else readable as UTF-8.
  return { text: clean(buffer.toString("utf8")), kind: ext || "txt" };
}
