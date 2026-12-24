import { query } from "./db";
import { cosineSimilarity, embedText, embedTexts } from "./embeddings";
import { runAgent } from "./providers";
import type { AgentConfig, AppConfig, KbChatMessage, KbChatSource, KbChatThread } from "./types";

/**
 * Knowledge-base chat: a strict RAG assistant that answers ONLY from the user's
 * own knowledge base — never the LLM's general knowledge. We retrieve the most
 * relevant KB units (semantically when an OpenAI key is present, else lexically),
 * hand them to the model as the sole source of truth, and instruct it to say the
 * answer isn't in the knowledge base rather than guess. This is an INTERNAL tool
 * (the user querying their own company KB), so it is NOT publish-safety filtered.
 * Generation uses DeepSeek by preference (cheapest), falling back to any key set.
 */

const CTX_BUDGET = 16_000;
const TOP_K = 8;

function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/* ── Retrieval (all products, no publish-safety filter) ──────────────── */

interface RetrievedUnit {
  id: string;
  product: string | null;
  title: string;
  body: string;
  path: string;
  score: number;
}

function lexicalScore(question: string, title: string, body: string): number {
  const terms = new Set(
    question
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2),
  );
  if (!terms.size) return 0;
  const hay = `${title} ${body}`.toLowerCase();
  let hit = 0;
  for (const t of terms) if (hay.includes(t)) hit++;
  return hit / terms.size;
}

export async function retrieveKbContext(
  ownerId: string,
  config: AppConfig,
  question: string,
): Promise<RetrievedUnit[]> {
  const res = await query<{
    id: string;
    product: string | null;
    title: string;
    body: string;
    path: string;
    embedding: number[] | null;
  }>(
    `SELECT id, product, title, body, path, embedding
       FROM knowledge_units WHERE owner_id = $1`,
    [ownerId],
  );
  if (!res.rows.length) return [];

  const haveEmbeddings = config.openaiApiKey && res.rows.every((r) => Array.isArray(r.embedding));
  let ranked: RetrievedUnit[];
  if (haveEmbeddings) {
    let qVec: number[] | null = null;
    try {
      qVec = await embedText(config.openaiApiKey, question);
    } catch {
      qVec = null;
    }
    ranked = res.rows
      .map((r) => ({
        id: r.id,
        product: r.product,
        title: r.title,
        body: r.body ?? "",
        path: r.path,
        score: qVec ? cosineSimilarity(qVec, r.embedding as number[]) : 0,
      }))
      .sort((a, b) => b.score - a.score);
  } else {
    ranked = res.rows
      .map((r) => ({
        id: r.id,
        product: r.product,
        title: r.title,
        body: r.body ?? "",
        path: r.path,
        score: lexicalScore(question, r.title, r.body ?? ""),
      }))
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score);
  }

  // Take the top units within a character budget.
  const chosen: RetrievedUnit[] = [];
  let used = 0;
  for (const u of ranked.slice(0, TOP_K)) {
    const body = u.body.slice(0, 2800);
    if (used + body.length > CTX_BUDGET && chosen.length) break;
    chosen.push({ ...u, body });
    used += body.length;
  }
  return chosen;
}

/* ── Answer generation (DeepSeek preferred, strictly grounded) ───────── */

function chatModel(config: AppConfig): { agent: AgentConfig; key: string } | null {
  if (config.deepseekApiKey)
    return {
      agent: { provider: "deepseek", model: "deepseek-chat", effort: "medium", webSearch: false, extraInstructions: "" },
      key: config.deepseekApiKey,
    };
  if (config.openaiApiKey)
    return {
      agent: { provider: "openai", model: "gpt-5.5", effort: "medium", webSearch: false, extraInstructions: "" },
      key: config.openaiApiKey,
    };
  if (config.anthropicApiKey)
    return {
      agent: { provider: "anthropic", model: "claude-opus-4-8", effort: "medium", webSearch: false, extraInstructions: "" },
      key: config.anthropicApiKey,
    };
  return null;
}

const SYSTEM = `You are a knowledge-base assistant. You answer questions USING ONLY the CONTEXT passages provided, which come from the user's own company knowledge base.

STRICT RULES:
- Use ONLY facts stated in the CONTEXT. Never use outside or general knowledge, and never guess or invent.
- If the answer is not present in the CONTEXT, reply exactly: "I couldn't find this in your knowledge base." — nothing more.
- Be concise and specific. Where useful, mention the source passage's title.
- Answer in the same language the user asked in.`;

const NOT_FOUND = "I couldn't find this in your knowledge base.";

function buildContextBlock(units: RetrievedUnit[]): string {
  return units
    .map((u, i) => `[${i + 1}] ${u.title}${u.product ? ` (${u.product})` : ""}\n${u.body.trim()}`)
    .join("\n\n---\n\n");
}

