import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import type { AgentConfig, Effort } from "./types";

export interface LlmResult {
  text: string;
  citations: { title: string; url: string }[];
  usage: { inputTokens: number; outputTokens: number };
}

export interface LlmRequest {
  config: AgentConfig;
  system: string;
  user: string;
  apiKey: string;
  onDelta: (text: string) => void;
  signal?: AbortSignal;
}

/**
 * Adaptive thinking and the `effort` parameter only exist on Claude 4.6+ models.
 * Older models reject both with a 400, so we gate on the model id.
 */
const ADAPTIVE_THINKING_MODELS = [
  "claude-opus-4-8",
  "claude-opus-4-7",
  "claude-opus-4-6",
  "claude-sonnet-5",
  "claude-sonnet-4-6",
];

/** Dynamic-filtering web search; older models only have the basic variant. */
const WEB_SEARCH_2026_MODELS = ADAPTIVE_THINKING_MODELS;

const MAX_TOKENS = 16000;
/** Reasoning tokens are billed against the output cap, so OpenAI needs more room. */
const OPENAI_MAX_OUTPUT_TOKENS = 32000;
/** Guard against an infinite server-tool pause_turn loop. */
const MAX_CONTINUATIONS = 5;

/** DeepSeek is OpenAI-compatible; only the base URL differs. */
const DEEPSEEK_BASE_URL = "https://api.deepseek.com";
/** deepseek-chat caps at 8K output; leave a little headroom below that. */
const DEEPSEEK_MAX_OUTPUT_TOKENS = 8000;

export class MissingKeyError extends Error {}

const MISSING_KEY_MESSAGE: Record<string, string> = {
  anthropic: "Anthropic API key সেট করা নেই। Settings পেজে গিয়ে key বসান।",
  openai: "OpenAI API key সেট করা নেই। Settings পেজে গিয়ে key বসান।",
  deepseek: "DeepSeek API key সেট করা নেই। Settings পেজে গিয়ে key বসান।",
};

export async function runAgent(req: LlmRequest): Promise<LlmResult> {
  if (!req.apiKey) {
    throw new MissingKeyError(
      MISSING_KEY_MESSAGE[req.config.provider] ?? MISSING_KEY_MESSAGE.openai,
    );
  }
  if (req.config.provider === "anthropic") return runAnthropic(req);
  if (req.config.provider === "deepseek") return runDeepSeek(req);
  return runOpenAI(req);
}

async function runAnthropic({
  config,
  system,
  user,
  apiKey,
  onDelta,
  signal,
}: LlmRequest): Promise<LlmResult> {
  const client = new Anthropic({ apiKey, maxRetries: 4 });

  const supportsAdaptive = ADAPTIVE_THINKING_MODELS.includes(config.model);
  const tools = config.webSearch
    ? [
        {
          type: WEB_SEARCH_2026_MODELS.includes(config.model)
            ? "web_search_20260209"
            : "web_search_20250305",
          name: "web_search",
          max_uses: 12,
        },
      ]
    : undefined;

  const messages: Anthropic.MessageParam[] = [{ role: "user", content: user }];

  let text = "";
  const citations: { title: string; url: string }[] = [];
  const usage = { inputTokens: 0, outputTokens: 0 };

  for (let attempt = 0; attempt <= MAX_CONTINUATIONS; attempt++) {
    const params: Record<string, unknown> = {
      model: config.model,
      max_tokens: MAX_TOKENS,
      // Cache the system prompt + brand guidelines across runs.
      system: [
        { type: "text", text: system, cache_control: { type: "ephemeral" } },
      ],
      messages,
    };
    if (supportsAdaptive) {
      params.thinking = { type: "adaptive" };
      params.output_config = { effort: config.effort };
    }
    if (tools) params.tools = tools;

    const stream = client.messages.stream(
      params as unknown as Anthropic.MessageStreamParams,
      { signal },
    );

    stream.on("text", (delta) => {
      text += delta;
      onDelta(delta);
    });

    const message = await stream.finalMessage();

    usage.inputTokens += message.usage.input_tokens ?? 0;
    usage.outputTokens += message.usage.output_tokens ?? 0;
    collectCitations(message.content, citations);

    if (message.stop_reason === "max_tokens" && !text.trim()) {
      throw new Error(
        "Claude hit max_tokens before producing any text. Lower the effort or raise max_tokens.",
      );
    }

    // Server-side tools ran out of internal iterations — resend to resume.
    if (message.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: message.content });
      continue;
    }
    if (message.stop_reason === "refusal") {
      throw new Error(
        "মডেল এই request-টি safety কারণে decline করেছে। Brief-টা পাল্টে আবার চেষ্টা করুন।",
      );
    }
    break;
  }

  if (!text.trim()) {
    throw new Error("Claude returned no text for this step.");
  }

  return { text, citations, usage };
}

function collectCitations(
  content: Anthropic.ContentBlock[],
  into: { title: string; url: string }[],
) {
  for (const block of content) {
    if (block.type !== "web_search_tool_result") continue;
    // On error the API returns a single error object instead of a result list.
    const results = (block as { content: unknown }).content;
    if (!Array.isArray(results)) continue;
    for (const r of results as { title?: string; url?: string }[]) {
      if (!r.url || into.some((c) => c.url === r.url)) continue;
      into.push({ title: r.title || r.url, url: r.url });
    }
  }
}

/** `reasoning.effort` only applies to the GPT-5 family and the o-series. */
function isReasoningModel(model: string) {
  return model.startsWith("gpt-5") || /^o\d/.test(model);
}

