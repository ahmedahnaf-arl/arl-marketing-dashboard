"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { ContentLanguage, ContentPlan, KnowledgeProductStat } from "@/lib/types";
import { CompetitorEditor } from "./CompetitorEditor";
import { MonthlyPlanControls } from "./MonthlyPlanControls";

const CADENCE = [
  { v: 1, label: "1 / week" },
  { v: 2, label: "2 / week" },
  { v: 3, label: "3 / week" },
  { v: 5, label: "5 / week" },
  { v: 7, label: "Daily" },
];
const LANGS: ContentLanguage[] = ["English", "Bangla", "Banglish"];
const LENGTHS = [
  { label: "Auto", words: 0 },
  { label: "Short (~700)", words: 700 },
  { label: "Medium (~1200)", words: 1200 },
  { label: "Long (~2000)", words: 2000 },
];
type Picker = { id: string; name: string };
type ReplacementCandidate = {
  title: string;
  blogType: string;
  intent?: string;
  keyword?: string;
  angle?: string;
  rationale?: string;
};

const STATUS_COLOR: Record<string, string> = {
  planned: "var(--color-t3)",
  approved: "var(--color-brass)",
  written: "var(--color-jade)",
  denied: "var(--color-coral)",
};
const STATUS_LABEL: Record<string, string> = {
  planned: "Awaiting approval",
  approved: "Approved",
  written: "Written",
  denied: "Rejected",
};

const PUBLISH_LABEL: Record<string, string> = {
  scheduled: "Scheduled",
  published: "Published",
  failed: "Publish failed",
};

/**
 * The site OR brand profile that matches a product by name — so an "AeroApps"
 * plan uses the AeroApps site AND the AeroApps featured-image template, not
 * whatever is first in the list (which sent blogs to Travilo and stamped them
 * with the AKIJ iBOS template). Returns undefined when nothing clearly matches;
 * the caller then uses the explicitly chosen default.
 */
function pickerForProduct(product: string, items: Picker[]): string | undefined {
  const p = product.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!p) return undefined;
  const norm = (s: string) =>
    s.toLowerCase().replace(/\b(website|site|blog|the)\b/g, "").replace(/[^a-z0-9]/g, "");
  const found = items.find((s) => {
    const n = norm(s.name);
    if (!n) return false;
    return n === p || (n.length >= 4 && p.startsWith(n)) || (p.length >= 4 && n.startsWith(p));
  });
  return found?.id;
}

