import { NextResponse } from "next/server";
import { agentIdsFor } from "@/lib/agent-meta";
import { resolveApiKeyUser } from "@/lib/apikeys";
import { findUserById, type SessionUser } from "@/lib/auth";
import { baseUrl, verifyAccessToken } from "@/lib/oauth";
import { approvalLine, resolveDeliverable } from "@/lib/deliverable";
import { sortAgents } from "@/lib/outputs";
import { executePipeline } from "@/lib/pipeline";
import {
  getConfig,
  getRun,
  listRunSummaries,
  newRunId,
  resolveBrand,
  saveRun,
} from "@/lib/store";
import type { Brief, Run } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 800;

/**
 * Remote MCP endpoint — serves the Model Context Protocol over HTTP (stateless
 * JSON-RPC) directly from the app, so any MCP client can connect to
 * `https://<host>/mcp`. Authenticates with a BrandPilot API key sent as
 * `Authorization: Bearer bpk_...`; every tool then acts as that user.
 *
 * Implements the minimal protocol surface (initialize, tools/list, tools/call)
 * statelessly, which is all a tool server needs and maps cleanly onto a single
 * request/response.
 */

const SERVER_INFO = { name: "brandpilot", version: "1.0.0" };
const PROTOCOL_VERSION = "2025-06-18";

/* ── Tool definitions ─────────────────────────────────────────────── */

const BRIEF_SCHEMA = {
  type: "object",
  required: ["objective"],
  properties: {
    track: {
      type: "string",
      enum: ["social", "seo", "planner", "custom"],
      description: "Which pipeline to run (default social).",
    },
    objective: { type: "string", description: "What this should achieve (required)." },
    title: { type: "string" },
    audience: { type: "string" },
    product: { type: "string" },
    offer: { type: "string" },
    geoLocation: {
      type: "string",
      description: 'Target market, e.g. "Dhaka, Bangladesh".',
    },
    contentLanguage: { type: "string", enum: ["English", "Bangla", "Banglish"] },
    brandProfileId: { type: "string", description: "From listBrands (optional)." },
    platform: { type: "string", description: "Social track — e.g. Instagram." },
    format: { type: "string", description: "Social track — e.g. Carousel." },
    seedKeyword: { type: "string", description: "SEO track — keyword to target." },
    wordCount: { type: "integer", description: "SEO track — article length." },
    outputs: {
      type: "array",
      items: { type: "string" },
      description:
        "Custom track — seo-blog, social-post, caption, creative-copy, keyword-research.",
    },
    services: { type: "string", description: "Planner track — services, one per line." },
    channel: {
      type: "array",
      items: { type: "string" },
      description: 'Planner track — e.g. ["Google Search Ads"].',
    },
    campaignDurationDays: { type: "integer", description: "Planner track — 30/60/90." },
    leadMagnet: {
      type: "array",
      items: { type: "string" },
      description: 'Planner track — e.g. ["Whitepaper"].',
    },
  },
} as const;

const TOOLS = [
  {
    name: "listBrands",
    description:
      "List the caller's brand profiles. Use a brand id in a brief to pin the voice.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "generateContent",
    description:
      "Start a content-generation run from a brief. Returns a runId immediately; the pipeline runs in the background. Poll getRun for status and the deliverable. Tracks: social (post copy + caption), seo (blog article), planner (paid-ads blueprint), custom (Studio outputs).",
    inputSchema: BRIEF_SCHEMA,
  },
  {
    name: "listRuns",
    description: "List the caller's recent runs with status and progress.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "getRun",
    description:
      "Get a run's status, per-step progress, and (once finished) the assembled deliverable as markdown with a ready-to-publish verdict.",
    inputSchema: {
      type: "object",
      required: ["runId"],
      properties: { runId: { type: "string" } },
    },
  },
];

/* ── Tool implementations (in-process) ────────────────────────────── */

