"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { META_BY_ID, agentIdsFor, rolesFor } from "@/lib/agent-meta";
import {
  AGENT_ORDER,
  OUTPUTS,
  agentsForOutputs,
  sortAgents,
  type OutputId,
} from "@/lib/outputs";
import type {
  AgentId,
  BrandProfile,
  Brief,
  ContentLanguage,
  HeadlessSite,
  MediaAsset,
  Run,
  RunStep,
  StepStatus,
  Track,
  WordPressSite,
} from "@/lib/types";
import { Callsign } from "./Callsign";
import { DeliverablePreview } from "./DeliverablePreview";
import { Markdown } from "./Markdown";

/** How long streamed text is buffered before it is committed to state. */
const DELTA_FLUSH_MS = 90;

const EMPTY_BRIEF: Brief = {
  track: "social",
  title: "",
  contentLanguage: "English",
  brandProfileId: "",
  objective: "",
  audience: "",
  product: "",
  offer: "",
  platform: "Instagram",
  format: "Carousel",
  deadline: "",
  extraContext: "",
};

const PLATFORMS = [
  "Instagram",
  "Facebook",
  "LinkedIn",
  "TikTok",
  "YouTube Shorts",
  "X (Twitter)",
  "Website / Blog",
];
const SOCIAL_FORMATS = [
  "Static",
  "Carousel",
  "Reel / Short video",
  "Story",
  "Text post",
];
const SEO_FORMATS = [
  "Blog post / Article",
  "Pillar page",
  "Comparison post",
  "How-to guide",
  "Listicle",
  "Case study",
];
const SEO_PLATFORMS = ["Website / Blog"];

/** Planner track — advertising channels and lead-magnet formats. */
const AD_CHANNELS = [
  "Google Search Ads",
  "Microsoft (Bing) Ads",
  "Meta (Facebook / Instagram) Ads",
  "LinkedIn Ads",
  "YouTube Ads",
];
const LEAD_MAGNETS = [
  "Whitepaper",
  "Checklist / Scorecard",
  "Guide / eBook",
  "Webinar",
  "Case study",
  "Free assessment",
  "None",
];
const PLANNER_DURATIONS = [30, 60, 90];

/** Ahrefs uses two-letter country codes for volume and difficulty. */
const AHREFS_COUNTRIES = [
  { code: "bd", label: "Bangladesh" },
  { code: "us", label: "United States" },
  { code: "gb", label: "United Kingdom" },
  { code: "in", label: "India" },
  { code: "pk", label: "Pakistan" },
  { code: "lk", label: "Sri Lanka" },
  { code: "ae", label: "UAE" },
  { code: "au", label: "Australia" },
  { code: "ca", label: "Canada" },
];

const LANGUAGES: { value: ContentLanguage; label: string; hint: string }[] = [
  { value: "English", label: "English", hint: "সব copy ইংরেজিতে" },
  {
    value: "Bangla",
    label: "বাংলা — Bangla script",
    hint: "আসল বাংলা হরফে · “ডেমো বুক করুন”",
  },
  {
    value: "Banglish",
    label: "Banglish — Roman script",
    hint: "রোমান হরফে বাংলা · “Demo book korun”",
  },
];

const STATUS: Record<
  StepStatus,
  { label: string; color: string; bar: string }
> = {
  pending: { label: "Queued", color: "var(--color-t3)", bar: "var(--color-line)" },
  running: { label: "Working", color: "var(--color-brass)", bar: "var(--color-brass)" },
  done: { label: "Complete", color: "var(--color-jade)", bar: "var(--color-jade)" },
  error: { label: "Failed", color: "var(--color-coral)", bar: "var(--color-coral)" },
};

