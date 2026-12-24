import { netFetch } from "./doh";

/**
 * Magnific (Freepik) API client — Mystic text-to-image generation and the
 * Magnific upscaler. Both endpoints are asynchronous: you POST a job, get a
 * `task_id`, then poll the matching GET endpoint until it is COMPLETED and
 * carries the generated image URL(s).
 *
 * Docs: https://docs.magnific.com — base https://api.magnific.com, auth via the
 * `x-magnific-api-key` header. Response envelopes vary slightly between
 * endpoints/versions, so every parse here is defensive.
 */

const BASE = process.env.MAGNIFIC_BASE_URL?.replace(/\/+$/, "") || "https://api.magnific.com";

/** How long to wait for one async job before giving up, and how often to poll. */
const POLL_TIMEOUT_MS = 6 * 60 * 1000;
const POLL_INTERVAL_MS = 4000;

export type MysticModel =
  | "realism"
  | "fluid"
  | "zen"
  | "flexible"
  | "super_real"
  | "editorial_portraits";

export type MysticResolution = "1k" | "2k" | "4k";

export type MysticAspectRatio =
  | "square_1_1"
  | "widescreen_16_9"
  | "social_story_9_16"
  | "traditional_3_4"
  | "classic_4_3";

export interface GenerateOptions {
  prompt: string;
  aspectRatio?: MysticAspectRatio;
  resolution?: MysticResolution;
  model?: MysticModel;
  /** Reproducible output for a given prompt. */
  fixedGeneration?: boolean;
}

export interface UpscaleOptions {
  /** Source image as a data-less URL; it is fetched and sent as base64. */
  imageUrl: string;
  scaleFactor?: "2x" | "4x";
  optimizedFor?: "standard" | "soft_portraits" | "hard_portraits" | "art_n_illustration" | "nature_n_landscapes" | "films_n_photography" | "3d_renders" | "science_fiction_n_horror";
  /** A short prompt describing the image improves upscaler fidelity. */
  prompt?: string;
  creativity?: number;
  hdr?: number;
  resemblance?: number;
  fractality?: number;
}

interface TaskEnvelope {
  task_id?: string;
  status?: string;
  generated?: unknown;
  data?: {
    task_id?: string;
    status?: string;
    generated?: unknown;
  };
}

export class MagnificError extends Error {}