async function callTool(
  name: string,
  args: Record<string, unknown>,
  user: SessionUser,
): Promise<unknown> {
  switch (name) {
    case "listBrands": {
      const config = await getConfig(user.id);
      return {
        brands: config.brandProfiles.map((p) => ({
          id: p.id,
          name: p.name,
          websiteUrl: p.websiteUrl,
        })),
      };
    }
    case "listRuns": {
      const runs = await listRunSummaries(user.id);
      return {
        runs: runs.map((r) => ({
          runId: r.id,
          title: r.title || "Untitled",
          track: r.track,
          status: r.status,
          createdAt: r.createdAt,
          completedSteps: r.doneSteps,
          totalSteps: r.totalSteps,
        })),
      };
    }
    case "getRun": {
      const run = await getRun(String(args.runId ?? ""), user.id);
      if (!run) return { error: "Run not found." };
      const done = run.status === "completed" || run.status === "failed";
      const deliverable = done ? resolveDeliverable(run) : null;
      const verdict = done ? approvalLine(run) : null;
      return {
        runId: run.id,
        status: run.status,
        track: run.brief.track ?? "social",
        steps: run.steps.map((s) => ({ agent: s.agentId, status: s.status })),
        readyToPublish: verdict ? !verdict.blocked : null,
        verdict: verdict?.text ?? null,
        deliverable:
          deliverable && deliverable.source !== "none"
            ? { source: deliverable.source, markdown: deliverable.body }
            : null,
      };
    }
    case "generateContent": {
      const b = args as Partial<Brief>;
      if (!b.objective || !String(b.objective).trim()) {
        return { error: "objective is required." };
      }
      const config = await getConfig(user.id);
      const brief: Brief = {
        track: b.track ?? "social",
        title: b.title ?? "",
        contentLanguage: b.contentLanguage ?? "English",
        brandProfileId: b.brandProfileId ?? config.brandProfiles[0]?.id ?? "",
        objective: String(b.objective),
        audience: b.audience ?? "",
        product: b.product ?? "",
        offer: b.offer ?? "",
        platform: b.platform ?? "",
        format: b.format ?? "",
        deadline: b.deadline ?? "",
        extraContext: b.extraContext ?? "",
        geoLocation: b.geoLocation,
        seedKeyword: b.seedKeyword,
        targetUrl: b.targetUrl,
        wordCount: b.wordCount,
        ahrefsCountry: b.ahrefsCountry,
        wordpressSiteId: b.wordpressSiteId,
        headlessSiteId: b.headlessSiteId,
        mediaAssets: b.mediaAssets,
        outputs: b.outputs,
        agentIds: b.agentIds,
        services: b.services,
        channel: b.channel,
        campaignDurationDays: b.campaignDurationDays,
        leadMagnet: b.leadMagnet,
      };
      const now = new Date().toISOString();
      const run: Run = {
        id: newRunId(),
        ownerId: user.id,
        createdAt: now,
        updatedAt: now,
        status: "draft",
        brief,
        brand: resolveBrand(config, brief.brandProfileId),
        steps: (brief.agentIds?.length
          ? sortAgents(brief.agentIds)
          : agentIdsFor(brief.track)
        ).map((id) => ({ agentId: id, status: "pending" as const, output: "" })),
        approvedByHuman: false,
      };
      await saveRun(run);
      void (async () => {
        try {
          for await (const _e of executePipeline(run, config)) {
            /* drained — progress persists on the run */
          }
        } catch {
          run.status = "failed";
          await saveRun(run).catch(() => {});
        }
      })();
      return {
        runId: run.id,
        status: "running",
        track: brief.track,
        message: "Run started. Poll getRun(runId) for the deliverable.",
      };
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

/* ── JSON-RPC over HTTP ────────────────────────────────────────────── */

type JsonRpc = { jsonrpc: "2.0"; id?: number | string | null; method?: string; params?: Record<string, unknown> };

function rpcResult(id: JsonRpc["id"], result: unknown) {
  return { jsonrpc: "2.0" as const, id, result };
}
function rpcError(id: JsonRpc["id"], code: number, message: string) {
  return { jsonrpc: "2.0" as const, id, error: { code, message } };
}

async function handleMessage(msg: JsonRpc, user: SessionUser) {
  const { id, method, params } = msg;
  switch (method) {
    case "initialize":
      return rpcResult(id, {
        protocolVersion:
          (params?.protocolVersion as string) || PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      });
    case "ping":
      return rpcResult(id, {});
    case "tools/list":
      return rpcResult(id, { tools: TOOLS });
    case "tools/call": {
      const toolName = params?.name as string;
      const toolArgs = (params?.arguments as Record<string, unknown>) ?? {};
      try {
        const data = await callTool(toolName, toolArgs, user);
        return rpcResult(id, {
          content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
        });
      } catch (err) {
        return rpcResult(id, {
          content: [
            {
              type: "text",
              text: `Error: ${err instanceof Error ? err.message : "unknown"}`,
            },
          ],
          isError: true,
        });
      }
    }
    default:
      // Notifications (no id) need no response; unknown methods error.
      if (id === undefined || id === null) return null;
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}

/** Accept either a BrandPilot API key or an OAuth access token (both Bearer). */
async function resolveUser(request: Request): Promise<SessionUser | null> {
  const apiKeyUser = await resolveApiKeyUser(request);
  if (apiKeyUser) return apiKeyUser;

  const header = request.headers.get("authorization") || "";
  const token = /^Bearer\s+(.+)$/i.exec(header.trim())?.[1]?.trim();
  if (!token) return null;
  const at = verifyAccessToken(token);
  if (!at) return null;
  const u = await findUserById(at.userId);
  return u && u.status === "approved" ? { id: u.id, username: u.username } : null;
}

export async function POST(request: Request) {
  const user = await resolveUser(request);
  if (!user) {
    // Point unauthenticated clients at the OAuth discovery document.
    return NextResponse.json(rpcError(null, -32001, "Unauthorized"), {
      status: 401,
      headers: {
        "www-authenticate": `Bearer resource_metadata="${baseUrl(request)}/.well-known/oauth-protected-resource"`,
      },
    });
  }

  const body = await request.json().catch(() => null);
  if (!body) {
    return NextResponse.json(rpcError(null, -32700, "Parse error."), {
      status: 400,
    });
  }

  // Support single or batched JSON-RPC messages.
  const messages: JsonRpc[] = Array.isArray(body) ? body : [body];
  const responses = (
    await Promise.all(messages.map((m) => handleMessage(m, user)))
  ).filter((r) => r !== null);

  // Notification-only batch → 202 with no content.
  if (responses.length === 0) {
    return new Response(null, { status: 202 });
  }
  return NextResponse.json(Array.isArray(body) ? responses : responses[0]);
}

/** A friendly note for anyone opening the URL in a browser. */
export async function GET() {
  return NextResponse.json({
    server: SERVER_INFO,
    transport: "streamable-http (stateless JSON-RPC)",
    auth: "Authorization: Bearer <BrandPilot API key>",
    tools: TOOLS.map((t) => t.name),
    note: "POST JSON-RPC here. Connect an MCP client to this URL.",
  });
}