function openaiEffort(effort: Effort): "low" | "medium" | "high" {
  if (effort === "low") return "low";
  if (effort === "medium") return "medium";
  return "high";
}

/**
 * Uses the Responses API rather than chat completions — it is the only OpenAI
 * surface that exposes the hosted `web_search` tool, so the Research Analyst can
 * do real research on either provider.
 */
async function runOpenAI({
  config,
  system,
  user,
  apiKey,
  onDelta,
  signal,
}: LlmRequest): Promise<LlmResult> {
  // SEO agents send ~100k input tokens, which can brush against the per-minute
  // token limit; the SDK backs off and retries on 429 and 5xx.
  const client = new OpenAI({ apiKey, maxRetries: 4 });

  const params: Record<string, unknown> = {
    model: config.model,
    stream: true,
    input: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    // Reasoning tokens count against this cap, so leave generous headroom.
    max_output_tokens: OPENAI_MAX_OUTPUT_TOKENS,
  };
  if (isReasoningModel(config.model)) {
    params.reasoning = { effort: openaiEffort(config.effort) };
  }
  if (config.webSearch) {
    params.tools = [{ type: "web_search" }];
  }

  const stream = await client.responses.create(
    params as unknown as OpenAI.Responses.ResponseCreateParamsStreaming,
    { signal },
  );

  let text = "";
  const citations: { title: string; url: string }[] = [];
  const usage = { inputTokens: 0, outputTokens: 0 };

  let completed = false;

  for await (const event of stream) {
    if (event.type === "response.output_text.delta") {
      const delta = (event as { delta?: string }).delta ?? "";
      if (delta) {
        text += delta;
        onDelta(delta);
      }
      continue;
    }

    // A failed request still ends the stream cleanly, so without this the caller
    // would receive an empty string and treat the step as successful.
    if (event.type === "error" || event.type === "response.failed") {
      const err =
        (event as { error?: { message?: string } }).error ??
        (event as { response?: { error?: { message?: string } } }).response?.error;
      throw new Error(
        `OpenAI request failed: ${err?.message ?? JSON.stringify(event).slice(0, 200)}`,
      );
    }

    if (
      event.type === "response.completed" ||
      event.type === "response.incomplete"
    ) {
      completed = true;
      const response = (event as { response?: OpenAI.Responses.Response })
        .response;
      if (response?.usage) {
        usage.inputTokens = response.usage.input_tokens ?? 0;
        usage.outputTokens = response.usage.output_tokens ?? 0;
      }
      collectOpenAICitations(response, citations);

      if (!text.trim() && response?.incomplete_details?.reason) {
        throw new Error(
          `OpenAI returned no text (${response.incomplete_details.reason}). Reasoning likely consumed the whole output budget — lower the effort or raise max_output_tokens.`,
        );
      }
    }
  }

  if (!text.trim()) {
    throw new Error(
      completed
        ? "OpenAI completed the request but returned no text."
        : "OpenAI stream ended before the response completed and returned no text.",
    );
  }

  return { text, citations, usage };
}

/**
 * DeepSeek via its OpenAI-compatible Chat Completions API. Unlike OpenAI's
 * Responses API there is no hosted web-search tool, so `webSearch` is a no-op
 * here — keep DeepSeek off the research agents that need live search. `effort`
 * is not applied either; deepseek-reasoner decides its own reasoning depth.
 */
async function runDeepSeek({
  config,
  system,
  user,
  apiKey,
  onDelta,
  signal,
}: LlmRequest): Promise<LlmResult> {
  const client = new OpenAI({
    apiKey,
    baseURL: DEEPSEEK_BASE_URL,
    maxRetries: 4,
  });

  let stream;
  try {
    stream = await client.chat.completions.create(
      {
        model: config.model,
        stream: true,
        stream_options: { include_usage: true },
        max_tokens: DEEPSEEK_MAX_OUTPUT_TOKENS,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      },
      { signal },
    );
  } catch (error) {
    throw new Error(
      `DeepSeek request failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  let text = "";
  const usage = { inputTokens: 0, outputTokens: 0 };

  for await (const chunk of stream) {
    const delta = chunk.choices[0]?.delta?.content ?? "";
    if (delta) {
      text += delta;
      onDelta(delta);
    }
    // Usage arrives on the final chunk when include_usage is set.
    if (chunk.usage) {
      usage.inputTokens = chunk.usage.prompt_tokens ?? usage.inputTokens;
      usage.outputTokens = chunk.usage.completion_tokens ?? usage.outputTokens;
    }
  }

  if (!text.trim()) {
    throw new Error("DeepSeek returned no text for this step.");
  }

  // DeepSeek has no web-search tool, so there are never citations.
  return { text, citations: [], usage };
}

/** Web search results surface as `url_citation` annotations on the message parts. */
function collectOpenAICitations(
  response: OpenAI.Responses.Response | undefined,
  into: { title: string; url: string }[],
) {
  for (const item of response?.output ?? []) {
    if (item.type !== "message") continue;
    for (const part of item.content ?? []) {
      const annotations =
        (part as { annotations?: { type: string; url?: string; title?: string }[] })
          .annotations ?? [];
      for (const a of annotations) {
        if (a.type !== "url_citation" || !a.url) continue;
        if (into.some((c) => c.url === a.url)) continue;
        into.push({ title: a.title || a.url, url: a.url });
      }
    }
  }
}