function headers(apiKey: string): Record<string, string> {
  return {
    "x-magnific-api-key": apiKey,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
}

async function post(
  apiKey: string,
  path: string,
  body: Record<string, unknown>,
): Promise<TaskEnvelope> {
  const res = await netFetch(`${BASE}${path}`, {
    method: "POST",
    headers: headers(apiKey),
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new MagnificError(`${path} → ${res.status} ${text.slice(0, 240)}`);
  }
  return safeJson(text, path);
}

async function get(apiKey: string, path: string): Promise<TaskEnvelope> {
  const res = await netFetch(`${BASE}${path}`, { headers: headers(apiKey) });
  const text = await res.text();
  if (!res.ok) {
    throw new MagnificError(`${path} → ${res.status} ${text.slice(0, 240)}`);
  }
  return safeJson(text, path);
}

function safeJson(text: string, path: string): TaskEnvelope {
  try {
    return JSON.parse(text) as TaskEnvelope;
  } catch {
    throw new MagnificError(`${path} returned non-JSON: ${text.slice(0, 160)}`);
  }
}

const taskIdOf = (e: TaskEnvelope) => e.task_id ?? e.data?.task_id;
const statusOf = (e: TaskEnvelope) =>
  (e.status ?? e.data?.status ?? "").toUpperCase();

/** Pulls the first image URL out of whatever shape the completed task carries. */
function firstImageUrl(e: TaskEnvelope): string | undefined {
  const candidates: unknown[] = [
    e.generated,
    e.data?.generated,
    (e as { images?: unknown }).images,
    (e as { data?: { images?: unknown } }).data?.images,
    (e as { url?: unknown }).url,
  ];
  for (const c of candidates) {
    const url = pickUrl(c);
    if (url) return url;
  }
  return undefined;
}

function pickUrl(value: unknown): string | undefined {
  if (typeof value === "string" && /^https?:\/\//.test(value)) return value;
  if (Array.isArray(value)) {
    for (const item of value) {
      const url = pickUrl(item);
      if (url) return url;
    }
    return undefined;
  }
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return pickUrl(obj.url ?? obj.image ?? obj.src ?? obj.href);
  }
  return undefined;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Polls `GET {path}/{task_id}` until the job is COMPLETED (returning the image
 * URL) or FAILED / timed out (throwing). Shared by generation and upscaling.
 */
async function pollTask(
  apiKey: string,
  path: string,
  taskId: string,
): Promise<string> {
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await sleep(POLL_INTERVAL_MS);
    const env = await get(apiKey, `${path}/${encodeURIComponent(taskId)}`);
    const status = statusOf(env);
    if (status === "COMPLETED") {
      const url = firstImageUrl(env);
      if (!url) {
        throw new MagnificError(
          `Task ${taskId} completed but returned no image URL.`,
        );
      }
      return url;
    }
    if (status === "FAILED") {
      throw new MagnificError(`Task ${taskId} failed.`);
    }
  }
  throw new MagnificError(`Task ${taskId} did not finish within the time budget.`);
}

/**
 * Cheap key/connectivity check: lists Mystic tasks (no generation, no credits).
 * Returns ok + a short message the Settings UI can show.
 */
export async function testMagnific(
  apiKey: string,
): Promise<{ ok: boolean; message: string }> {
  if (!apiKey) return { ok: false, message: "No Magnific API key set." };
  try {
    const res = await netFetch(`${BASE}/v1/ai/mystic`, { headers: headers(apiKey) });
    const text = await res.text();
    if (res.ok) return { ok: true, message: "Connected — Magnific key is valid." };
    if (res.status === 401 || res.status === 403) {
      return { ok: false, message: `Magnific rejected the key (${res.status}). Check the key.` };
    }
    return { ok: false, message: `Magnific returned ${res.status}: ${text.slice(0, 160)}` };
  } catch (error) {
    return {
      ok: false,
      message: `Could not reach Magnific: ${error instanceof Error ? error.message : "network error"}`,
    };
  }
}

/** Text → image. Returns the generated image URL. */
export async function generateImage(
  apiKey: string,
  opts: GenerateOptions,
): Promise<string> {
  const submit = await post(apiKey, "/v1/ai/mystic", {
    prompt: opts.prompt,
    aspect_ratio: opts.aspectRatio ?? "widescreen_16_9",
    resolution: opts.resolution ?? "2k",
    model: opts.model ?? "realism",
    engine: "automatic",
    fixed_generation: opts.fixedGeneration ?? false,
  });
  // Some responses include the result inline on the POST already.
  const immediate = statusOf(submit) === "COMPLETED" ? firstImageUrl(submit) : undefined;
  if (immediate) return immediate;

  const taskId = taskIdOf(submit);
  if (!taskId) throw new MagnificError("Mystic did not return a task_id.");
  return pollTask(apiKey, "/v1/ai/mystic", taskId);
}

/** Enhances/upscales an existing image URL. Returns the upscaled image URL. */
export async function upscaleImage(
  apiKey: string,
  opts: UpscaleOptions,
): Promise<string> {
  const source = await netFetch(opts.imageUrl);
  if (!source.ok) {
    throw new MagnificError(
      `Could not fetch source image to upscale (${source.status}).`,
    );
  }
  const bytes = Buffer.from(await source.arrayBuffer());
  const base64 = bytes.toString("base64");

  const submit = await post(apiKey, "/v1/ai/image-upscaler", {
    image: base64,
    scale_factor: opts.scaleFactor ?? "2x",
    optimized_for: opts.optimizedFor ?? "standard",
    prompt: opts.prompt ?? "",
    creativity: opts.creativity ?? 0,
    hdr: opts.hdr ?? 0,
    resemblance: opts.resemblance ?? 0,
    fractality: opts.fractality ?? 0,
    engine: "automatic",
  });
  const immediate = statusOf(submit) === "COMPLETED" ? firstImageUrl(submit) : undefined;
  if (immediate) return immediate;

  const taskId = taskIdOf(submit);
  if (!taskId) throw new MagnificError("Upscaler did not return a task_id.");
  return pollTask(apiKey, "/v1/ai/image-upscaler", taskId);
}

/**
 * Generate then (best-effort) upscale one blog image. Upscaling is a quality
 * bonus, not a gate: if it fails the generated image is still returned, so a
 * transient upscaler error never costs the whole post its picture.
 */
export async function createBlogImage(
  apiKey: string,
  opts: GenerateOptions & { upscale?: boolean; upscaleFor?: UpscaleOptions["optimizedFor"] },
): Promise<{ generatedUrl: string; finalUrl: string; upscaled: boolean; upscaleError?: string }> {
  const generatedUrl = await generateImage(apiKey, opts);
  if (opts.upscale === false) {
    return { generatedUrl, finalUrl: generatedUrl, upscaled: false };
  }
  try {
    const finalUrl = await upscaleImage(apiKey, {
      imageUrl: generatedUrl,
      prompt: opts.prompt.slice(0, 200),
      optimizedFor: opts.upscaleFor ?? "standard",
    });
    return { generatedUrl, finalUrl, upscaled: true };
  } catch (error) {
    return {
      generatedUrl,
      finalUrl: generatedUrl,
      upscaled: false,
      upscaleError: error instanceof Error ? error.message : "upscale failed",
    };
  }
}
