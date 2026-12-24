/**
 * OpenSEO client. OpenSEO exposes its keyword/SERP data as a *remote MCP server*
 * (Streamable HTTP + JSON-RPC 2.0), not a plain REST API, and bills per credit
 * against DataForSEO underneath. This is a minimal MCP client: it initializes a
 * session, lists the tools, finds the keyword-research tool by name, calls it,
 * and returns the result text plus a best-effort parse of the keyword rows.
 *
 * Docs: https://openseo.so/docs/mcp — endpoint https://app.openseo.so/mcp, auth
 * via `Authorization: Bearer oseo_…`. Tool names are discovered at runtime with
 * `tools/list` so a rename on their side does not break us.
 */

const ENDPOINT =
  process.env.OPENSEO_MCP_URL?.replace(/\/+$/, "") || "https://app.openseo.so/mcp";
const PROTOCOL_VERSION = "2025-06-18";

export interface OpenSeoKeyword {
  keyword: string;
  volume: number | null;
  difficulty: number | null;
  cpc?: number | null;
}

export interface OpenSeoData {
  keywords: OpenSeoKeyword[];
  /** The raw tool text, kept verbatim for the agent when parsing is imperfect. */
  raw: string;
  errors: string[];
}

export class OpenSeoError extends Error {}

interface JsonRpcResponse {
  jsonrpc: "2.0";
  id?: number | string;
  result?: unknown;
  error?: { code: number; message: string };
}

/** One JSON-RPC round trip. Handles both JSON and SSE (text/event-stream). */
async function rpc(
  apiKey: string,
  method: string,
  params: unknown,
  sessionId: string | null,
  id: number,
): Promise<{ response: JsonRpcResponse | null; sessionId: string | null }> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": PROTOCOL_VERSION,
  };
  if (sessionId) headers["Mcp-Session-Id"] = sessionId;

  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    signal: AbortSignal.timeout(60_000),
  });

  const nextSession = res.headers.get("mcp-session-id") ?? sessionId;

  if (!res.ok) {
    const text = await res.text();
    throw new OpenSeoError(`${method} → ${res.status} ${text.slice(0, 200)}`);
  }

  // A notification (like notifications/initialized) gets 202 with no body.
  if (res.status === 202) return { response: null, sessionId: nextSession };

  const contentType = res.headers.get("content-type") ?? "";
  const text = await res.text();

  const response = contentType.includes("text/event-stream")
    ? parseSse(text)
    : (JSON.parse(text) as JsonRpcResponse);

  return { response, sessionId: nextSession };
}

/** Pulls the JSON-RPC payload out of an SSE stream body. */
function parseSse(body: string): JsonRpcResponse | null {
  const dataLines = body
    .split(/\r?\n/)
    .filter((l) => l.startsWith("data:"))
    .map((l) => l.slice(5).trim())
    .filter(Boolean);
  for (let i = dataLines.length - 1; i >= 0; i--) {
    try {
      const parsed = JSON.parse(dataLines[i]) as JsonRpcResponse;
      if (parsed.jsonrpc) return parsed;
    } catch {
      // keep looking back through the stream
    }
  }
  return null;
}

interface McpTool {
  name: string;
  description?: string;
  inputSchema?: { properties?: Record<string, unknown> };
}

/** The tool whose name/description best matches keyword research. */
function pickKeywordTool(tools: McpTool[]): McpTool | undefined {
  const score = (t: McpTool) => {
    const hay = `${t.name} ${t.description ?? ""}`.toLowerCase();
    if (/keyword[_-]?research/.test(hay)) return 3;
    if (hay.includes("keyword") && (hay.includes("volume") || hay.includes("research")))
      return 2;
    if (hay.includes("keyword")) return 1;
    return 0;
  };
  return [...tools].sort((a, b) => score(b) - score(a)).find((t) => score(t) > 0);
}

/** Reads the seed-argument key from a tool's schema (seed / keyword / query…). */
function seedArgName(tool: McpTool): string {
  const keys = Object.keys(tool.inputSchema?.properties ?? {});
  return (
    keys.find((k) => /^(seed|keyword|query|term)s?$/i.test(k)) ??
    keys[0] ??
    "keyword"
  );
}

