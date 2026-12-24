"use client";

import { useState } from "react";
import {
  approvalLine,
  deliverableForOutput,
  extractArticle,
  resolveDeliverable,
  type OutputDeliverable,
} from "@/lib/deliverable";
import type { Run } from "@/lib/types";
import { Markdown } from "./Markdown";

/**
 * The run's final, publish-ready deliverable(s) rendered in the dashboard — the
 * same content the .docx export produces, so the document no longer has to be
 * downloaded just to read the result. A unified (Studio) run can carry several
 * outputs, so each is shown as its own card.
 */
export function DeliverablePreview({ run }: { run: Run }) {
  const items = deliverablesFor(run);
  if (items.length === 0) return null;

  const verdict = approvalLine(run);

  return (
    <section className="glass edge-lit overflow-hidden">
      {/* Status banner */}
      <div
        className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-[var(--color-line)] px-6 py-4"
        style={{
          background: verdict.blocked
            ? "color-mix(in srgb, var(--color-coral) 7%, transparent)"
            : "color-mix(in srgb, var(--color-jade) 7%, transparent)",
        }}
      >
        <div className="min-w-0">
          <span
            className="eyebrow"
            style={{
              color: verdict.blocked
                ? "var(--color-coral)"
                : "var(--color-jade)",
              letterSpacing: "0.1em",
            }}
          >
            {verdict.blocked ? "⚠ Not ready to publish" : "✓ Ready to publish"}
          </span>
          <p className="mt-1 text-[12.5px] text-[var(--color-t2)]">
            {verdict.text}
          </p>
        </div>
        <a
          href={`/api/runs/${run.id}/export`}
          className="btn-ghost shrink-0 rounded-[8px] px-3.5 py-1.5 text-[11.5px]"
        >
          Export .docx
        </a>
      </div>

      {items.map((item, i) => (
        <DeliverableCard key={i} item={item} divided={i > 0} />
      ))}
    </section>
  );
}

/** One deliverable body with its own meta and copy control. */
function DeliverableCard({
  item,
  divided,
}: {
  item: OutputDeliverable;
  divided: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const metas = (item.meta ?? []).filter(([, v]) => v && v.trim());

  const copy = async () => {
    await navigator.clipboard.writeText(item.body);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  return (
    <div className={divided ? "border-t border-[var(--color-line)]" : ""}>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-6 pt-4">
        <div className="min-w-0">
          <p className="eyebrow">{item.source}</p>
          <h3 className="mt-0.5 truncate text-[15px] text-[var(--color-t1)]">
            {item.title}
          </h3>
        </div>
        <button
          onClick={copy}
          className="shrink-0 rounded-[4px] border border-[var(--color-line)] px-2.5 py-1.5 text-[11.5px] text-[var(--color-t2)] transition-colors hover:border-[var(--color-line2)] hover:text-[var(--color-t1)]"
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>

      {metas.length > 0 && (
        <dl className="mt-3 grid gap-x-8 gap-y-3 px-6 sm:grid-cols-2">
          {metas.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="eyebrow">{label}</dt>
              <dd className="mt-0.5 truncate text-[12.5px] text-[var(--color-t2)]">
                {value}
              </dd>
            </div>
          ))}
        </dl>
      )}

      <div className="scroll-thin max-h-[70vh] overflow-y-auto px-6 py-5">
        <Markdown text={item.body} />
      </div>
    </div>
  );
}

/**
 * Build the preview items. A unified run renders one card per selected output;
 * the fixed tracks render the single resolved deliverable (with SEO meta when
 * it is an article).
 */
function deliverablesFor(run: Run): OutputDeliverable[] {
  const outputs = run.brief.outputs ?? [];
  if (outputs.length > 0) {
    return outputs
      .map((id) => deliverableForOutput(run, id))
      .filter((d): d is OutputDeliverable => d !== null);
  }

  const d = resolveDeliverable(run);
  if (d.source === "none") return [];
  const isSeo = run.brief.track === "seo";
  const article = isSeo ? extractArticle(run) : null;
  return [
    {
      title: article?.title || run.brief.title || "Deliverable",
      body: d.body,
      source: d.source.replace(/\.$/, ""),
      meta: article
        ? [
            ["Slug", article.slug],
            ["Meta title", article.metaTitle],
            ["Meta description", article.metaDescription],
            ["Focus keyword", article.focusKeyword],
          ]
        : undefined,
    },
  ];
}