export async function answerFromKb(
  ownerId: string,
  config: AppConfig,
  question: string,
  history: KbChatMessage[],
): Promise<{ answer: string; sources: KbChatSource[] }> {
  const units = await retrieveKbContext(ownerId, config, question);
  const sources: KbChatSource[] = units.map((u) => ({
    id: u.id,
    title: u.title,
    product: u.product ?? undefined,
    path: u.path,
  }));

  // Nothing relevant retrieved → do not call the LLM at all.
  if (!units.length) return { answer: NOT_FOUND, sources: [] };

  const model = chatModel(config);
  if (!model) throw new Error("No model API key set. Add DeepSeek (or another) in Settings.");

  const historyBlock = history.length
    ? `PREVIOUS CONVERSATION (for context only — still answer from CONTEXT):\n${history
        .slice(-6)
        .map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.content}`)
        .join("\n")}\n\n`
    : "";
  const user = `${historyBlock}CONTEXT (the ONLY source you may use):\n${buildContextBlock(units)}\n\n=== QUESTION ===\n${question}`;

  const res = await runAgent({ config: model.agent, system: SYSTEM, user, apiKey: model.key, onDelta: () => {} });
  const answer = res.text.trim() || NOT_FOUND;
  return { answer, sources: answer === NOT_FOUND ? [] : sources };
}

/* ── Threads + messages store ────────────────────────────────────────── */

export async function listChatThreads(ownerId: string): Promise<KbChatThread[]> {
  const res = await query<{ id: string; title: string; created_at: Date; updated_at: Date }>(
    "SELECT id, title, created_at, updated_at FROM kb_chat_threads WHERE owner_id = $1 ORDER BY updated_at DESC LIMIT 100",
    [ownerId],
  );
  return res.rows.map((r) => ({
    id: r.id,
    title: r.title,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  }));
}

export async function getChatMessages(ownerId: string, threadId: string): Promise<KbChatMessage[]> {
  const res = await query<{
    id: string;
    role: string;
    content: string;
    sources: KbChatSource[] | null;
    created_at: Date;
  }>(
    `SELECT m.id, m.role, m.content, m.sources, m.created_at
       FROM kb_chat_messages m
       JOIN kb_chat_threads t ON t.id = m.thread_id
      WHERE m.thread_id = $1 AND t.owner_id = $2
      ORDER BY m.created_at ASC`,
    [threadId, ownerId],
  );
  return res.rows.map((r) => ({
    id: r.id,
    role: r.role === "assistant" ? "assistant" : "user",
    content: r.content,
    sources: r.sources ?? undefined,
    createdAt: new Date(r.created_at).toISOString(),
  }));
}

async function addMessage(
  threadId: string,
  ownerId: string,
  role: "user" | "assistant",
  content: string,
  sources?: KbChatSource[],
): Promise<void> {
  await query(
    `INSERT INTO kb_chat_messages (id, thread_id, owner_id, role, content, sources, created_at)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb, now())`,
    [newId("kbm"), threadId, ownerId, role, content, sources ? JSON.stringify(sources) : null],
  );
  await query("UPDATE kb_chat_threads SET updated_at = now() WHERE id = $1", [threadId]);
}

export async function deleteChatThread(ownerId: string, threadId: string): Promise<void> {
  await query("DELETE FROM kb_chat_messages WHERE thread_id = $1 AND owner_id = $2", [threadId, ownerId]);
  await query("DELETE FROM kb_chat_threads WHERE id = $1 AND owner_id = $2", [threadId, ownerId]);
}

/** Ask a question: create/continue a thread, answer from the KB, persist both messages. */
export async function askKb(
  ownerId: string,
  config: AppConfig,
  threadId: string | undefined,
  question: string,
): Promise<{ threadId: string; answer: string; sources: KbChatSource[]; title: string }> {
  let id = threadId;
  let title = "";
  if (id) {
    const t = await query<{ title: string }>(
      "SELECT title FROM kb_chat_threads WHERE id = $1 AND owner_id = $2",
      [id, ownerId],
    );
    if (!t.rows.length) id = undefined;
    else title = t.rows[0].title;
  }
  if (!id) {
    id = newId("kbt");
    title = question.trim().slice(0, 70) || "New chat";
    await query(
      "INSERT INTO kb_chat_threads (id, owner_id, title, created_at, updated_at) VALUES ($1,$2,$3, now(), now())",
      [id, ownerId, title],
    );
  }

  const history = await getChatMessages(ownerId, id);
  await addMessage(id, ownerId, "user", question);
  const { answer, sources } = await answerFromKb(ownerId, config, question, history);
  await addMessage(id, ownerId, "assistant", answer, sources);
  return { threadId: id, answer, sources, title };
}