export function PipelineWorkspace({
  track,
  brandProfiles,
  wordpressSites = [],
  headlessSites = [],
}: {
  track: Track;
  brandProfiles: BrandProfile[];
  wordpressSites?: WordPressSite[];
  headlessSites?: HeadlessSite[];
}) {
  const [brief, setBrief] = useState<Brief>({
    ...EMPTY_BRIEF,
    track,
    brandProfileId: brandProfiles[0]?.id ?? "",
    platform: track === "seo" ? "Website / Blog" : "Instagram",
    format: track === "seo" ? "Blog post / Article" : "Carousel",
    // The unified page starts on one sensible output so the chain is never empty.
    ...(track === "custom"
      ? {
          outputs: ["seo-blog"] as OutputId[],
          agentIds: agentsForOutputs(["seo-blog"]),
        }
      : {}),
    // Planner sensible defaults; platform/format are irrelevant to it.
    ...(track === "planner"
      ? {
          platform: "",
          format: "",
          channel: ["Google Search Ads"],
          campaignDurationDays: 90,
          leadMagnet: ["Whitepaper"],
        }
      : {}),
  });
  const [run, setRun] = useState<Run | null>(null);
  const [running, setRunning] = useState(false);
  const [active, setActive] = useState<AgentId>(agentIdsFor(track)[0]);
  const [error, setError] = useState<string | null>(null);
  const [briefOpen, setBriefOpen] = useState(true);
  /** When on, the pipeline pauses after each agent so a human can review and
   * edit its output before the next agent runs. Off = run everyone back to back. */
  const [manual, setManual] = useState(true);
  /** Index of the step currently paused for human review, or null. */
  const [reviewIndex, setReviewIndex] = useState<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const outputRef = useRef<HTMLDivElement | null>(null);
  // Read inside the streaming event handler, which is created once; refs keep it
  // from closing over stale values without forcing it to re-subscribe.
  const manualRef = useRef(manual);
  const failedIndexRef = useRef<number | null>(null);

  // Persist the in-progress brief per page (Social / SEO / Studio) so switching
  // pages never wipes what you were filling in. Each track has its own slot.
  const briefStorageKey = `bp:brief:${track}`;
  const briefLoaded = useRef(false);
  useEffect(() => {
    if (briefLoaded.current) return;
    briefLoaded.current = true;
    try {
      const raw = localStorage.getItem(briefStorageKey);
      if (raw) setBrief((b) => ({ ...b, ...JSON.parse(raw), track }));
    } catch {
      /* ignore malformed storage */
    }
  }, [briefStorageKey, track]);
  useEffect(() => {
    if (!briefLoaded.current) return;
    try {
      localStorage.setItem(briefStorageKey, JSON.stringify(brief));
    } catch {
      /* storage full or unavailable — non-fatal */
    }
  }, [brief, briefStorageKey]);

  // The pipeline shape follows the brief until a run exists, then the run's own
  // recorded steps take over. On the unified page the shape is the agent set the
  // selected outputs resolve to; the fixed tracks use their roster.
  const activeIds = useMemo<AgentId[]>(() => {
    if (run?.steps.length) return run.steps.map((s) => s.agentId);
    if (track === "custom") return sortAgents(brief.agentIds ?? []);
    return agentIdsFor(track);
  }, [run, track, brief.agentIds]);
  const roles = useMemo(
    () =>
      track === "custom"
        ? [META_BY_ID.brief, ...activeIds.map((id) => META_BY_ID[id])]
        : rolesFor(track),
    [track, activeIds],
  );

  const steps = useMemo<Record<AgentId, RunStep>>(() => {
    const base = Object.fromEntries(
      activeIds.map((id) => [
        id,
        { agentId: id, status: "pending", output: "" } as RunStep,
      ]),
    ) as Record<AgentId, RunStep>;
    for (const s of run?.steps ?? []) base[s.agentId] = s;
    return base;
  }, [run, activeIds]);

  const activeStep = steps[active];
  const doneCount = activeIds.filter((id) => steps[id]?.status === "done").length;
  const activeIdsRef = useRef(activeIds);

  // Keep the refs the streaming handler reads in sync with render state.
  useEffect(() => {
    activeIdsRef.current = activeIds;
  }, [activeIds]);
  useEffect(() => {
    manualRef.current = manual;
  }, [manual]);

  // Switching format can drop the agent that is currently selected.
  useEffect(() => {
    if (!activeIds.includes(active)) setActive(activeIds[0]);
  }, [activeIds, active]);

  useEffect(() => {
    if (activeStep?.status === "running" && outputRef.current) {
      outputRef.current.scrollTop = outputRef.current.scrollHeight;
    }
  }, [activeStep?.output, activeStep?.status]);

  const patchStep = useCallback(
    (
      agentId: AgentId,
      patch: Partial<RunStep> | ((prev: RunStep) => Partial<RunStep>),
    ) => {
      setRun((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          steps: prev.steps.map((s) =>
            s.agentId === agentId
              ? { ...s, ...(typeof patch === "function" ? patch(s) : patch) }
              : s,
          ),
        };
      });
    },
    [],
  );

  /**
   * Streaming deltas arrive a token at a time. Committing each one to state
   * rebuilt the whole run object and made <Markdown> re-parse an ever-longer
   * string from scratch — quadratic work and garbage that ran the browser tab
   * out of memory partway through a run. Buffer them and commit in batches.
   */
  const deltaBuffer = useRef<Map<AgentId, string>>(new Map());
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flushDeltas = useCallback(() => {
    if (flushTimer.current) {
      clearTimeout(flushTimer.current);
      flushTimer.current = null;
    }
    const buffered = deltaBuffer.current;
    if (!buffered.size) return;
    deltaBuffer.current = new Map();
    setRun((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        steps: prev.steps.map((s) => {
          const text = buffered.get(s.agentId);
          return text ? { ...s, output: s.output + text } : s;
        }),
      };
    });
  }, []);

  const queueDelta = useCallback(
    (agentId: AgentId, text: string) => {
      deltaBuffer.current.set(
        agentId,
        (deltaBuffer.current.get(agentId) ?? "") + text,
      );
      if (!flushTimer.current) {
        flushTimer.current = setTimeout(flushDeltas, DELTA_FLUSH_MS);
      }
    },
    [flushDeltas],
  );

  // A pending flush must not outlive the component.
  useEffect(
    () => () => {
      if (flushTimer.current) clearTimeout(flushTimer.current);
    },
    [],
  );

  const handleEvent = useCallback(
    (event: Record<string, unknown>) => {
      const agentId = event.agentId as AgentId | undefined;
      switch (event.type) {
        case "step_start":
          if (!agentId) return;
          setActive(agentId);
          setReviewIndex(null);
          patchStep(agentId, {
            status: "running",
            output: "",
            error: undefined,
            edited: false,
            startedAt: new Date().toISOString(),
            provider: event.provider as RunStep["provider"],
            model: event.model as string,
          });
          break;
        case "delta":
          if (!agentId) return;
          queueDelta(agentId, event.text as string);
          break;
        case "step_done":
          if (!agentId) return;
          // Land the buffered tail before the step's final payload replaces it.
          flushDeltas();
          patchStep(agentId, event.step as Partial<RunStep>);
          break;
        case "step_error":
          if (!agentId) return;
          flushDeltas();
          patchStep(agentId, {
            status: "error",
            error: event.message as string,
          });
          setError(event.message as string);
          failedIndexRef.current = activeIdsRef.current.indexOf(agentId);
          break;
        case "step_paused":
          // One agent finished and more remain; hold here for review.
          flushDeltas();
          setReviewIndex((event.nextIndex as number) - 1);
          break;
        case "run_done": {
          flushDeltas();
          const status = event.status as Run["status"];
          setRun((prev) => (prev ? { ...prev, status } : prev));
          if (event.message) setError(event.message as string);
          // In step-by-step mode, park on the final (or failed) step so the
          // human can still review — and re-run or edit — the last output.
          if (manualRef.current) {
            if (status === "completed") {
              setReviewIndex(activeIdsRef.current.length - 1);
            } else if (status === "failed" && failedIndexRef.current != null) {
              setReviewIndex(failedIndexRef.current);
            }
          }
          break;
        }
      }
    },
    [patchStep, queueDelta, flushDeltas],
  );

  /** Opens the SSE stream for one request — either a single step (manual) or the
   * whole pipeline (auto, when index is null) — and drains it into handleEvent. */
  const streamStep = useCallback(
    async (runId: string, index: number | null) => {
      setError(null);
      setRunning(true);
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        const res = await fetch(`/api/runs/${runId}/run`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(index === null ? {} : { stepIndex: index }),
          signal: controller.signal,
        });
        if (!res.body) throw new Error("Server stream পাওয়া যায়নি");

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split("\n\n");
          buffer = frames.pop() ?? "";
          for (const frame of frames) {
            const line = frame.trim();
            if (!line.startsWith("data:")) continue;
            handleEvent(JSON.parse(line.slice(5).trim()));
          }
        }
      } catch (e) {
        if ((e as Error).name !== "AbortError") {
          setError(e instanceof Error ? e.message : "অজানা error");
        }
      } finally {
        setRunning(false);
        abortRef.current = null;
      }
    },
    [handleEvent],
  );

  const start = useCallback(async () => {
    setError(null);
    if (!brief.objective.trim()) {
      setError("Objective দিন — এটা ছাড়া pipeline চালানো যাবে না।");
      return;
    }
    if (track === "custom" && !(brief.agentIds?.length ?? 0)) {
      setError("অন্তত একটা output সিলেক্ট করুন — কোন agent চলবে সেটা এখান থেকেই ঠিক হয়।");
      return;
    }
    if (track === "planner" && !brief.services?.trim()) {
      setError("Service lines দিন — ad group এগুলো থেকেই তৈরি হয়।");
      return;
    }
    setReviewIndex(null);
    failedIndexRef.current = null;
    setBriefOpen(false);
    setRunning(true);
    try {
      const created = await fetch("/api/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(brief),
      });
      if (!created.ok)
        throw new Error((await created.json()).error ?? "Run তৈরি করা যায়নি");
      const newRun: Run = await created.json();
      setRun(newRun);
      setActive(newRun.steps[0]?.agentId ?? agentIdsFor(brief.track)[0]);
      await streamStep(newRun.id, manual ? 0 : null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "অজানা error");
      setRunning(false);
    }
  }, [brief, manual, streamStep, track]);

  /** Approve the paused step and let the next agent run. */
  const continueNext = useCallback(
    (nextIndex: number) => {
      if (!run) return;
      setReviewIndex(null);
      streamStep(run.id, nextIndex);
    },
    [run, streamStep],
  );

  /** Re-run the paused (or failed) step with the current upstream context. */
  const rerunStep = useCallback(
    (index: number) => {
      if (!run) return;
      setReviewIndex(null);
      streamStep(run.id, index);
    },
    [run, streamStep],
  );

  /** Persist a human edit to a finished step's output before the next agent. */
  const saveEdit = useCallback(
    async (index: number, output: string) => {
      if (!run) return;
      const agentId = run.steps[index]?.agentId;
      const res = await fetch(`/api/runs/${run.id}/step`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ index, output }),
      });
      if (!res.ok) {
        setError((await res.json()).error ?? "Edit সেভ করা যায়নি");
        return;
      }
      if (agentId) patchStep(agentId, { output, edited: true });
    },
    [run, patchStep],
  );

  const stop = useCallback(() => {
    abortRef.current?.abort();
    setRunning(false);
  }, []);

  const toggleApproval = useCallback(async () => {
    if (!run) return;
    const next = !run.approvedByHuman;
    setRun({ ...run, approvedByHuman: next });
    await fetch(`/api/runs/${run.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ approvedByHuman: next }),
    });
  }, [run]);

  // The review controls attach to the step that is paused for a human, but only
  // while that step is the one on screen and nothing is streaming.
  const reviewingAgent =
    reviewIndex != null ? activeIds[reviewIndex] : null;
  const isReviewing =
    reviewingAgent != null && reviewingAgent === active && !running;
  const isLastReview =
    reviewIndex != null && reviewIndex === activeIds.length - 1;

  return (
    <div className="flex flex-col gap-6">
      {/* ── Run header ─────────────────────────────────────── */}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">
            {track === "seo" ? "SEO Blog Pipeline" : "Content Pipeline"}
          </p>
          <h1 className="grad-text mt-1 text-[26px] font-medium leading-tight tracking-[-0.025em]">
            {brief.title || "Untitled run"}
          </h1>
          <p className="mt-1 text-[12.5px] text-[var(--color-t2)]">
            <span style={{ color: "var(--color-brass)" }}>
              {brandProfiles.find((p) => p.id === brief.brandProfileId)?.name ??
                "No brand"}
            </span>
            {" · "}
            {brief.platform} · {brief.format} · {brief.contentLanguage}
            {run && (
              <>
                {" · "}
                <span className="tnum">
                  {doneCount}/{activeIds.length} agents complete
                </span>
              </>
            )}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            role="switch"
            aria-checked={manual}
            disabled={running}
            onClick={() => setManual((v) => !v)}
            title="প্রতিটা agent-এর পর থামবে, output edit করা যাবে, তারপর পরের agent চলবে।"
            className="btn-ghost flex items-center gap-2 rounded-[8px] px-3 py-2 text-[12.5px] disabled:opacity-40"
          >
            <span
              className="relative inline-block h-[16px] w-[28px] rounded-full transition-colors"
              style={{
                background: manual
                  ? "var(--color-brass)"
                  : "var(--color-line2)",
              }}
            >
              <span
                className="absolute top-[2px] h-[12px] w-[12px] rounded-full bg-white transition-all"
                style={{ left: manual ? "14px" : "2px" }}
              />
            </span>
            Review each step
          </button>
          {run && (
            <a
              href={`/api/runs/${run.id}/export`}
              className="btn-ghost rounded-[8px] px-3.5 py-2 text-[12.5px]"
            >
              Export .docx
            </a>
          )}
          {running ? (
            <button
              onClick={stop}
              className="btn-ghost rounded-[8px] px-4 py-2 text-[12.5px] font-medium"
              style={{ color: "var(--color-coral)" }}
            >
              Stop run
            </button>
          ) : (
            <button
              onClick={start}
              className="btn-brass rounded-[8px] px-5 py-2 text-[12.5px] font-semibold"
            >
              {manual ? "Run — step by step" : "Run pipeline"}
            </button>
          )}
        </div>
      </header>

      {/* ── Signal chain ───────────────────────────────────── */}
      <SignalChain
        roles={roles}
        steps={steps}
        active={active}
        hasRun={Boolean(run)}
        onSelect={setActive}
      />

      {error && (
        <p
          className="rounded-[5px] border px-4 py-2.5 text-[12.5px]"
          style={{
            borderColor: "color-mix(in srgb, var(--color-coral) 35%, transparent)",
            background: "color-mix(in srgb, var(--color-coral) 8%, transparent)",
            color: "var(--color-coral)",
          }}
        >
          {error}
        </p>
      )}

      {/* ── Final deliverable (once the run finishes) ──────── */}
      {run && (run.status === "completed" || run.status === "failed") && (
        <DeliverablePreview run={run} />
      )}

      {/* ── Brief + output ─────────────────────────────────── */}
      <div className="grid gap-5 lg:grid-cols-[350px_minmax(0,1fr)]">
        <BriefPanel
          brief={brief}
          setBrief={setBrief}
          brandProfiles={brandProfiles}
          wordpressSites={wordpressSites}
          headlessSites={headlessSites}
          open={briefOpen}
          setOpen={setBriefOpen}
          run={run}
          onToggleApproval={toggleApproval}
        />
        <OutputPanel
          step={activeStep}
          agentId={active}
          outputRef={outputRef}
          reviewing={isReviewing}
          reviewIndex={reviewIndex}
          isLastReview={isLastReview}
          busy={running}
          onSaveEdit={saveEdit}
          onContinue={() => reviewIndex != null && continueNext(reviewIndex + 1)}
          onRerun={() => reviewIndex != null && rerunStep(reviewIndex)}
          onFinish={() => setReviewIndex(null)}
        />
      </div>
    </div>
  );
}

/* ───────────────────────── Signal chain ───────────────────────── */

function SignalChain({
  roles,
  steps,
  active,
  hasRun,
  onSelect,
}: {
  roles: ReturnType<typeof rolesFor>;
  steps: Record<AgentId, RunStep>;
  active: AgentId;
  hasRun: boolean;
  onSelect: (id: AgentId) => void;
}) {
  return (
    <div className="scroll-thin overflow-x-auto">
      <div className="glass edge-lit flex min-w-[860px] overflow-hidden">
        {roles.map((role, i) => {
          const isHuman = Boolean(role.human);
          const step = isHuman ? null : steps[role.id as AgentId];
          const status: StepStatus = isHuman
            ? hasRun
              ? "done"
              : "pending"
            : (step?.status ?? "pending");
          const selected = !isHuman && role.id === active;
          const s = STATUS[status];

          return (
            <button
              key={role.id}
              disabled={isHuman}
              onClick={() => !isHuman && onSelect(role.id as AgentId)}
              className={`group relative min-w-0 flex-1 px-4 pb-4 pt-3.5 text-left transition-colors ${
                i > 0 ? "border-l border-black/[0.06]" : ""
              } ${isHuman ? "cursor-default" : "hover:bg-black/[0.03]"} ${
                status === "running" ? "lit" : ""
              }`}
              style={
                selected
                  ? {
                      background:
                        "linear-gradient(180deg, color-mix(in srgb, var(--color-brass) 12%, transparent), transparent)",
                    }
                  : undefined
              }
            >
              <div className="flex items-baseline justify-between gap-2">
                {/* Numbered by position, since which agents run varies by format. */}
                <span className="eyebrow">
                  {isHuman ? "IN" : String(i).padStart(2, "0")}
                </span>
                <span
                  className="eyebrow"
                  style={{ color: s.color, letterSpacing: "0.1em" }}
                >
                  {isHuman && !hasRun ? "" : s.label}
                </span>
              </div>

              <p className="mt-2.5 leading-none">
                <Callsign
                  meta={role}
                  gradient={selected}
                  style={
                    selected
                      ? undefined
                      : {
                          color: isHuman ? "var(--color-t2)" : "var(--color-t1)",
                          textShadow:
                            status === "running"
                              ? "0 0 18px color-mix(in srgb, var(--color-brass) 55%, transparent)"
                              : undefined,
                        }
                  }
                />
              </p>
              <p className="mt-1.5 truncate text-[11.5px] text-[var(--color-t3)]">
                {role.name}
              </p>

              {/* Status is encoded in the rail, not only in colour. */}
              <span
                className="absolute inset-x-0 bottom-0 h-[2px] overflow-hidden"
                style={{ background: "rgba(23,30,60,0.08)" }}
              >
                <span
                  className={`block h-full ${status === "running" ? "sweep relative" : ""}`}
                  style={{
                    background:
                      status === "pending"
                        ? "transparent"
                        : `linear-gradient(90deg, transparent, ${s.bar}, transparent)`,
                    width: status === "pending" ? "0%" : "100%",
                    opacity: status === "running" ? 0.4 : 1,
                    boxShadow:
                      status === "pending"
                        ? undefined
                        : `0 0 12px color-mix(in srgb, ${s.bar} 65%, transparent)`,
                  }}
                />
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ───────────────────────── Brief panel ───────────────────────── */

function BriefPanel({
  brief,
  setBrief,
  brandProfiles,
  wordpressSites,
  headlessSites,
  open,
  setOpen,
  run,
  onToggleApproval,
}: {
  brief: Brief;
  setBrief: Dispatch<SetStateAction<Brief>>;
  brandProfiles: BrandProfile[];
  wordpressSites: WordPressSite[];
  headlessSites: HeadlessSite[];
  open: boolean;
  setOpen: (v: boolean) => void;
  run: Run | null;
  onToggleApproval: () => void;
}) {
  // Functional updates throughout: two edits landing in the same tick would
  // otherwise both read the same stale brief and the second would win.
  const set = (patch: Partial<Brief>) => setBrief((b) => ({ ...b, ...patch }));

  const isCustom = brief.track === "custom";
  const isPlanner = brief.track === "planner";
  const selectedAgents = brief.agentIds ?? [];
  // On the unified page, which brief fields to show follows the selected agents.
  const SEO_AGENTS = new Set<AgentId>([
    "quarry",
    "recon",
    "scribe",
    "polish",
    "herald",
  ]);
  const SOCIAL_AGENTS = new Set<AgentId>([
    "research",
    "ideator",
    "copywriter",
    "caption",
    "approver",
  ]);
  const showSeo = isCustom
    ? selectedAgents.some((a) => SEO_AGENTS.has(a))
    : brief.track === "seo";
  const showSocial = isCustom
    ? selectedAgents.some((a) => SOCIAL_AGENTS.has(a))
    : brief.track === "social";
  // Labels/placeholders that ask "is this purely an article?".
  const isSeo = showSeo && !showSocial;

  const assets = brief.mediaAssets ?? [];
  // Slots are always 1..n and contiguous, because SCRIBE is told to use each
  // one exactly once — a gap would invite it to reference a slot that is gone.
  const updateAssets = (fn: (list: MediaAsset[]) => MediaAsset[]) =>
    setBrief((b) => ({
      ...b,
      mediaAssets: fn(b.mediaAssets ?? []).map((a, i) => ({ ...a, slot: i + 1 })),
    }));
  const addAsset = (type: MediaAsset["type"]) =>
    updateAssets((list) => [...list, { slot: 0, type, url: "", description: "" }]);
  const patchAsset = (index: number, patch: Partial<MediaAsset>) =>
    updateAssets((list) =>
      list.map((a, i) => (i === index ? { ...a, ...patch } : a)),
    );
  const removeAsset = (index: number) =>
    updateAssets((list) => list.filter((_, i) => i !== index));
  const formats = isSeo
    ? SEO_FORMATS
    : showSeo
      ? [...SOCIAL_FORMATS, ...SEO_FORMATS]
      : SOCIAL_FORMATS;
  const platforms = isSeo ? SEO_PLATFORMS : PLATFORMS;

  return (
    <aside className="flex flex-col gap-4">
      <section className="glass edge-lit">
        <button
          onClick={() => setOpen(!open)}
          className="flex w-full items-center justify-between px-4 py-3.5 text-left"
        >
          <span className="flex items-baseline gap-2">
            <span className="callsign text-[13px] text-[var(--color-t1)]">
              ORIGIN
            </span>
            <span className="text-[11.5px] text-[var(--color-t3)]">
              Brief Provider
            </span>
          </span>
          <span className="text-[var(--color-t3)]">{open ? "–" : "+"}</span>
        </button>

        {open && (
          <div className="flex flex-col gap-3.5 border-t border-[var(--color-line)] px-4 py-4">
            {isCustom && (
              <OutputSelector brief={brief} setBrief={setBrief} />
            )}

            <Field label={isSeo ? "Article working title" : "Campaign title"}>
              <input
                className="field"
                value={brief.title}
                onChange={(e) => set({ title: e.target.value })}
                placeholder={
                  isSeo
                    ? "Best website developer in Bangladesh"
                    : "Eid campaign — new arrivals"
                }
              />
            </Field>

            <Field label="Brand profile">
              <select
                className="field"
                value={brief.brandProfileId}
                onChange={(e) => set({ brandProfileId: e.target.value })}
              >
                {brandProfiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <p className="mt-1.5 text-[11px] text-[var(--color-t3)]">
                {brandProfiles.find((p) => p.id === brief.brandProfileId)
                  ?.websiteUrl || "কোনো website URL সেট করা নেই"}
              </p>
            </Field>

            {showSeo && (
              <>
                <Field label="Seed keyword" required>
                  <input
                    className="field"
                    value={brief.seedKeyword ?? ""}
                    onChange={(e) => set({ seedKeyword: e.target.value })}
                    placeholder="best website developer in bangladesh"
                  />
                  <p className="mt-1.5 text-[11px] text-[var(--color-t3)]">
                    QUARRY এটা থেকেই cluster বানাবে
                  </p>
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Article length (words)">
                    <input
                      className="field tnum"
                      type="number"
                      min={300}
                      max={6000}
                      step={100}
                      value={brief.wordCount ?? ""}
                      onChange={(e) =>
                        set({
                          wordCount: e.target.value
                            ? Number(e.target.value)
                            : undefined,
                        })
                      }
                      placeholder="1500"
                    />
                  </Field>
                  <Field label="Ahrefs country">
                    <select
                      className="field"
                      value={brief.ahrefsCountry ?? "bd"}
                      onChange={(e) => set({ ahrefsCountry: e.target.value })}
                    >
                      {AHREFS_COUNTRIES.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                <p className="-mt-1 text-[11px] text-[var(--color-t3)]">
                  খালি রাখলে RECON top-ranking page দেখে নিজে ঠিক করবে
                </p>

                <Field label="Existing URL to refresh (optional)">
                  <input
                    className="field"
                    value={brief.targetUrl ?? ""}
                    onChange={(e) => set({ targetUrl: e.target.value })}
                    placeholder="https://…  — cannibalization এড়াতে"
                  />
                </Field>

                <Field label="Publish to">
                  {wordpressSites.length || headlessSites.length ? (
                    <select
                      className="field"
                      // A prefixed value keeps the two id spaces apart and lets
                      // one dropdown drive both wordpressSiteId and headlessSiteId.
                      value={
                        brief.headlessSiteId
                          ? `hl:${brief.headlessSiteId}`
                          : `wp:${brief.wordpressSiteId ?? wordpressSites[0]?.id ?? ""}`
                      }
                      onChange={(e) => {
                        const [kind, id] = e.target.value.split(":");
                        set(
                          kind === "hl"
                            ? { headlessSiteId: id, wordpressSiteId: undefined }
                            : { wordpressSiteId: id, headlessSiteId: undefined },
                        );
                      }}
                    >
                      {wordpressSites.length > 0 && (
                        <optgroup label="WordPress">
                          {wordpressSites.map((s) => (
                            <option key={s.id} value={`wp:${s.id}`}>
                              {s.label || s.siteUrl}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {headlessSites.length > 0 && (
                        <optgroup label="Headless / custom">
                          {headlessSites.map((s) => (
                            <option key={s.id} value={`hl:${s.id}`}>
                              {s.label || s.apiUrl}
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                  ) : (
                    <p className="text-[11.5px] text-[var(--color-t3)]">
                      কোনো site যুক্ত করা নেই — Settings থেকে WordPress বা headless
                      target যোগ করুন। এখন HERALD শুধু paste-ready package দেবে।
                    </p>
                  )}
                </Field>

                <Field label="Images & videos (optional)">
                  <div className="flex flex-col gap-2">
                    {assets.map((asset, i) => (
                      <div
                        key={i}
                        className="flex flex-col gap-1.5 rounded-md border border-[var(--color-line)] px-2.5 py-2"
                      >
                        <div className="flex items-center gap-2">
                          <span className="tnum shrink-0 text-[11px] font-medium text-[var(--color-accent)]">
                            #{asset.slot}
                          </span>
                          <select
                            className="field w-[104px] shrink-0 text-[11.5px]"
                            value={asset.type}
                            onChange={(e) =>
                              patchAsset(i, {
                                type: e.target.value as MediaAsset["type"],
                              })
                            }
                          >
                            <option value="image">Image</option>
                            <option value="video">Video</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => removeAsset(i)}
                            className="ml-auto shrink-0 px-1.5 text-[15px] leading-none text-[var(--color-t3)] hover:text-[var(--color-t1)]"
                            aria-label={`Remove slot ${asset.slot}`}
                          >
                            ×
                          </button>
                        </div>
                        {/* Own line: the sidebar is too narrow to put a URL
                            beside anything, and `.field` is width:100%. */}
                        <input
                          className="field text-[11.5px]"
                          value={asset.url}
                          onChange={(e) => patchAsset(i, { url: e.target.value })}
                          placeholder={
                            asset.type === "video"
                              ? "https://youtube.com/watch?v=…"
                              : "https://…/photo.jpg"
                          }
                        />
                        <input
                          className="field text-[11.5px]"
                          value={asset.description}
                          onChange={(e) =>
                            patchAsset(i, { description: e.target.value })
                          }
                          placeholder={
                            asset.type === "video"
                              ? "What the video covers"
                              : "What it shows — becomes the alt text"
                          }
                        />
                      </div>
                    ))}
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => addAsset("image")}
                        className="rounded-md border border-[var(--color-line)] px-2.5 py-1 text-[11.5px] text-[var(--color-t2)] hover:text-[var(--color-t1)]"
                      >
                        + Image
                      </button>
                      <button
                        type="button"
                        onClick={() => addAsset("video")}
                        className="rounded-md border border-[var(--color-line)] px-2.5 py-1 text-[11.5px] text-[var(--color-t2)] hover:text-[var(--color-t1)]"
                      >
                        + YouTube video
                      </button>
                    </div>
                  </div>
                  <p className="mt-1.5 text-[11px] text-[var(--color-t3)]">
                    SCRIBE প্রতিটা article-এর প্রাসঙ্গিক জায়গায় বসাবে। Image গুলো
                    WordPress media library-তে upload হবে; প্রথমটা featured image।
                  </p>
                </Field>
              </>
            )}

            <Field label="Content language">
              <select
                className="field"
                value={brief.contentLanguage}
                onChange={(e) =>
                  set({ contentLanguage: e.target.value as ContentLanguage })
                }
              >
                {LANGUAGES.map((l) => (
                  <option key={l.value} value={l.value}>
                    {l.label}
                  </option>
                ))}
              </select>
              <p className="mt-1.5 text-[11px] text-[var(--color-t3)]">
                {LANGUAGES.find((l) => l.value === brief.contentLanguage)?.hint}
              </p>
            </Field>

            <Field label="Objective" required>
              <textarea
                className="field h-[70px] resize-y"
                value={brief.objective}
                onChange={(e) => set({ objective: e.target.value })}
                placeholder="What should this achieve? Be specific and measurable."
              />
            </Field>

            <Field label="Target audience">
              <textarea
                className="field h-[58px] resize-y"
                value={brief.audience}
                onChange={(e) => set({ audience: e.target.value })}
                placeholder="Age, location, behaviour, what they already believe."
              />
            </Field>

            <Field label="Target location / market">
              <input
                className="field"
                value={brief.geoLocation ?? ""}
                onChange={(e) => set({ geoLocation: e.target.value })}
                placeholder="Dhaka, Bangladesh · United States · London, UK"
              />
              <p className="mt-1.5 text-[11px] text-[var(--color-t3)]">
                কোন দেশ/শহরের জন্য লিখছেন — research, examples, currency ও phrasing
                এই market অনুযায়ী হবে।
              </p>
            </Field>

            <Field label="Product">
              <input
                className="field"
                value={brief.product}
                onChange={(e) => set({ product: e.target.value })}
              />
            </Field>

            <Field label="Offer">
              <input
                className="field"
                value={brief.offer}
                onChange={(e) => set({ offer: e.target.value })}
                placeholder="Discount, free trial, bundle — or none"
              />
            </Field>

            {isPlanner && (
              <>
                <Field label="Service lines / offerings" required>
                  <textarea
                    className="field h-[92px] resize-y"
                    value={brief.services ?? ""}
                    onChange={(e) => set({ services: e.target.value })}
                    placeholder={
                      "One service per line —\nCustom software development\nBusiness automation\nERP & CRM integration"
                    }
                  />
                  <p className="mt-1.5 text-[11px] text-[var(--color-t3)]">
                    প্রতি লাইনে একটা service — এগুলো থেকেই ad group তৈরি হবে।
                  </p>
                </Field>
                <Field label="Advertising channel(s)">
                  <MultiChips
                    options={AD_CHANNELS}
                    value={brief.channel ?? []}
                    onChange={(next) => set({ channel: next })}
                  />
                  <p className="mt-1.5 text-[11px] text-[var(--color-t3)]">
                    একাধিক নিলে প্রতিটা channel-এর জন্য আলাদা structure বানানো হবে।
                  </p>
                </Field>
                <Field label="Duration">
                  <select
                    className="field"
                    value={String(brief.campaignDurationDays ?? 90)}
                    onChange={(e) =>
                      set({ campaignDurationDays: Number(e.target.value) })
                    }
                  >
                    {PLANNER_DURATIONS.map((d) => (
                      <option key={d} value={d}>
                        {d} days
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Lead magnet type(s)">
                  <MultiChips
                    options={LEAD_MAGNETS}
                    value={brief.leadMagnet ?? []}
                    onChange={(next) => set({ leadMagnet: next })}
                  />
                </Field>
              </>
            )}

            {!isPlanner && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Platform">
                <select
                  className="field"
                  value={brief.platform}
                  onChange={(e) => set({ platform: e.target.value })}
                >
                  {platforms.map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
              </Field>
              <Field label="Format">
                <select
                  className="field"
                  value={brief.format}
                  onChange={(e) => set({ format: e.target.value })}
                >
                  {formats.map((f) => (
                    <option key={f}>{f}</option>
                  ))}
                </select>
              </Field>
            </div>
            )}

            <Field label="Deadline">
              <input
                className="field"
                value={brief.deadline}
                onChange={(e) => set({ deadline: e.target.value })}
                placeholder="5 August, publish 9am"
              />
            </Field>

            <Field label="Extra context">
              <textarea
                className="field h-[70px] resize-y"
                value={brief.extraContext}
                onChange={(e) => set({ extraContext: e.target.value })}
                placeholder="Competitors, mandatory claims, links, past posts that worked…"
              />
            </Field>
          </div>
        )}
      </section>

      {run && (
        <section className="flex flex-col gap-3 glass edge-lit px-4 py-3.5">
          <label className="flex cursor-pointer items-center gap-2.5">
            <input
              type="checkbox"
              checked={run.approvedByHuman}
              onChange={onToggleApproval}
              className="h-3.5 w-3.5 accent-[var(--color-jade)]"
            />
            <span
              className="text-[12.5px]"
              style={{
                color: run.approvedByHuman
                  ? "var(--color-jade)"
                  : "var(--color-t2)",
              }}
            >
              Stakeholder sign-off
            </span>
          </label>
          <Link
            href={`/history/${run.id}`}
            className="text-[11.5px] text-[var(--color-t2)] transition-colors hover:text-[var(--color-brass)]"
          >
            Open saved run →
          </Link>
        </section>
      )}
    </aside>
  );
}

/* ─────────────────────── Multi-select chips ─────────────────────── */

function MultiChips({
  options,
  value,
  onChange,
}: {
  options: string[];
  value: string[];
  onChange: (next: string[]) => void;
}) {
  const toggle = (opt: string) =>
    onChange(
      value.includes(opt) ? value.filter((v) => v !== opt) : [...value, opt],
    );
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((opt) => {
        const on = value.includes(opt);
        return (
          <button
            key={opt}
            type="button"
            onClick={() => toggle(opt)}
            aria-pressed={on}
            className="rounded-[6px] border px-2.5 py-1.5 text-[11.5px] transition-colors"
            style={{
              borderColor: on ? "var(--color-brass)" : "var(--color-line)",
              color: on ? "var(--color-brass)" : "var(--color-t2)",
              background: on
                ? "color-mix(in srgb, var(--color-brass) 10%, transparent)"
                : "transparent",
            }}
          >
            {opt}
          </button>
        );
      })}
    </div>
  );
}

/* ─────────────────────── Output selector (Studio) ─────────────────────── */

function OutputSelector({
  brief,
  setBrief,
}: {
  brief: Brief;
  setBrief: Dispatch<SetStateAction<Brief>>;
}) {
  const outputs = brief.outputs ?? [];
  const agents = new Set(brief.agentIds ?? []);

  // Toggling a preset recomputes the agent set from all selected presets. Manual
  // agent toggles (below) then adjust that set without touching the presets —
  // that is the "hybrid" behaviour.
  const toggleOutput = (id: OutputId) => {
    const next = outputs.includes(id)
      ? outputs.filter((o) => o !== id)
      : [...outputs, id];
    setBrief((b) => ({ ...b, outputs: next, agentIds: agentsForOutputs(next) }));
  };
  const toggleAgent = (id: AgentId) => {
    const next = new Set(brief.agentIds ?? []);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setBrief((b) => ({ ...b, agentIds: sortAgents([...next]) }));
  };

  return (
    <div className="flex flex-col gap-3 rounded-md border border-[var(--color-line)] p-3">
      <p className="eyebrow">What do you want?</p>
      <div className="flex flex-col gap-1">
        {OUTPUTS.map((o) => {
          const on = outputs.includes(o.id);
          return (
            <label
              key={o.id}
              className="flex cursor-pointer items-start gap-2.5 rounded-[5px] px-2 py-1.5"
              style={{
                background: on
                  ? "color-mix(in srgb, var(--color-brass) 8%, transparent)"
                  : "transparent",
              }}
            >
              <input
                type="checkbox"
                checked={on}
                onChange={() => toggleOutput(o.id)}
                className="mt-0.5 h-3.5 w-3.5 accent-[var(--color-brass)]"
              />
              <span className="min-w-0">
                <span className="block text-[12.5px] text-[var(--color-t1)]">
                  {o.label}
                </span>
                <span className="block text-[11px] text-[var(--color-t3)]">
                  {o.description}
                </span>
              </span>
            </label>
          );
        })}
      </div>

      <details>
        <summary className="cursor-pointer text-[11.5px] text-[var(--color-t2)] hover:text-[var(--color-t1)]">
          Fine-tune agents ({agents.size})
        </summary>
        <div className="mt-2 flex flex-col gap-1">
          {AGENT_ORDER.map((id) => {
            const meta = META_BY_ID[id];
            const on = agents.has(id);
            return (
              <label
                key={id}
                className="flex cursor-pointer items-center gap-2 text-[11.5px]"
              >
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => toggleAgent(id)}
                  className="h-3 w-3 accent-[var(--color-brass)]"
                />
                <span
                  className="callsign"
                  style={{
                    color: on ? "var(--color-brass)" : "var(--color-t3)",
                  }}
                >
                  {meta?.codename}
                </span>
                <span className="text-[var(--color-t3)]">{meta?.name}</span>
              </label>
            );
          })}
        </div>
      </details>
    </div>
  );
}

/* ───────────────────────── Output panel ───────────────────────── */

function OutputPanel({
  step,
  agentId,
  outputRef,
  reviewing = false,
  reviewIndex = null,
  isLastReview = false,
  busy = false,
  onSaveEdit,
  onContinue,
  onRerun,
  onFinish,
}: {
  step?: RunStep;
  agentId: AgentId;
  outputRef: React.RefObject<HTMLDivElement | null>;
  reviewing?: boolean;
  reviewIndex?: number | null;
  isLastReview?: boolean;
  busy?: boolean;
  onSaveEdit?: (index: number, output: string) => Promise<void>;
  onContinue?: () => void;
  onRerun?: () => void;
  onFinish?: () => void;
}) {
  const meta = META_BY_ID[agentId];
  const status = step?.status ?? "pending";
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const elapsed = useElapsed(step);

  // Leaving review (next agent runs, or a different agent selected) closes the
  // editor so a stale draft never lingers over another step's output.
  useEffect(() => {
    if (!reviewing) setEditing(false);
  }, [reviewing]);

  const copy = async () => {
    if (!step?.output) return;
    await navigator.clipboard.writeText(step.output);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  const beginEdit = () => {
    setDraft(step?.output ?? "");
    setEditing(true);
  };

  const persistDraft = async () => {
    if (reviewIndex == null || !onSaveEdit) return;
    if (draft !== (step?.output ?? "")) {
      setSaving(true);
      await onSaveEdit(reviewIndex, draft);
      setSaving(false);
    }
    setEditing(false);
  };

  const approve = async () => {
    // Save any open edit first so the next agent reads the edited text.
    if (editing) await persistDraft();
    if (isLastReview) onFinish?.();
    else onContinue?.();
  };

  const wordCount = (editing ? draft : step?.output ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;

  return (
    <section className="flex min-h-[560px] flex-col glass edge-lit">
      <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-[var(--color-line)] px-5 py-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-2.5">
            {meta && (
              <h2 className="text-[var(--color-t1)]">
                <Callsign meta={meta} size={16} />
              </h2>
            )}
            <span className="text-[12.5px] text-[var(--color-t2)]">
              {meta?.name}
            </span>
            <span
              className="eyebrow"
              style={{ color: STATUS[status].color, letterSpacing: "0.1em" }}
            >
              {STATUS[status].label}
            </span>
            {step?.edited && (
              <span
                className="eyebrow rounded-[3px] px-1.5 py-0.5"
                style={{
                  color: "var(--color-brass)",
                  background:
                    "color-mix(in srgb, var(--color-brass) 12%, transparent)",
                  letterSpacing: "0.1em",
                }}
              >
                Edited
              </span>
            )}
          </div>
          <p className="mt-1 text-[11.5px] text-[var(--color-t3)]">
            {meta?.tagline}
          </p>
        </div>

        <div className="flex items-center gap-4">
          {step?.model && (
            <Meter label="Model" value={step.model} />
          )}
          {elapsed && <Meter label="Elapsed" value={elapsed} mono />}
          {step?.usage && (
            <Meter
              label="Tokens"
              value={`${fmt(step.usage.inputTokens)} / ${fmt(step.usage.outputTokens)}`}
              mono
            />
          )}
          <button
            onClick={copy}
            disabled={!step?.output}
            className="rounded-[4px] border border-[var(--color-line)] px-2.5 py-1.5 text-[11.5px] text-[var(--color-t2)] transition-colors hover:border-[var(--color-line2)] hover:text-[var(--color-t1)] disabled:opacity-35"
          >
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      </header>

      <div
        ref={outputRef}
        className="scroll-thin max-h-[calc(100vh-360px)] flex-1 overflow-y-auto px-6 py-5"
      >
        {step?.error && (
          <p
            className="mb-5 rounded-[5px] border px-4 py-2.5 text-[12.5px]"
            style={{
              borderColor:
                "color-mix(in srgb, var(--color-coral) 35%, transparent)",
              background:
                "color-mix(in srgb, var(--color-coral) 8%, transparent)",
              color: "var(--color-coral)",
            }}
          >
            {step.error}
          </p>
        )}

        {editing ? (
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            spellCheck={false}
            className="scroll-thin h-[calc(100vh-440px)] min-h-[320px] w-full resize-none rounded-[6px] border border-[var(--color-line2)] bg-[var(--color-bg)] px-4 py-3 font-[family-name:var(--font-mono)] text-[13px] leading-[1.6] text-[var(--color-t1)] outline-none focus:border-[var(--color-brass)]"
          />
        ) : step?.output ? (
          <>
            {/* While the text is still arriving it is rendered as one plain
                node. Parsing it into a block tree on every update means
                re-parsing an ever-longer string — quadratic work that ran the
                tab out of memory. The formatted view lands the moment the
                agent finishes. */}
            {status === "running" ? (
              <p className="max-w-[76ch] whitespace-pre-wrap text-[13.5px] leading-[1.65] text-[var(--color-t2)]">
                {step.output}
                <span
                  className="caret ml-0.5 inline-block h-[15px] w-[7px] translate-y-[2px]"
                  style={{ background: "var(--color-brass)" }}
                />
              </p>
            ) : (
              <Markdown text={step.output} />
            )}
            {!!step.citations?.length && (
              <Sources citations={step.citations} />
            )}
          </>
        ) : (
          <EmptyState status={status} codename={meta?.codename ?? ""} />
        )}
      </div>

      {reviewing && (
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--color-line)] px-5 py-3.5">
          <div className="flex items-center gap-3 text-[11.5px] text-[var(--color-t3)]">
            <span className="eyebrow" style={{ color: "var(--color-brass)" }}>
              {isLastReview ? "Final output — review" : "Paused for review"}
            </span>
            <span className="tnum">{wordCount} words</span>
            {editing && <span>editing…</span>}
          </div>
          <div className="flex items-center gap-2">
            {editing ? (
              <>
                <button
                  onClick={() => setEditing(false)}
                  disabled={saving}
                  className="btn-ghost rounded-[8px] px-3.5 py-2 text-[12px] disabled:opacity-40"
                >
                  Cancel
                </button>
                <button
                  onClick={persistDraft}
                  disabled={saving}
                  className="btn-ghost rounded-[8px] px-3.5 py-2 text-[12px] font-medium disabled:opacity-40"
                  style={{ color: "var(--color-brass)" }}
                >
                  {saving ? "Saving…" : "Save edit"}
                </button>
              </>
            ) : (
              <button
                onClick={beginEdit}
                disabled={busy || status !== "done"}
                className="btn-ghost rounded-[8px] px-3.5 py-2 text-[12px] disabled:opacity-40"
              >
                Edit output
              </button>
            )}
            <button
              onClick={onRerun}
              disabled={busy || saving}
              className="btn-ghost rounded-[8px] px-3.5 py-2 text-[12px] disabled:opacity-40"
            >
              Re-run this agent
            </button>
            <button
              onClick={approve}
              disabled={busy || saving || status !== "done"}
              className="btn-brass rounded-[8px] px-4 py-2 text-[12px] font-semibold disabled:opacity-40"
            >
              {isLastReview ? "Approve & finish" : "Approve & continue →"}
            </button>
          </div>
        </footer>
      )}
    </section>
  );
}

function EmptyState({
  status,
  codename,
}: {
  status: StepStatus;
  codename: string;
}) {
  return (
    <div className="flex h-full min-h-[380px] flex-col items-center justify-center gap-2 text-center">
      <span className="eyebrow">
        {status === "running" ? `${codename} is working` : "Awaiting input"}
      </span>
      <p className="max-w-[320px] text-[12.5px] text-[var(--color-t3)]">
        {status === "running"
          ? "Reasoning and searching before the first token arrives."
          : "Fill in the brief on the left, then run the pipeline."}
      </p>
    </div>
  );
}

function Sources({ citations }: { citations: { title: string; url: string }[] }) {
  return (
    <div className="mt-8 border-t border-[var(--color-line)] pt-5">
      <p className="eyebrow">Sources · {citations.length}</p>
      <ol className="mt-3 flex flex-col gap-1.5">
        {citations.map((c, i) => (
          <li key={c.url} className="flex gap-3 text-[12px]">
            <span className="tnum shrink-0 text-[var(--color-t3)]">
              {String(i + 1).padStart(2, "0")}
            </span>
            <a
              href={c.url}
              target="_blank"
              rel="noreferrer"
              className="text-[var(--color-t2)] transition-colors hover:text-[var(--color-brass)]"
            >
              {c.title}
            </a>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Meter({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="eyebrow">{label}</span>
      <span
        className={`text-[11.5px] text-[var(--color-t2)] ${mono ? "tnum font-[family-name:var(--font-mono)]" : ""}`}
      >
        {value}
      </span>
    </div>
  );
}

/** Live timer for the running step; frozen duration once it finishes. */
function useElapsed(step?: RunStep): string | null {
  const [, tick] = useState(0);

  useEffect(() => {
    if (step?.status !== "running") return;
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [step?.status]);

  if (!step?.startedAt) return null;
  const end =
    step.status === "running" ? Date.now() : new Date(step.finishedAt ?? 0).getTime();
  if (!end) return null;
  const secs = Math.max(0, Math.round((end - new Date(step.startedAt).getTime()) / 1000));
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
}

const fmt = (n: number) => n.toLocaleString("en-US");

function Field({
  label,
  required,
  children,
}: {
  label: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="eyebrow mb-1.5 block">
        {label}
        {required && <span style={{ color: "var(--color-brass)" }}> *</span>}
      </span>
      {children}
    </label>
  );
}