export function ContentPlanPanel({
  products,
  wordpressSites,
  headlessSites = [],
  brandProfiles = [],
  hasOpenAiKey,
}: {
  products: KnowledgeProductStat[];
  wordpressSites: Picker[];
  headlessSites?: Picker[];
  brandProfiles?: Picker[];
  hasOpenAiKey: boolean;
}) {
  const today = new Date().toISOString().slice(0, 10);
  const [product, setProduct] = useState(products[0]?.product ?? "");
  const [count, setCount] = useState(8);
  const [perWeek, setPerWeek] = useState(3);
  const [startDate, setStartDate] = useState(today);
  const [theme, setTheme] = useState("");
  const [language, setLanguage] = useState<ContentLanguage>("English");

  const [useResearch, setUseResearch] = useState(true);
  const [countAuto, setCountAuto] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestReason, setSuggestReason] = useState("");

  const [plans, setPlans] = useState<ContentPlan[]>([]);
  const [planning, setPlanning] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [writing, setWriting] = useState<Record<string, boolean>>({});

  // Options applied to each "Write".
  const [writeLength, setWriteLength] = useState(1200);
  const [writeWeb, setWriteWeb] = useState(false);
  // Default publish/links site — NOT the first site (that silently sent every
  // product to Travilo). Product-named sites auto-route per write; this is only
  // the fallback for products whose name doesn't match a site.
  const [writeSiteId, setWriteSiteId] = useState("");
  const [writeBrandId, setWriteBrandId] = useState(brandProfiles[0]?.id ?? "");
  const [autoPublish, setAutoPublish] = useState(false);
  const [publishTime, setPublishTime] = useState("09:00");

  // Per-item transient UI state.
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [feedbackOpen, setFeedbackOpen] = useState<Record<string, boolean>>({});
  const [feedbackText, setFeedbackText] = useState<Record<string, string>>({});
  const [replaceOpen, setReplaceOpen] = useState<Record<string, boolean>>({});
  const [replaceCands, setReplaceCands] = useState<Record<string, ReplacementCandidate[]>>({});
  const [view, setView] = useState<"table" | "board">("table");

  const load = async () => {
    const res = await fetch("/api/knowledge/plan");
    if (res.ok) setPlans((await res.json()).plans ?? []);
  };
  useEffect(() => {
    void load();
    // Restore the last-selected product so a reload keeps context (and shows the
    // right product's competitors).
    try {
      const saved = localStorage.getItem("bp_kb_product");
      if (saved && products.some((p) => p.product === saved)) setProduct(saved);
    } catch {
      /* ignore */
    }
  }, []);

  const pickProduct = (p: string) => {
    setProduct(p);
    try {
      localStorage.setItem("bp_kb_product", p);
    } catch {
      /* ignore */
    }
  };

  // Elapsed-time counter so a long research run visibly ticks.
  useEffect(() => {
    if (!planning) {
      setElapsed(0);
      return;
    }
    const t0 = Date.now();
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(id);
  }, [planning]);

  const applyPlan = (plan: ContentPlan, deduped?: number) => {
    setPlans((p) => (p.some((x) => x.id === plan.id) ? p : [plan, ...p]));
    if (plan.items.length === 0) {
      // Everything overlapped existing written/rejected topics — tell the user how
      // to get fresh ideas instead of a cryptic "0 unique blogs".
      setMsg({
        ok: false,
        text: "No new topics — every idea overlapped blogs you have already written or rejected for this product. Delete old plans you are not using, add a Theme/focus, or raise the count, then generate again.",
      });
      return;
    }
    setMsg({
      ok: true,
      text: `Done — planned ${plan.items.length} unique blogs${deduped ? `, ${deduped} duplicate idea(s) rejected` : ""}. See the plan below.`,
    });
  };

  // A long deep-research run can outlast the cluster proxy's request timeout, so
  // the POST response may never arrive even though the plan finishes and is saved.
  // Poll the plan list and pick up the newly-created plan without a reload.
  const pollForNewPlan = async (beforeIds: Set<string>, prod: string): Promise<ContentPlan | null> => {
    for (let i = 0; i < 75; i++) {
      await new Promise((r) => setTimeout(r, 4000));
      try {
        const res = await fetch(`/api/knowledge/plan?product=${encodeURIComponent(prod)}`);
        if (res.ok) {
          const list: ContentPlan[] = (await res.json()).plans ?? [];
          const fresh = list.find((p) => !beforeIds.has(p.id));
          if (fresh) return fresh;
        }
      } catch {
        /* keep polling */
      }
    }
    return null;
  };

  // Writing a blog can outlast the proxy timeout; the backend keeps going. Poll
  // the plan list until this item flips to 'written' (picking up its run id).
  const pollForWrittenItem = async (
    itemId: string,
    prod: string,
  ): Promise<ContentPlan["items"][number] | null> => {
    for (let i = 0; i < 90; i++) {
      await new Promise((r) => setTimeout(r, 4000));
      try {
        const res = await fetch(`/api/knowledge/plan?product=${encodeURIComponent(prod)}`);
        if (res.ok) {
          const list: ContentPlan[] = (await res.json()).plans ?? [];
          for (const p of list) {
            const it = p.items.find((x) => x.id === itemId);
            if (it && it.status === "written" && it.runId) return it;
          }
        }
      } catch {
        /* keep polling */
      }
    }
    return null;
  };

  const generate = async () => {
    setPlanning(true);
    setMsg(null);
    const beforeIds = new Set(plans.map((p) => p.id));
    try {
      const res = await fetch("/api/knowledge/plan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          product,
          count,
          cadencePerWeek: perWeek,
          startDate,
          theme: theme.trim() || undefined,
          contentLanguage: language,
          countMode: countAuto ? "auto" : "manual",
          useResearch,
          webResearch: useResearch,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "Planning failed");
      applyPlan(data.plan, data.deduped);
    } catch (e) {
      // Fast path failed (often the proxy cut a long request) — poll for the plan.
      const fresh = await pollForNewPlan(beforeIds, product);
      if (fresh) applyPlan(fresh);
      else
        setMsg({
          ok: false,
          text: e instanceof Error ? e.message : "Planning failed. Check Logs, or reload.",
        });
    } finally {
      setPlanning(false);
    }
  };

  const suggestCount = async () => {
    if (!product) return;
    setSuggesting(true);
    setSuggestReason("");
    try {
      const res = await fetch("/api/knowledge/plan/count-suggest", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ product }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not suggest");
      setCount(Math.max(1, Math.min(30, Number(data.suggested) || 8)));
      setSuggestReason(data.reasoning || "");
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not suggest" });
    } finally {
      setSuggesting(false);
    }
  };

  const writeItem = async (planId: string, itemId: string) => {
    const plan = plans.find((p) => p.id === planId);
    // Route to the site that matches THIS plan's product (AeroApps → AeroApps,
    // Travilo → Travilo, …); only fall back to the chosen default for products
    // whose name doesn't match a site. No silent first-site default any more.
    // Match the product to a WordPress site first, then a headless site; only
    // fall back to the chosen default (which encodes its type as wp:/hl:) for
    // products whose name doesn't match a site. No silent first-site default.
    const wpMatch = plan ? pickerForProduct(plan.product, wordpressSites) : undefined;
    const hlMatch = plan ? pickerForProduct(plan.product, headlessSites) : undefined;
    let siteId = "";
    let isHeadless = false;
    if (wpMatch) siteId = wpMatch;
    else if (hlMatch) {
      siteId = hlMatch;
      isHeadless = true;
    } else if (writeSiteId) {
      isHeadless = writeSiteId.startsWith("hl:");
      siteId = writeSiteId.slice(3);
    }
    // Same for the brand/featured-image template: an AeroApps blog must use the
    // AeroApps template, not the first brand (AKIJ iBOS). Products with no
    // matching brand fall back to the chosen default (correct for iBOS products,
    // whose default brand IS AKIJ iBOS).
    const brandId =
      (plan && pickerForProduct(plan.product, brandProfiles)) || writeBrandId || undefined;
    if (!siteId) {
      setMsg({
        ok: false,
        text: `No site matches "${plan?.product ?? "this product"}". Pick a Default publish site below (or set one in this product's schedule) before writing.`,
      });
      return;
    }
    setWriting((w) => ({ ...w, [itemId]: true }));
    const willPublish = autoPublish && !!siteId;
    const markWritten = (runId?: string, publishStatus?: ContentPlan["items"][number]["publishStatus"]) =>
      patchItem(planId, itemId, {
        status: "written",
        runId,
        publishStatus: publishStatus ?? (willPublish ? "scheduled" : undefined),
      });
    try {
      const res = await fetch(`/api/knowledge/plan/item/${itemId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          contentLanguage: language,
          wordCount: writeLength || undefined,
          webResearch: writeWeb,
          wordpressSiteId: isHeadless ? "" : siteId,
          headlessSiteId: isHeadless ? siteId : undefined,
          brandProfileId: brandId,
          autoPublish: autoPublish && !!siteId,
          publishTime,
        }),
      });
      // Writing a blog is slow and can outlast the proxy's request timeout, which
      // returns an HTML error page (not JSON). Parse defensively: a real JSON
      // error is shown as-is; a non-JSON timeout means the backend is still
      // writing, so poll for the item to finish instead of crashing.
      const text = await res.text();
      let data: { runId?: string; error?: string } | null = null;
      try {
        data = JSON.parse(text);
      } catch {
        /* not JSON — proxy timeout page */
      }
      if (res.ok && data?.runId) {
        markWritten(data.runId);
      } else if (!res.ok && data?.error) {
        throw new Error(data.error);
      } else {
        setMsg({ ok: true, text: "Writing the blog… this can take a minute or two." });
        const w = await pollForWrittenItem(itemId, plan?.product ?? "");
        if (w?.runId) {
          markWritten(w.runId, w.publishStatus);
          setMsg({ ok: true, text: "Blog written." });
        } else {
          throw new Error("Writing is taking longer than usual. Reload in a minute to check if it finished.");
        }
      }
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Write failed" });
    } finally {
      setWriting((w) => ({ ...w, [itemId]: false }));
    }
  };

  const patchItem = (
    planId: string,
    itemId: string,
    patch: Partial<ContentPlan["items"][number]>,
  ) =>
    setPlans((ps) =>
      ps.map((p) =>
        p.id !== planId
          ? p
          : { ...p, items: p.items.map((it) => (it.id === itemId ? { ...it, ...patch } : it)) },
      ),
    );

  const approveItem = async (planId: string, itemId: string) => {
    patchItem(planId, itemId, { status: "approved" });
    await fetch(`/api/knowledge/plan/item/${itemId}/approve`, { method: "POST" });
  };

  // Auto-suggest replacement topics for a rejected item (team then confirms one).
  const suggestReplace = async (itemId: string) => {
    setBusy((b) => ({ ...b, [itemId]: true }));
    try {
      const res = await fetch(`/api/knowledge/plan/item/${itemId}/replace`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not suggest a replacement");
      setReplaceCands((c) => ({ ...c, [itemId]: data.candidates ?? [] }));
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not suggest a replacement" });
    } finally {
      setBusy((b) => ({ ...b, [itemId]: false }));
    }
  };

  // Reject a future item at any stage; then offer a replacement for the freed slot.
  const rejectItem = async (planId: string, itemId: string) => {
    patchItem(planId, itemId, { status: "denied" });
    try {
      const res = await fetch(`/api/knowledge/plan/item/${itemId}/reject`, { method: "POST" });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || "Could not reject this item");
      }
      setReplaceOpen((r) => ({ ...r, [itemId]: true }));
      void suggestReplace(itemId);
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not reject this item" });
    }
  };

  const confirmReplace = async (planId: string, itemId: string, candidate: ReplacementCandidate) => {
    setBusy((b) => ({ ...b, [itemId]: true }));
    try {
      const res = await fetch(`/api/knowledge/plan/item/${itemId}/replace`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ candidate }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not add the replacement");
      // Insert the new (approved) item into the plan, keeping date/position order.
      setPlans((ps) =>
        ps.map((p) =>
          p.id !== planId
            ? p
            : {
                ...p,
                items: [...p.items, data.item].sort(
                  (a, b) => a.position - b.position || a.scheduledDate.localeCompare(b.scheduledDate),
                ),
              },
        ),
      );
      setReplaceOpen((r) => ({ ...r, [itemId]: false }));
      setReplaceCands((c) => ({ ...c, [itemId]: [] }));
      setMsg({ ok: true, text: "Replacement added and approved." });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not add the replacement" });
    } finally {
      setBusy((b) => ({ ...b, [itemId]: false }));
    }
  };

  const scheduleItem = async (planId: string, itemId: string) => {
    setBusy((b) => ({ ...b, [itemId]: true }));
    try {
      const res = await fetch(`/api/knowledge/plan/item/${itemId}/schedule`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ publishTime }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not schedule");
      patchItem(planId, itemId, { publishStatus: "scheduled" });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not schedule" });
    } finally {
      setBusy((b) => ({ ...b, [itemId]: false }));
    }
  };

  const publishNowItem = async (planId: string, itemId: string) => {
    setBusy((b) => ({ ...b, [itemId]: true }));
    try {
      const res = await fetch(`/api/knowledge/plan/item/${itemId}/publish-now`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not publish");
      if (data.status === "published") {
        patchItem(planId, itemId, {
          publishStatus: "published",
          publishedLink: data.link || undefined,
        });
        setMsg({ ok: true, text: "Published live now. It won't publish again on its scheduled date." });
      } else {
        patchItem(planId, itemId, { publishStatus: "failed" });
        setMsg({
          ok: false,
          text: data.error
            ? `Could not publish: ${data.error}`
            : "Could not publish now — check that publishing isn't paused and the site is connected.",
        });
      }
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not publish" });
    } finally {
      setBusy((b) => ({ ...b, [itemId]: false }));
    }
  };

  const refineItem = async (planId: string, itemId: string) => {
    const feedback = (feedbackText[itemId] ?? "").trim();
    if (!feedback) return;
    setBusy((b) => ({ ...b, [itemId]: true }));
    try {
      const res = await fetch(`/api/knowledge/plan/item/${itemId}/refine`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ feedback }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Refine failed");
      patchItem(planId, itemId, data.item);
      setFeedbackOpen((f) => ({ ...f, [itemId]: false }));
      setFeedbackText((f) => ({ ...f, [itemId]: "" }));
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Refine failed" });
    } finally {
      setBusy((b) => ({ ...b, [itemId]: false }));
    }
  };

  const rewriteItem = async (planId: string, itemId: string) => {
    const feedback = (feedbackText[itemId] ?? "").trim();
    if (!feedback) return;
    setBusy((b) => ({ ...b, [itemId]: true }));
    try {
      const res = await fetch(`/api/knowledge/plan/item/${itemId}/feedback`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ feedback }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Rewrite failed");
      setFeedbackOpen((f) => ({ ...f, [itemId]: false }));
      setFeedbackText((f) => ({ ...f, [itemId]: "" }));
      setMsg({ ok: true, text: "Blog rewritten with your feedback." });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Rewrite failed" });
    } finally {
      setBusy((b) => ({ ...b, [itemId]: false }));
    }
  };

  const deletePlan = async (planId: string) => {
    if (!confirm("Delete this plan? (Written blogs stay in History.)")) return;
    await fetch(`/api/knowledge/plan/${planId}`, { method: "DELETE" });
    setPlans((ps) => ps.filter((p) => p.id !== planId));
  };

  const replacementPicker = (plan: ContentPlan, it: ContentPlan["items"][number]) => {
    if (!replaceOpen[it.id]) return null;
    const cands = replaceCands[it.id];
    return (
      <div className="mt-1 flex w-[260px] flex-col gap-1.5 rounded-[6px] border border-[var(--color-line)] p-2 text-left">
        <span className="eyebrow">Replacement topic</span>
        {busy[it.id] && !cands ? (
          <span className="text-[10.5px] text-[var(--color-t3)]">Suggesting…</span>
        ) : cands && cands.length ? (
          cands.map((c, i) => (
            <div
              key={i}
              className="flex items-start justify-between gap-2 border-b border-[var(--color-line)] pb-1.5 last:border-0"
            >
              <div>
                <div className="text-[11px] font-medium text-[var(--color-t1)]">{c.title}</div>
                {c.angle && <div className="text-[10px] text-[var(--color-t3)]">{c.angle}</div>}
              </div>
              <button
                onClick={() => confirmReplace(plan.id, it.id, c)}
                disabled={busy[it.id]}
                className="btn-brass shrink-0 rounded-[5px] px-2 py-1 text-[10px] disabled:opacity-50"
              >
                Use
              </button>
            </div>
          ))
        ) : (
          <button
            onClick={() => void suggestReplace(it.id)}
            disabled={busy[it.id]}
            className="btn-ghost rounded-[5px] px-2 py-1 text-[10.5px] disabled:opacity-50"
          >
            {busy[it.id] ? "…" : "Suggest replacement"}
          </button>
        )}
        <button
          onClick={() => setReplaceOpen((r) => ({ ...r, [it.id]: false }))}
          className="self-end text-[10px] text-[var(--color-t3)] hover:text-[var(--color-t1)]"
        >
          Close
        </button>
      </div>
    );
  };

  const itemActions = (plan: ContentPlan, it: ContentPlan["items"][number]) => {
    if (it.status === "denied") {
      return (
        <div className="flex flex-col items-end gap-1.5">
          <span className="text-[11.5px]" style={{ color: STATUS_COLOR.denied }}>
            Rejected
          </span>
          {replacementPicker(plan, it)}
        </div>
      );
    }
    if (it.status === "written" && it.runId) {
      const published = it.publishStatus === "published";
      return (
        <div className="flex flex-col items-end gap-1.5">
          <div className="flex items-center gap-2">
            {typeof it.geoScore === "number" && (
              <span
                title="AI-citation readiness (GEO/AEO): how quotable this blog is for Google AI Overviews, Perplexity and ChatGPT. 0-100."
                className="rounded-[5px] px-1.5 py-0.5 text-[10px] font-semibold"
                style={{
                  color:
                    it.geoScore >= 80
                      ? "var(--color-jade)"
                      : it.geoScore >= 60
                        ? "var(--color-brass, var(--color-t2))"
                        : "var(--color-coral)",
                  background: "var(--color-surface-2, rgba(127,127,127,0.12))",
                }}
              >
                GEO {it.geoScore}
              </span>
            )}
            {it.publishStatus && (
              <span
                className="text-[10.5px]"
                style={{
                  color:
                    it.publishStatus === "failed"
                      ? "var(--color-coral)"
                      : it.publishStatus === "published"
                        ? "var(--color-jade)"
                        : "var(--color-t3)",
                }}
              >
                {PUBLISH_LABEL[it.publishStatus] ?? it.publishStatus}
                {it.publishStatus === "scheduled" ? ` → ${it.scheduledDate}` : ""}
                {it.publishStatus === "published" && it.publishedSite
                  ? ` · ${it.publishedSite}`
                  : ""}
              </span>
            )}
            {published && it.publishedLink && (
              <a
                href={it.publishedLink}
                target="_blank"
                rel="noopener noreferrer"
                title={it.publishedSite ? `Live on ${it.publishedSite}` : "Open the live post"}
                className="text-[11.5px]"
                style={{ color: "var(--color-jade)" }}
              >
                View live →
              </a>
            )}
            <Link
              href={`/history/${it.runId}`}
              className="text-[11.5px]"
              style={{ color: STATUS_COLOR.written }}
            >
              ✓ Written →
            </Link>
          </div>
          <div className="flex items-center gap-2">
            {!published && wordpressSites.length > 0 && (
              <button
                onClick={() => publishNowItem(plan.id, it.id)}
                disabled={busy[it.id]}
                title="Publish this blog to WordPress right now, instead of waiting for its scheduled date"
                className="btn-brass rounded-[6px] px-2.5 py-1 text-[10.5px] font-semibold disabled:opacity-50"
              >
                {busy[it.id] ? "Publishing…" : "Publish now"}
              </button>
            )}
            {!it.publishStatus && wordpressSites.length > 0 && (
              <button
                onClick={() => scheduleItem(plan.id, it.id)}
                disabled={busy[it.id]}
                className="btn-ghost rounded-[6px] px-2.5 py-1 text-[10.5px] disabled:opacity-50"
              >
                {busy[it.id] ? "…" : "Schedule publish"}
              </button>
            )}
            {!published && (
              <button
                onClick={() => rejectItem(plan.id, it.id)}
                className="text-[10.5px] text-[var(--color-t3)] hover:text-[var(--color-coral)]"
              >
                Reject
              </button>
            )}
            <button
              onClick={() => setFeedbackOpen((f) => ({ ...f, [it.id]: !f[it.id] }))}
              className="text-[10.5px] text-[var(--color-t3)] hover:text-[var(--color-t1)]"
            >
              {feedbackOpen[it.id] ? "Cancel" : "Feedback"}
            </button>
          </div>
          {feedbackOpen[it.id] && (
            <div className="flex flex-col items-end gap-1.5">
              <textarea
                className="field !py-1 w-[240px] text-left"
                rows={2}
                placeholder="What to change…"
                value={feedbackText[it.id] ?? ""}
                onChange={(e) => setFeedbackText((f) => ({ ...f, [it.id]: e.target.value }))}
              />
              <button
                onClick={() => rewriteItem(plan.id, it.id)}
                disabled={busy[it.id] || !(feedbackText[it.id] ?? "").trim()}
                className="btn-brass rounded-[6px] px-3 py-1.5 text-[11px] disabled:opacity-50"
              >
                {busy[it.id] ? "Rewriting…" : "↻ Rewrite"}
              </button>
            </div>
          )}
          {replacementPicker(plan, it)}
        </div>
      );
    }
    return (
      <div className="flex flex-col items-end gap-1.5">
        <div className="flex items-center justify-end gap-2">
          {it.status === "approved" ? (
            <span className="text-[10.5px]" style={{ color: STATUS_COLOR.approved }}>
              Approved ✓
            </span>
          ) : (
            <button
              onClick={() => approveItem(plan.id, it.id)}
              className="text-[11px] text-[var(--color-jade)] hover:underline"
            >
              Approve
            </button>
          )}
          <button
            onClick={() => rejectItem(plan.id, it.id)}
            className="text-[11px] text-[var(--color-t3)] hover:text-[var(--color-coral)]"
          >
            Reject
          </button>
          <button
            onClick={() => setFeedbackOpen((f) => ({ ...f, [it.id]: !f[it.id] }))}
            className="text-[11px] text-[var(--color-t3)] hover:text-[var(--color-t1)]"
          >
            {feedbackOpen[it.id] ? "Cancel" : "Feedback"}
          </button>
          <button
            onClick={() => writeItem(plan.id, it.id)}
            disabled={writing[it.id]}
            className="btn-ghost rounded-[6px] px-3 py-1.5 text-[11.5px] disabled:opacity-50"
          >
            {writing[it.id] ? "Writing…" : "Write"}
          </button>
        </div>
        {feedbackOpen[it.id] && (
          <div className="flex flex-col items-end gap-1.5">
            <textarea
              className="field !py-1 w-[240px] text-left"
              rows={2}
              placeholder="How should this topic change?"
              value={feedbackText[it.id] ?? ""}
              onChange={(e) => setFeedbackText((f) => ({ ...f, [it.id]: e.target.value }))}
            />
            <button
              onClick={() => refineItem(plan.id, it.id)}
              disabled={busy[it.id] || !(feedbackText[it.id] ?? "").trim()}
              className="btn-brass rounded-[6px] px-3 py-1.5 text-[11px] disabled:opacity-50"
            >
              {busy[it.id] ? "Refining…" : "↻ Refine topic"}
            </button>
          </div>
        )}
        {replacementPicker(plan, it)}
      </div>
    );
  };

  const BOARD_COLS: { key: string; label: string }[] = [
    { key: "planned", label: "Awaiting approval" },
    { key: "approved", label: "Approved" },
    { key: "written", label: "Written / scheduled" },
    { key: "denied", label: "Rejected" },
  ];
  const planBoard = (plan: ContentPlan) => (
    <div className="grid gap-3 p-3 md:grid-cols-2 xl:grid-cols-4">
      {BOARD_COLS.map((col) => {
        const items = plan.items.filter((it) => it.status === col.key);
        return (
          <div key={col.key} className="flex flex-col gap-2 rounded-[7px] border border-[var(--color-line)] p-2">
            <div className="flex items-center justify-between">
              <span className="eyebrow" style={{ color: STATUS_COLOR[col.key] }}>
                {col.label}
              </span>
              <span className="text-[10.5px] text-[var(--color-t3)]">{items.length}</span>
            </div>
            {items.map((it) => (
              <div
                key={it.id}
                className="rounded-[6px] border border-[var(--color-line)] p-2"
                style={{ background: "color-mix(in srgb, var(--color-line) 12%, transparent)" }}
              >
                <div className="tnum text-[10px] text-[var(--color-t3)]">{it.scheduledDate}</div>
                <div className="mt-0.5 text-[11.5px] font-medium text-[var(--color-t1)]">{it.title}</div>
                {it.angle && <div className="mt-0.5 text-[10px] text-[var(--color-t3)]">{it.angle}</div>}
                <div className="mt-1.5 flex justify-end">{itemActions(plan, it)}</div>
              </div>
            ))}
            {!items.length && <span className="text-[10.5px] text-[var(--color-t3)]">—</span>}
          </div>
        );
      })}
    </div>
  );

  return (
    <section className="flex flex-col gap-4 glass edge-lit px-6 py-5">
      <div>
        <h2 className="text-[14px] font-medium tracking-[-0.01em]">Content plan</h2>
        <p className="mt-1 max-w-[80ch] text-[11.5px] text-[var(--color-t3)]">
          A performance-marketer agent reads {product || "the product"}&apos;s knowledge and
          plans a calendar of <strong>unique</strong> blogs. Every idea is checked against
          your published posts, past runs and earlier plans — nothing repeats. Approve or
          reject each topic; with the daily publishing engine on (Monthly automation below),
          approved topics are written a few days ahead and one publishes automatically each day.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="block">
          <span className="eyebrow mb-1.5 block">Product</span>
          <select className="field" value={product} onChange={(e) => pickProduct(e.target.value)}>
            {products.map((p) => (
              <option key={p.product} value={p.product}>
                {p.product}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="eyebrow mb-1.5 flex items-center justify-between">
            How many blogs
            <button
              type="button"
              onClick={suggestCount}
              disabled={suggesting || !product}
              className="text-[10px] text-[var(--color-brass)] hover:underline disabled:opacity-50"
            >
              {suggesting ? "Suggesting…" : "Suggest"}
            </button>
          </span>
          <input
            type="number"
            min={1}
            max={30}
            className="field"
            value={count}
            onChange={(e) => setCount(Math.max(1, Math.min(30, Number(e.target.value) || 1)))}
          />
          {suggestReason && (
            <span className="mt-1 block text-[10.5px] text-[var(--color-t3)]">{suggestReason}</span>
          )}
        </label>
        <label className="block">
          <span className="eyebrow mb-1.5 block">Cadence</span>
          <select className="field" value={perWeek} onChange={(e) => setPerWeek(Number(e.target.value))}>
            {CADENCE.map((c) => (
              <option key={c.v} value={c.v}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="eyebrow mb-1.5 block">Start date</span>
          <input
            type="date"
            className="field"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
          />
        </label>
        <label className="block">
          <span className="eyebrow mb-1.5 block">Language</span>
          <select
            className="field"
            value={language}
            onChange={(e) => setLanguage(e.target.value as ContentLanguage)}
          >
            {LANGS.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="eyebrow mb-1.5 block">Theme / focus (optional)</span>
          <input
            className="field"
            value={theme}
            onChange={(e) => setTheme(e.target.value)}
            placeholder='e.g. "VAT compliance", "for RMG"'
          />
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          onClick={generate}
          disabled={planning || !product}
          className="btn-brass rounded-[7px] px-5 py-2.5 text-[12.5px] font-semibold disabled:opacity-50"
        >
          {planning
            ? useResearch
              ? "Researching… (competitors, gaps, angles)"
              : "Planning… (checking for repeats)"
            : "Generate plan"}
        </button>
        <label className="flex cursor-pointer items-center gap-2 text-[11.5px] text-[var(--color-t2)]">
          <input
            type="checkbox"
            checked={useResearch}
            onChange={(e) => setUseResearch(e.target.checked)}
            className="h-3.5 w-3.5 accent-[var(--color-brass)]"
          />
          Deep research (competitors · web · angles)
        </label>
        <label className="flex cursor-pointer items-center gap-2 text-[11.5px] text-[var(--color-t2)]">
          <input
            type="checkbox"
            checked={countAuto}
            onChange={(e) => setCountAuto(e.target.checked)}
            className="h-3.5 w-3.5 accent-[var(--color-brass)]"
          />
          Auto-pick count
        </label>
        {!hasOpenAiKey && (
          <span className="text-[11px] text-[var(--color-t3)]">
            No OpenAI key → repeat-check uses keyword matching instead of semantic.
          </span>
        )}
      </div>

      {planning && (
        <div
          className="flex items-center gap-3 rounded-[6px] border px-3.5 py-2.5 text-[11.5px]"
          style={{
            borderColor: "color-mix(in srgb, var(--color-brass) 30%, transparent)",
            background: "color-mix(in srgb, var(--color-brass) 6%, transparent)",
            color: "var(--color-t2)",
          }}
        >
          <span className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-[var(--color-line)] border-t-[var(--color-brass)]" />
          <span>
            {useResearch
              ? "Researching your KB + competitors → gaps → angles → topics…"
              : "Planning topics and checking for repeats…"}{" "}
            <b className="tnum">{elapsed}s</b> · usually 30–90s. Keep this tab open.
          </span>
        </div>
      )}

      {msg && (
        <p
          className="rounded-[5px] border px-3 py-2 text-[11.5px]"
          style={{
            borderColor: msg.ok
              ? "color-mix(in srgb, var(--color-jade) 35%, transparent)"
              : "color-mix(in srgb, var(--color-coral) 35%, transparent)",
            color: msg.ok ? "var(--color-jade)" : "var(--color-coral)",
          }}
        >
          {msg.text}
        </p>
      )}

      <CompetitorEditor product={product} />
      <MonthlyPlanControls
        product={product}
        wordpressSites={wordpressSites}
        headlessSites={headlessSites}
        brandProfiles={brandProfiles}
      />

      {plans.length > 0 && (
        <div className="flex flex-wrap items-center gap-4 rounded-[6px] border border-[var(--color-line)] px-4 py-2.5">
          <span className="eyebrow">Write options</span>
          <label className="flex items-center gap-2 text-[11.5px] text-[var(--color-t2)]">
            Length
            <select
              className="field !py-1"
              value={writeLength}
              onChange={(e) => setWriteLength(Number(e.target.value))}
            >
              {LENGTHS.map((l) => (
                <option key={l.words} value={l.words}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-[11.5px] text-[var(--color-t2)]">
            <input
              type="checkbox"
              checked={writeWeb}
              onChange={(e) => setWriteWeb(e.target.checked)}
              className="h-3.5 w-3.5 accent-[var(--color-brass)]"
            />
            Web research
          </label>
          {(wordpressSites.length > 0 || headlessSites.length > 0) && (
            <label
              className="flex items-center gap-2 text-[11.5px] text-[var(--color-t2)]"
              title="Used for products whose name doesn't match a site. Products named like a site (e.g. AeroApps, Travilo) auto-route to that site."
            >
              Default publish site
              <select
                className="field !py-1"
                value={writeSiteId}
                onChange={(e) => setWriteSiteId(e.target.value)}
              >
                <option value="">— pick —</option>
                {wordpressSites.length > 0 && (
                  <optgroup label="WordPress">
                    {wordpressSites.map((s) => (
                      <option key={s.id} value={`wp:${s.id}`}>
                        {s.name || s.id}
                      </option>
                    ))}
                  </optgroup>
                )}
                {headlessSites.length > 0 && (
                  <optgroup label="Headless / Next.js">
                    {headlessSites.map((s) => (
                      <option key={s.id} value={`hl:${s.id}`}>
                        {s.name || s.id}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>
          )}
          {brandProfiles.length > 0 && (
            <label className="flex items-center gap-2 text-[11.5px] text-[var(--color-t2)]">
              Brand (template)
              <select
                className="field !py-1"
                value={writeBrandId}
                onChange={(e) => setWriteBrandId(e.target.value)}
              >
                <option value="">— none —</option>
                {brandProfiles.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {writeSiteId && (
            <>
              <label className="flex cursor-pointer items-center gap-2 text-[11.5px] text-[var(--color-t2)]">
                <input
                  type="checkbox"
                  checked={autoPublish}
                  onChange={(e) => setAutoPublish(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[var(--color-brass)]"
                />
                Auto-publish on planned date
              </label>
              {autoPublish && (
                <label className="flex items-center gap-2 text-[11.5px] text-[var(--color-t2)]">
                  at
                  <input
                    type="time"
                    className="field !py-1"
                    value={publishTime}
                    onChange={(e) => setPublishTime(e.target.value)}
                  />
                </label>
              )}
            </>
          )}
        </div>
      )}

      {plans.length > 0 && (
        <div className="flex items-center gap-2">
          <span className="eyebrow">View</span>
          <div className="flex gap-1">
            {(["table", "board"] as const).map((v) => (
              <button
                key={v}
                onClick={() => setView(v)}
                className={`rounded-[6px] px-2.5 py-1 text-[11px] ${
                  view === v ? "btn-brass" : "btn-ghost"
                }`}
              >
                {v === "table" ? "Table" : "Board"}
              </button>
            ))}
          </div>
        </div>
      )}

      {plans.map((plan) => (
        <div key={plan.id} className="rounded-[8px] border border-[var(--color-line)]">
          <div className="flex items-center justify-between border-b border-[var(--color-line)] px-4 py-2.5">
            <div>
              <span className="text-[12.5px] font-medium text-[var(--color-t1)]">{plan.product}</span>
              <span className="ml-2 text-[11.5px] text-[var(--color-t3)]">
                {plan.items.length} blogs · from {plan.startDate} ·{" "}
                {plan.items.filter((i) => i.status === "planned").length} awaiting ·{" "}
                {plan.items.filter((i) => i.status === "approved").length} approved ·{" "}
                {plan.items.filter((i) => i.status === "written").length} written
              </span>
            </div>
            <button
              onClick={() => deletePlan(plan.id)}
              className="text-[11px] text-[var(--color-t3)] hover:text-[var(--color-coral)]"
            >
              Delete
            </button>
          </div>
          {view === "board" ? (
            planBoard(plan)
          ) : (
          <div className="scroll-thin overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-[12px]">
              <thead>
                <tr>
                  {["Date", "Type", "Intent", "Blog", "Keyword", ""].map((h) => (
                    <th
                      key={h}
                      className="eyebrow whitespace-nowrap border-b border-[var(--color-line)] px-4 py-2 text-left"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {plan.items.map((it) => (
                  <tr
                    key={it.id}
                    className={`border-b border-[var(--color-line)] last:border-0 align-top ${
                      it.status === "denied" ? "opacity-45" : ""
                    }`}
                  >
                    <td className="tnum whitespace-nowrap px-4 py-2.5 text-[var(--color-t3)]">
                      {it.scheduledDate}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-[var(--color-t3)]">{it.blogType}</td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-[var(--color-t3)]">
                      {it.intent ?? "—"}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="max-w-[420px] font-medium text-[var(--color-t1)]">{it.title}</div>
                      {it.angle && (
                        <div className="mt-0.5 max-w-[420px] text-[11px] text-[var(--color-t3)]">{it.angle}</div>
                      )}
                    </td>
                    <td className="max-w-[160px] truncate px-4 py-2.5 text-[var(--color-t2)]">
                      {it.keyword ?? "—"}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right align-top">
                      {itemActions(plan, it)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
        </div>
      ))}
    </section>
  );
}