function textFromToolResult(result: unknown): string {
  const content = (result as { content?: unknown[] })?.content;
  if (!Array.isArray(content)) return typeof result === "string" ? result : JSON.stringify(result ?? "");
  return content
    .map((c) => {
      const block = c as { type?: string; text?: string };
      if (block.type === "text" && typeof block.text === "string") return block.text;
      return typeof block.text === "string" ? block.text : "";
    })
    .filter(Boolean)
    .join("\n");
}

/** Best-effort extraction of keyword/volume/difficulty rows from tool text. */
function parseKeywords(text: string): OpenSeoKeyword[] {
  // 1. JSON with a keywords array (possibly wrapped in ```json fences).
  const jsonRows = parseJsonKeywords(stripFences(text));
  if (jsonRows.length) return jsonRows.slice(0, 40);

  // 2. Markdown / pipe table (a very common MCP text format).
  const tableRows = parseTableKeywords(text);
  if (tableRows.length) return tableRows.slice(0, 40);

  return [];
}

const stripFences = (t: string) =>
  t.replace(/```[a-z]*\s*/gi, "").replace(/```/g, "").trim();

function parseJsonKeywords(text: string): OpenSeoKeyword[] {
  const out: OpenSeoKeyword[] = [];
  try {
    const json = JSON.parse(text) as unknown;
    for (const row of findKeywordArray(json)) {
      const r = row as Record<string, unknown>;
      const keyword = String(
        r.keyword ?? r.term ?? r.query ?? r.text ?? r.name ?? "",
      ).trim();
      if (!keyword) continue;
      out.push({
        keyword,
        volume: numOrNull(
          r.volume ?? r.search_volume ?? r.searchVolume ?? r.vol ?? r.sv,
        ),
        difficulty: numOrNull(
          r.difficulty ?? r.keyword_difficulty ?? r.kd ?? r.competition,
        ),
        cpc: numOrNull(r.cpc),
      });
    }
  } catch {
    // not JSON
  }
  return out;
}

/** Parses a pipe/markdown table, mapping columns by header name. */
function parseTableKeywords(text: string): OpenSeoKeyword[] {
  const lines = text.split(/\r?\n/).filter((l) => l.includes("|"));
  if (lines.length < 2) return [];

  const cells = (l: string) =>
    l.replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|").map((c) => c.trim());

  // Find the header row (contains "keyword"); the row after it is the separator.
  const headerIdx = lines.findIndex((l) => /keyword|term|query/i.test(l));
  if (headerIdx === -1) return [];
  const header = cells(lines[headerIdx]).map((h) => h.toLowerCase());
  const col = (re: RegExp) => header.findIndex((h) => re.test(h));
  const kwCol = col(/keyword|term|query/);
  const volCol = col(/volume|search|\bsv\b|\bvol\b/);
  const diffCol = col(/difficult|\bkd\b|competition/);
  const cpcCol = col(/cpc/);
  if (kwCol === -1) return [];

  const out: OpenSeoKeyword[] = [];
  for (let i = headerIdx + 1; i < lines.length; i++) {
    const c = cells(lines[i]);
    // Skip the |---|---| separator row.
    if (c.every((x) => /^:?-{2,}:?$/.test(x) || x === "")) continue;
    const keyword = c[kwCol];
    if (!keyword || /^:?-+:?$/.test(keyword)) continue;
    out.push({
      keyword,
      volume: volCol >= 0 ? numOrNull(c[volCol]) : null,
      difficulty: diffCol >= 0 ? numOrNull(c[diffCol]) : null,
      cpc: cpcCol >= 0 ? numOrNull(c[cpcCol]) : null,
    });
  }
  return out;
}

function findKeywordArray(json: unknown): unknown[] {
  if (Array.isArray(json)) return json;
  if (json && typeof json === "object") {
    const obj = json as Record<string, unknown>;
    for (const key of ["keywords", "data", "results", "rows"]) {
      if (Array.isArray(obj[key])) return obj[key] as unknown[];
    }
    for (const v of Object.values(obj)) {
      if (Array.isArray(v)) return v;
    }
  }
  return [];
}

