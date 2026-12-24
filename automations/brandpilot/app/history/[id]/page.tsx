import Link from "next/link";
import { notFound } from "next/navigation";
import { Callsign } from "@/components/Callsign";
import { DeliverablePreview } from "@/components/DeliverablePreview";
import { Markdown } from "@/components/Markdown";
import { META_BY_ID } from "@/lib/agent-meta";
import { WordPressPush } from "@/components/WordPressPush";
import { HeadlessPush } from "@/components/HeadlessPush";
import { StepActions } from "@/components/StepActions";
import { ReviewControls } from "@/components/ReviewControls";
import { getCurrentUser } from "@/lib/auth";
import {
  getConfig,
  getRun,
  resolveHeadlessSite,
  resolveWordPressSite,
} from "@/lib/store";

export const dynamic = "force-dynamic";

const STATUS_COLOR: Record<string, string> = {
  pending: "var(--color-t3)",
  running: "var(--color-brass)",
  done: "var(--color-jade)",
  error: "var(--color-coral)",
};

export default async function RunDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await getCurrentUser();
  const run = await getRun(id, user?.id);
  if (!run) notFound();

  const config = await getConfig(user?.id ?? "");
  // The brief targets one or the other. A headless selection wins; otherwise
  // fall back to WordPress, preserving the original behaviour.
  const usesHeadless = Boolean(run.brief.headlessSiteId);
  const wpSite = usesHeadless
    ? null
    : resolveWordPressSite(config, run.brief.wordpressSiteId);
  const headlessSite = usesHeadless
    ? resolveHeadlessSite(config, run.brief.headlessSiteId)
    : null;

  const briefRows: [string, string][] = [
    ["Content language", run.brief.contentLanguage],
    ["Objective", run.brief.objective],
    ["Audience", run.brief.audience],
    ["Target location / market", run.brief.geoLocation ?? ""],
    ["Product", run.brief.product],
    ["Offer", run.brief.offer],
    ["Platform", run.brief.platform],
    ["Format", run.brief.format],
    ["Deadline", run.brief.deadline],
    ["Extra context", run.brief.extraContext],
  ];

  const totalIn = run.steps.reduce((n, s) => n + (s.usage?.inputTokens ?? 0), 0);
  const totalOut = run.steps.reduce((n, s) => n + (s.usage?.outputTokens ?? 0), 0);
  const sources = run.steps.reduce((n, s) => n + (s.citations?.length ?? 0), 0);

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Link
            href="/history"
            className="eyebrow transition-colors hover:text-[var(--color-t2)]"
          >
            ← History
          </Link>
          <h1 className="grad-text mt-2 text-[26px] font-medium tracking-[-0.025em]">
            {run.brief.title || "Untitled campaign"}
          </h1>
          <p className="mt-1 text-[12.5px] text-[var(--color-t2)]">
            {run.brand.brandName || "No brand set"} · {run.brief.platform} ·{" "}
            {run.brief.format} ·{" "}
            <span className="tnum">
              {new Date(run.createdAt).toLocaleString()}
            </span>
          </p>
        </div>
        <a
          href={`/api/runs/${run.id}/export`}
          className="btn-brass rounded-[8px] px-5 py-2 text-[12.5px] font-semibold"
        >
          Download .docx
        </a>
      </header>

      {/* Run summary strip */}
      <dl className="grid grid-cols-2 overflow-hidden glass edge-lit sm:grid-cols-4">
        <Stat label="Status" value={run.status} color={STATUS_COLOR[run.status === "completed" ? "done" : run.status === "failed" ? "error" : "running"]} />
        <Stat
          label="Sign-off"
          value={run.approvedByHuman ? "Approved" : "Pending"}
          color={run.approvedByHuman ? "var(--color-jade)" : undefined}
        />
        <Stat label="Tokens in / out" value={`${totalIn.toLocaleString()} / ${totalOut.toLocaleString()}`} mono />
        <Stat label="Web sources" value={String(sources)} mono />
      </dl>

      {/* The publish-ready deliverable, rendered in-app. */}
      <DeliverablePreview run={run} />

      {run.geoScore && (
        <section
          className="rounded-[10px] border p-4"
          style={{ borderColor: "var(--color-line)", background: "var(--color-surface)" }}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold">AI Citation Readiness (GEO / AEO)</h2>
              <p className="text-[11px]" style={{ color: "var(--color-t3)" }}>
                How quotable this blog is for Google AI Overviews, Perplexity and ChatGPT. Editorial
                readiness heuristic, not a citation guarantee.
              </p>
            </div>
            <div
              className="text-2xl font-bold"
              style={{
                color:
                  run.geoScore.overall >= 80
                    ? "var(--color-jade)"
                    : run.geoScore.overall >= 60
                      ? "var(--color-brass)"
                      : "var(--color-coral)",
              }}
            >
              {run.geoScore.overall}
              <span className="text-sm font-normal" style={{ color: "var(--color-t3)" }}>
                /100
              </span>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap gap-4 text-[11.5px]" style={{ color: "var(--color-t2)" }}>
            <span>AI Overview: <strong>{run.geoScore.engines.aiOverview}</strong></span>
            <span>Perplexity: <strong>{run.geoScore.engines.perplexity}</strong></span>
            <span>ChatGPT: <strong>{run.geoScore.engines.chatgpt}</strong></span>
          </div>

          <div
            className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 text-[11px] sm:grid-cols-3"
            style={{ color: "var(--color-t3)" }}
          >
            <span>Source links: {run.geoScore.signals.inlineCitations}</span>
            <span>Sourced stats: {run.geoScore.signals.sourcedStats}</span>
            <span>Unsourced stats: {run.geoScore.signals.unsourcedStats}</span>
            <span>FAQ: {run.geoScore.signals.hasFaq ? "yes" : "no"}</span>
            <span>Answer-first: {run.geoScore.signals.answerFirst ? "yes" : "no"}</span>
            <span>Tables + lists: {run.geoScore.signals.tables + run.geoScore.signals.listItems}</span>
          </div>

          {run.geoScore.recommendations.length > 0 && (
            <div className="mt-3">
              <p className="text-[11px] font-semibold" style={{ color: "var(--color-t2)" }}>
                Top improvements
              </p>
              <ul className="mt-1 list-disc pl-4 text-[11.5px]" style={{ color: "var(--color-t2)" }}>
                {run.geoScore.recommendations.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {run.brief.track === "seo" && run.status === "completed" && (
        usesHeadless ? (
          <HeadlessPush
            run={run}
            siteLabel={headlessSite?.label || headlessSite?.apiUrl || null}
          />
        ) : (
          <WordPressPush
            run={run}
            siteLabel={wpSite?.label || wpSite?.siteUrl || null}
          />
        )
      )}

      {run.brief.track === "autopilot" && (
        <ReviewControls
          runId={run.id}
          publishAfter={run.publishAfter}
          reviewStatus={run.reviewStatus}
        />
      )}

      {run.brief.track === "autopilot" && <AutopilotResult run={run} />}

      {/* ORIGIN */}
      <section className="glass edge-lit px-6 py-5">
        <div className="flex flex-wrap items-baseline gap-2.5">
          <span className="eyebrow">IN</span>
          <h2 className="text-[var(--color-t1)]">
            <Callsign meta={META_BY_ID.brief} />
          </h2>
          <span className="text-[12.5px] text-[var(--color-t2)]">
            {META_BY_ID.brief.name} — Initial Brief
          </span>
        </div>
        <dl className="mt-5 grid gap-x-8 gap-y-4 sm:grid-cols-2">
          {briefRows
            .filter(([, v]) => v?.trim())
            .map(([label, value]) => (
              <div key={label}>
                <dt className="eyebrow">{label}</dt>
                <dd className="mt-1 whitespace-pre-wrap text-[12.5px] text-[var(--color-t2)]">
                  {value}
                </dd>
              </div>
            ))}
        </dl>
      </section>

      {/* Agents */}
      {run.steps.map((step, index) => {
        const meta = META_BY_ID[step.agentId];
        return (
          <section
            key={step.agentId}
            className="glass edge-lit"
          >
            <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-[var(--color-line)] px-6 py-4">
              <div>
                <div className="flex flex-wrap items-baseline gap-2.5">
                  {/* Numbered by position — which agents run varies by format. */}
                  <span className="eyebrow">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  {meta && (
                    <h2 className="text-[var(--color-t1)]">
                      <Callsign meta={meta} />
                    </h2>
                  )}
                  <span className="text-[12.5px] text-[var(--color-t2)]">
                    {meta?.name}
                  </span>
                  <span
                    className="eyebrow"
                    style={{
                      color: STATUS_COLOR[step.status],
                      letterSpacing: "0.1em",
                    }}
                  >
                    {step.status}
                  </span>
                  {step.failedOver && (
                    <span
                      className="eyebrow"
                      style={{ color: "var(--color-brass)", letterSpacing: "0.08em" }}
                      title="The configured provider failed (auth/credit); an alternate provider was used."
                    >
                      · failover
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[11.5px] text-[var(--color-t3)]">
                  {meta?.outputLabel}
                </p>
              </div>
              <div className="flex items-center gap-6">
                {step.model && (
                  <MiniStat label="Model" value={step.model} />
                )}
                {step.usage && (
                  <MiniStat
                    label="Tokens"
                    value={`${step.usage.inputTokens.toLocaleString()} / ${step.usage.outputTokens.toLocaleString()}`}
                    mono
                  />
                )}
              </div>
            </header>

            <div className="px-6 py-5">
              {step.error && (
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
              {step.output ? (
                <Markdown text={step.output} />
              ) : (
                <p className="text-[12.5px] text-[var(--color-t3)]">No output.</p>
              )}

              {!!step.citations?.length && (
                <div className="mt-8 border-t border-[var(--color-line)] pt-5">
                  <p className="eyebrow">Sources · {step.citations.length}</p>
                  <ol className="mt-3 flex flex-col gap-1.5">
                    {step.citations.map((c, i) => (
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
              )}

              {run.brief.track === "autopilot" && (
                <StepActions
                  runId={run.id}
                  agentId={step.agentId}
                  initialFeedback={step.feedback}
                />
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function AutopilotResult({ run }: { run: Awaited<ReturnType<typeof getRun>> }) {
  if (!run) return null;
  const published = run.published;
  const images = run.generatedImages ?? [];
  const reverse = run.reverseLinks ?? [];
  const log = run.autopilotLog ?? [];
  const imgOk = images.filter((i) => i.wpMediaId).length;
  const revOk = reverse.filter((r) => r.applied).length;

  return (
    <section className="glass edge-lit px-6 py-5">
      <div className="flex flex-wrap items-baseline gap-2.5">
        <span className="eyebrow">AUTOPILOT</span>
        <h2 className="text-[var(--color-t1)]">Automated publish result</h2>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        {published ? (
          <>
            <a
              href={published.link}
              target="_blank"
              rel="noreferrer"
              className="btn-brass rounded-[8px] px-4 py-2 text-[12.5px] font-semibold"
            >
              View live post ↗
            </a>
            <a
              href={published.editUrl}
              target="_blank"
              rel="noreferrer"
              className="btn-ghost rounded-[8px] px-4 py-2 text-[12.5px]"
            >
              Edit in WordPress
            </a>
            <span
              className="eyebrow"
              style={{ color: "var(--color-jade)", letterSpacing: "0.1em" }}
            >
              {published.status} · {published.siteLabel}
            </span>
          </>
        ) : (
          <span className="text-[12.5px]" style={{ color: "var(--color-coral)" }}>
            Not published yet — see the log below.
          </span>
        )}
      </div>

      <div className="mt-4 flex flex-wrap gap-6 text-[12px] text-[var(--color-t2)]">
        <span>
          Images: <strong>{imgOk}</strong>/{images.length} uploaded
        </span>
        <span>
          Reverse links: <strong>{revOk}</strong>/{reverse.length} added
        </span>
        {published && (
          <span>
            Rank Math meta: {published.rankMathApplied ? "applied ✓" : "not applied"}
          </span>
        )}
        {published && (
          <span>
            Featured image: {published.featuredImageSet ? "set ✓" : "none"}
          </span>
        )}
      </div>

      {run.monitoring && (
        <div className="mt-4">
          <p className="eyebrow">Performance monitoring</p>
          {run.monitoring.nextCheckAt && !run.monitoring.done && (
            <p className="mt-1 text-[11.5px] text-[var(--color-t3)]">
              Next check: {new Date(run.monitoring.nextCheckAt).toLocaleString()}
            </p>
          )}
          {run.monitoring.checks.length === 0 && (
            <p className="mt-1 text-[11.5px] text-[var(--color-t3)]">
              Not checked yet — first check runs {run.monitoring.checkpointsDays[0]} days
              after publish.
            </p>
          )}
          <ul className="mt-2 flex flex-col gap-2">
            {run.monitoring.checks.map((c, i) => {
              const vColor =
                c.verdict === "good"
                  ? "var(--color-jade)"
                  : c.verdict === "poor"
                    ? "var(--color-coral)"
                    : "var(--color-brass)";
              return (
                <li key={i} className="glass-flat px-3 py-2.5 text-[12px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="eyebrow">Day +{c.dayOffset}</span>
                    {c.verdict && (
                      <span className="eyebrow" style={{ color: vColor, letterSpacing: "0.08em" }}>
                        {c.verdict}
                      </span>
                    )}
                  </div>
                  {c.gsc && (
                    <p className="mt-1 text-[11.5px] text-[var(--color-t2)]">
                      Search: {c.gsc.clicks} clicks · {c.gsc.impressions} impr · pos{" "}
                      {c.gsc.position.toFixed(1)} · CTR {(c.gsc.ctr * 100).toFixed(2)}%
                    </p>
                  )}
                  {c.ga4 && (
                    <p className="text-[11.5px] text-[var(--color-t2)]">
                      GA4: {c.ga4.sessions} sessions · engagement{" "}
                      {(c.ga4.engagementRate * 100).toFixed(0)}% · {c.ga4.conversions} conv
                    </p>
                  )}
                  {c.analysis && (
                    <p className="mt-1 text-[11.5px] text-[var(--color-t2)]">{c.analysis}</p>
                  )}
                  {c.errors?.length ? (
                    <p className="mt-1 text-[11px]" style={{ color: "var(--color-t3)" }}>
                      {c.errors.join("; ")}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {reverse.length > 0 && (
        <div className="mt-4">
          <p className="eyebrow">Reverse internal links</p>
          <ul className="mt-2 flex flex-col gap-1 text-[12px] text-[var(--color-t2)]">
            {reverse.map((r) => (
              <li key={r.sourceId}>
                {r.applied ? "✓" : "✗"}{" "}
                <a
                  href={r.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="underline underline-offset-2"
                >
                  {r.sourceTitle || r.sourceUrl}
                </a>
                {r.applied ? (
                  <> — anchor “{r.anchor}”</>
                ) : (
                  <span style={{ color: "var(--color-t3)" }}> — {r.error}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {log.length > 0 && (
        <details className="mt-4">
          <summary className="eyebrow cursor-pointer">Run log ({log.length})</summary>
          <ul className="mt-2 flex flex-col gap-1 text-[11.5px]">
            {log.map((l, i) => (
              <li
                key={i}
                style={{
                  color:
                    l.status === "error"
                      ? "var(--color-coral)"
                      : l.status === "warn"
                        ? "var(--color-brass)"
                        : "var(--color-t2)",
                }}
              >
                <span className="tnum text-[var(--color-t3)]">
                  {new Date(l.at).toLocaleTimeString()}
                </span>{" "}
                [{l.step}] {l.message}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function Stat({
  label,
  value,
  color,
  mono,
}: {
  label: string;
  value: string;
  color?: string;
  mono?: boolean;
}) {
  return (
    <div className="border-r border-[var(--color-line)] px-5 py-4 last:border-r-0">
      <dt className="eyebrow">{label}</dt>
      <dd
        className={`mt-1 text-[13px] ${mono ? "tnum font-[family-name:var(--font-mono)]" : ""}`}
        style={{ color: color ?? "var(--color-t1)" }}
      >
        {value}
      </dd>
    </div>
  );
}

function MiniStat({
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
