"use client";

import { useEffect, useRef, useState } from "react";
import type { KbChatMessage, KbChatThread } from "@/lib/types";

/**
 * A floating, sticky knowledge-base chat available on every page (bottom-right).
 * Answers come ONLY from the user's KB (strict RAG in lib/kb-chat.ts); the round
 * button opens a compact panel with saved thread history.
 */
export function KbChatWidget() {
  const [open, setOpen] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [threads, setThreads] = useState<KbChatThread[]>([]);
  const [threadId, setThreadId] = useState<string | undefined>();
  const [messages, setMessages] = useState<KbChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const loadThreads = async () => {
    const res = await fetch("/api/knowledge/chat/threads");
    if (res.ok) setThreads((await res.json()).threads ?? []);
  };
  useEffect(() => {
    if (open) void loadThreads();
  }, [open]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, busy]);

  const openThread = async (id: string) => {
    setThreadId(id);
    setShowHistory(false);
    setErr(null);
    const res = await fetch(`/api/knowledge/chat/threads/${id}`);
    if (res.ok) setMessages((await res.json()).messages ?? []);
  };

  const newChat = () => {
    setThreadId(undefined);
    setMessages([]);
    setShowHistory(false);
    setErr(null);
  };

  const deleteThread = async (id: string) => {
    await fetch(`/api/knowledge/chat/threads/${id}`, { method: "DELETE" });
    setThreads((ts) => ts.filter((t) => t.id !== id));
    if (id === threadId) newChat();
  };

  const ask = async () => {
    const question = input.trim();
    if (!question || busy) return;
    setBusy(true);
    setErr(null);
    setInput("");
    setMessages((m) => [...m, { role: "user", content: question }]);
    try {
      const res = await fetch("/api/knowledge/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ threadId, question }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not answer");
      setMessages((m) => [...m, { role: "assistant", content: data.answer, sources: data.sources }]);
      if (!threadId) setThreadId(data.threadId);
      void loadThreads();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not answer");
      setMessages((m) => m.slice(0, -1));
      setInput(question);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {/* Panel */}
      {open && (
        <div
          className="glass edge-lit z-50 flex flex-col overflow-hidden rounded-[14px] shadow-2xl"
          style={{
            // .glass sets position:relative, which would override Tailwind's
            // `fixed`; force fixed inline so it beats the class.
            position: "fixed",
            bottom: "6rem",
            right: "1.25rem",
            width: "min(384px, calc(100vw - 24px))",
            height: "min(560px, 70vh)",
            transformOrigin: "bottom right",
            animation: "kbPopIn 0.16s ease-out",
          }}
          role="dialog"
          aria-label="Knowledge base chat"
        >
          {/* Header */}
          <div className="flex items-center gap-2 border-b border-[var(--color-line)] px-4 py-3">
            <div className="flex flex-col">
              <span className="text-[13px] font-medium tracking-[-0.01em]">Ask your knowledge base</span>
              <span className="text-[10px] text-[var(--color-t3)]">Answers only from your KB</span>
            </div>
            <div className="ml-auto flex items-center gap-1">
              <button
                onClick={() => setShowHistory((s) => !s)}
                title="History"
                className={`rounded-[6px] p-1.5 hover:bg-[color-mix(in_srgb,var(--color-t3)_12%,transparent)] ${
                  showHistory ? "text-[var(--color-brass)]" : "text-[var(--color-t3)]"
                }`}
              >
                <HistoryIcon />
              </button>
              <button
                onClick={newChat}
                title="New chat"
                className="rounded-[6px] p-1.5 text-[var(--color-t3)] hover:bg-[color-mix(in_srgb,var(--color-t3)_12%,transparent)]"
              >
                <PlusIcon />
              </button>
              <button
                onClick={() => setOpen(false)}
                title="Close"
                className="rounded-[6px] p-1.5 text-[var(--color-t3)] hover:bg-[color-mix(in_srgb,var(--color-t3)_12%,transparent)]"
              >
                <CloseIcon />
              </button>
            </div>
          </div>

          {showHistory ? (
            /* Thread history */
            <div className="scroll-thin flex flex-1 flex-col gap-1 overflow-y-auto p-3">
              {threads.map((t) => (
                <div
                  key={t.id}
                  className="group flex items-center gap-1 rounded-[6px] px-2 py-1.5 text-[11.5px] hover:bg-[color-mix(in_srgb,var(--color-t3)_10%,transparent)]"
                >
                  <button
                    onClick={() => openThread(t.id)}
                    className="flex-1 truncate text-left text-[var(--color-t2)]"
                    title={t.title}
                  >
                    {t.title}
                  </button>
                  <button
                    onClick={() => deleteThread(t.id)}
                    className="text-[var(--color-t3)] opacity-0 transition group-hover:opacity-100 hover:text-[var(--color-coral)]"
                  >
                    ×
                  </button>
                </div>
              ))}
              {!threads.length && (
                <span className="px-2 py-4 text-center text-[11px] text-[var(--color-t3)]">
                  No conversations yet.
                </span>
              )}
            </div>
          ) : (
            /* Conversation */
            <div ref={scrollRef} className="scroll-thin flex flex-1 flex-col gap-3 overflow-y-auto p-4">
              {!messages.length && (
                <p className="m-auto max-w-[42ch] text-center text-[12px] text-[var(--color-t3)]">
                  Ask anything about your products, modules, or processes — answered from your
                  knowledge base only.
                </p>
              )}
              {messages.map((m, i) => (
                <div
                  key={m.id ?? i}
                  className={`flex flex-col gap-1 ${m.role === "user" ? "items-end" : "items-start"}`}
                >
                  <div
                    className={`max-w-[88%] whitespace-pre-wrap rounded-[10px] px-3 py-2 text-[12.5px] leading-relaxed ${
                      m.role === "user"
                        ? "bg-[var(--color-brass)] text-white"
                        : "border border-[var(--color-line)] text-[var(--color-t1)]"
                    }`}
                  >
                    {m.content}
                  </div>
                  {m.role === "assistant" && m.sources && m.sources.length > 0 && (
                    <div className="flex max-w-[88%] flex-wrap gap-1.5">
                      <span className="text-[10px] text-[var(--color-t3)]">Sources:</span>
                      {m.sources.map((s) => (
                        <span
                          key={s.id}
                          title={s.path}
                          className="rounded-[4px] bg-[color-mix(in_srgb,var(--color-t3)_12%,transparent)] px-1.5 py-0.5 text-[10px] text-[var(--color-t2)]"
                        >
                          {s.title}
                          {s.product ? ` · ${s.product}` : ""}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
              {busy && (
                <div className="flex items-start">
                  <div className="rounded-[10px] border border-[var(--color-line)] px-3 py-2 text-[12px] text-[var(--color-t3)]">
                    Searching your knowledge base…
                  </div>
                </div>
              )}
            </div>
          )}

          {!showHistory && (
            <div className="border-t border-[var(--color-line)] p-3">
              {err && <p className="mb-1.5 text-[11px] text-[var(--color-coral)]">{err}</p>}
              <div className="flex items-end gap-2">
                <textarea
                  className="field flex-1 resize-none"
                  rows={1}
                  placeholder="Ask your KB…"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void ask();
                    }
                  }}
                />
                <button
                  onClick={ask}
                  disabled={busy || !input.trim()}
                  className="btn-brass rounded-[7px] px-4 py-2 text-[12px] font-semibold disabled:opacity-50"
                >
                  {busy ? "…" : "Ask"}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Floating round button */}
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label="Ask your knowledge base"
        className="fixed bottom-5 right-5 z-50 flex h-14 w-14 items-center justify-center rounded-full text-white shadow-xl transition hover:scale-105 active:scale-95"
        style={{
          background: "var(--color-brass)",
          boxShadow: "0 8px 24px color-mix(in srgb, var(--color-brass) 45%, transparent)",
        }}
      >
        {open ? <CloseIcon size={22} /> : <ChatIcon />}
      </button>
    </>
  );
}

function ChatIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v7A2.5 2.5 0 0 1 17.5 15H9l-4 3.5V15H6.5A2.5 2.5 0 0 1 4 12.5v-7Z"
        fill="currentColor"
      />
      <circle cx="9" cy="9" r="1.15" fill="var(--color-brass)" />
      <circle cx="12" cy="9" r="1.15" fill="var(--color-brass)" />
      <circle cx="15" cy="9" r="1.15" fill="var(--color-brass)" />
    </svg>
  );
}

function CloseIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function HistoryIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 8v4l3 2M3.05 11a9 9 0 1 1 .5 4"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M3 5v4h4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