const numOrNull = (v: unknown): number | null => {
  const n = typeof v === "string" ? parseFloat(v.replace(/[,%$]/g, "")) : (v as number);
  return typeof n === "number" && !Number.isNaN(n) ? n : null;
};

/**
 * Runs keyword research through OpenSEO. Throws OpenSeoError on transport/auth
 * failure (so the caller can fall back to Ahrefs), returns partial data with a
 * populated `errors` array for softer problems.
 */
export async function fetchOpenSeoKeywords(opts: {
  apiKey: string;
  seedKeyword: string;
  country?: string;
}): Promise<OpenSeoData> {
  const { apiKey, seedKeyword, country } = opts;
  let session: string | null = null;
  let id = 1;

  // 1. initialize
  const init = await rpc(
    apiKey,
    "initialize",
    {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "brandpilot-autopilot", version: "1.0.0" },
    },
    session,
    id++,
  );
  session = init.sessionId;
  if (init.response?.error) {
    throw new OpenSeoError(`initialize: ${init.response.error.message}`);
  }

  // 2. initialized notification (best effort)
  await rpc(apiKey, "notifications/initialized", {}, session, id++).catch(() => {});

  // 3. list tools
  const list = await rpc(apiKey, "tools/list", {}, session, id++);
  const tools = ((list.response?.result as { tools?: McpTool[] })?.tools ?? []) as McpTool[];
  const tool = pickKeywordTool(tools);
  if (!tool) {
    throw new OpenSeoError(
      `No keyword tool found on OpenSEO MCP (got: ${tools.map((t) => t.name).join(", ") || "none"}).`,
    );
  }

  // 4. call it
  const argName = seedArgName(tool);
  const args: Record<string, unknown> = { [argName]: seedKeyword };
  const schemaKeys = Object.keys(tool.inputSchema?.properties ?? {});
  if (country && schemaKeys.some((k) => /country|location|region/i.test(k))) {
    const key = schemaKeys.find((k) => /country|location|region/i.test(k))!;
    args[key] = country;
  }

  const call = await rpc(
    apiKey,
    "tools/call",
    { name: tool.name, arguments: args },
    session,
    id++,
  );
  if (call.response?.error) {
    return { keywords: [], raw: "", errors: [call.response.error.message] };
  }

  const raw = textFromToolResult(call.response?.result);
  const errors: string[] = [];
  const isError = (call.response?.result as { isError?: boolean })?.isError;
  const keywords = parseKeywords(raw);

  // The tool can return a short error token as its text (e.g. "FORBIDDEN",
  // "UNAUTHORIZED") when the key/plan lacks permission or credit for it. Treat
  // that as a failure rather than feeding a meaningless string to the agent.
  const looksLikeError =
    keywords.length === 0 &&
    raw.trim().length <= 40 &&
    /^(forbidden|unauthorized|access[ _-]?denied|error|not[ _-]?allowed|payment[ _-]?required|insufficient|quota|credit)/i.test(
      raw.trim(),
    );

  if (isError || looksLikeError) {
    errors.push(
      `OpenSEO tool "${tool.name}" returned "${raw.trim().slice(0, 80)}" — the key/plan likely lacks permission or credit for keyword research. Check credits and API-key scope at app.openseo.so.`,
    );
    return { keywords: [], raw: "", errors };
  }

  return { keywords, raw, errors };
}

/** Formats OpenSEO data as a prompt block, mirroring the Ahrefs block style. */
export function formatOpenSeoBlock(data: OpenSeoData, seedKeyword: string): string {
  const lines: string[] = [
    "=== OPENSEO DATA (authoritative — do not contradict or re-estimate these numbers) ===",
    `\nSeed keyword: ${seedKeyword}`,
  ];
  if (data.keywords.length) {
    lines.push("\nKeywords (volume / difficulty):");
    for (const k of data.keywords.slice(0, 30)) {
      lines.push(
        `  ${k.keyword} — ${k.volume ?? "—"} / ${k.difficulty ?? "—"}`,
      );
    }
  } else if (data.raw.trim()) {
    lines.push("\nOpenSEO tool output:", data.raw.slice(0, 4000));
  }
  if (data.errors.length) {
    lines.push("\nData that could NOT be retrieved:", ...data.errors.map((e) => `  - ${e}`));
  }
  return lines.join("\n");
}
