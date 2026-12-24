"use client";

import { useEffect, useState } from "react";
import type { ContentLanguage, PlanSchedule } from "@/lib/types";

type Picker = { id: string; name: string };
const LANGS: ContentLanguage[] = ["English", "Bangla", "Banglish"];
const CADENCE = [
  { v: 1, label: "1 / week" },
  { v: 2, label: "2 / week" },
  { v: 3, label: "3 / week" },
  { v: 5, label: "5 / week" },
  { v: 7, label: "Daily" },
];
const LENGTHS = [
  { label: "Auto", words: 0 },
  { label: "Short (~700)", words: 700 },
  { label: "Medium (~1200)", words: 1200 },
  { label: "Long (~2000)", words: 2000 },
];

/**
 * Per-product monthly automation: enable a recurring plan run on a day of the
 * month. The scheduler tick generates a fresh topic calendar; writing +
 * publishing stay per-item in the plan table.
 */
export function MonthlyPlanControls({
  product,
  wordpressSites,
  headlessSites = [],
  brandProfiles = [],
}: {
  product: string;
  wordpressSites: Picker[];
  headlessSites?: Picker[];
  brandProfiles?: Picker[];
}) {
  const [enabled, setEnabled] = useState(false);
  const [dayOfMonth, setDayOfMonth] = useState(1);
  const [timeOfDay, setTimeOfDay] = useState("09:00");
  const [countMode, setCountMode] = useState<"auto" | "manual">("auto");
  const [manualCount, setManualCount] = useState(8);
  const [cadence, setCadence] = useState(3);
  // Encodes the target type: "wp:<id>" or "hl:<id>".
  const [siteId, setSiteId] = useState(
    wordpressSites[0] ? `wp:${wordpressSites[0].id}` : headlessSites[0] ? `hl:${headlessSites[0].id}` : "",
  );
  const [publishTime, setPublishTime] = useState("09:00");
  const [language, setLanguage] = useState<ContentLanguage>("English");
  const [nextRunAt, setNextRunAt] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  // Daily publishing engine (one blog per day, topic approval + rolling batches).
  const [dailyEngine, setDailyEngine] = useState(false);
  const [approvalDeadlineDay, setApprovalDeadlineDay] = useState(3);
  const [bufferDays, setBufferDays] = useState(10);
  const [brandId, setBrandId] = useState(brandProfiles[0]?.id ?? "");
  const [wordCount, setWordCount] = useState(1200);

  const apply = (s: PlanSchedule | null) => {
    if (!s) {
      setEnabled(false);
      setNextRunAt(undefined);
      return;
    }
    setEnabled(s.enabled);
    setDayOfMonth(s.dayOfMonth ?? 1);
    setTimeOfDay(s.timeOfDay ?? "09:00");
    setCountMode(s.countMode ?? "auto");
    setManualCount(s.manualCount ?? 8);
    setCadence(s.cadencePerWeek ?? 3);
    if (s.headlessSiteId) setSiteId(`hl:${s.headlessSiteId}`);
    else if (s.wordpressSiteId) setSiteId(`wp:${s.wordpressSiteId}`);
    setPublishTime(s.publishTime ?? "09:00");
    if (s.contentLanguage) setLanguage(s.contentLanguage);
    setDailyEngine(s.dailyCadence === true);
    setApprovalDeadlineDay(s.approvalDeadlineDay ?? 3);
    setBufferDays(s.bufferDays ?? 10);
    if (s.brandProfileId) setBrandId(s.brandProfileId);
    if (s.wordCount != null) setWordCount(s.wordCount);
    setNextRunAt(s.nextRunAt);
  };

  useEffect(() => {
    if (!product) return;
    void (async () => {
      const res = await fetch(`/api/knowledge/plan/schedule?product=${encodeURIComponent(product)}`);
      if (res.ok) apply((await res.json()).schedule);
    })();
  }, [product]);

  const save = async (nextEnabled = enabled) => {
    if (!product) return;
    setSaving(true);
    setMsg(null);
    try {
      const res = await fetch("/api/knowledge/plan/schedule", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          product,
          enabled: nextEnabled,
          dayOfMonth,
          timeOfDay,
          countMode,
          manualCount,
          cadencePerWeek: cadence,
          wordpressSiteId: siteId.startsWith("hl:") ? "" : siteId.slice(3) || undefined,
          headlessSiteId: siteId.startsWith("hl:") ? siteId.slice(3) : undefined,
          publishTime,
          contentLanguage: language,
          dailyCadence: dailyEngine,
          planForNextMonth: dailyEngine,
          approvalDeadlineDay,
          bufferDays,
          brandProfileId: brandId || undefined,
          wordCount: wordCount || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save");
      apply(data.schedule);
      setMsg(
        data.schedule?.enabled && data.schedule?.nextRunAt
          ? `Next run: ${new Date(data.schedule.nextRunAt).toLocaleString()}`
          : "Monthly planning is off.",
      );
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Could not save");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-[8px] border border-[var(--color-line)] px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="eyebrow">Monthly automation — {product || "select a product"}</span>
        <label className="flex cursor-pointer items-center gap-2 text-[11.5px] text-[var(--color-t2)]">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => {
              setEnabled(e.target.checked);
              void save(e.target.checked);
            }}
            className="h-3.5 w-3.5 accent-[var(--color-brass)]"
          />
          Plan automatically each month
        </label>
      </div>

      <label className="mt-3 flex cursor-pointer items-center gap-2 text-[11.5px] text-[var(--color-t2)]">
        <input
          type="checkbox"
          checked={dailyEngine}
          onChange={(e) => setDailyEngine(e.target.checked)}
          className="h-3.5 w-3.5 accent-[var(--color-brass)]"
        />
        Daily publishing engine — one blog per day
      </label>
      {dailyEngine && (
        <p className="mt-1 max-w-[80ch] text-[11px] text-[var(--color-t3)]">
          Topics are planned a few days before the month starts (one per calendar day). Approve or
          reject each by day {approvalDeadlineDay}; anything untouched auto-approves. Blogs are
          written a rolling {bufferDays} days ahead and one publishes each day. Count &amp; cadence
          below are ignored while this is on.
        </p>
      )}

      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block">
          <span className="eyebrow mb-1 block">Day of month</span>
          <input
            type="number"
            min={1}
            max={28}
            className="field !py-1"
            value={dayOfMonth}
            onChange={(e) => setDayOfMonth(Math.max(1, Math.min(28, Number(e.target.value) || 1)))}
          />
        </label>
        <label className="block">
          <span className="eyebrow mb-1 block">Run at</span>
          <input
            type="time"
            className="field !py-1"
            value={timeOfDay}
            onChange={(e) => setTimeOfDay(e.target.value)}
          />
        </label>
        <label className="block">
          <span className="eyebrow mb-1 block">Count</span>
          <select
            className="field !py-1"
            value={countMode}
            onChange={(e) => setCountMode(e.target.value as "auto" | "manual")}
          >
            <option value="auto">Auto-suggest</option>
            <option value="manual">Manual</option>
          </select>
        </label>
        {countMode === "manual" && (
          <label className="block">
            <span className="eyebrow mb-1 block">How many</span>
            <input
              type="number"
              min={1}
              max={30}
              className="field !py-1"
              value={manualCount}
              onChange={(e) => setManualCount(Math.max(1, Math.min(30, Number(e.target.value) || 1)))}
            />
          </label>
        )}
        <label className="block">
          <span className="eyebrow mb-1 block">Cadence</span>
          <select
            className="field !py-1"
            value={cadence}
            onChange={(e) => setCadence(Number(e.target.value))}
          >
            {CADENCE.map((c) => (
              <option key={c.v} value={c.v}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="eyebrow mb-1 block">Language</span>
          <select
            className="field !py-1"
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
        {wordpressSites.length > 0 && (
          <label className="block">
            <span className="eyebrow mb-1 block">Publish site</span>
            <select
              className="field !py-1"
              value={siteId}
              onChange={(e) => setSiteId(e.target.value)}
            >
              <option value="">— none —</option>
              {wordpressSites.length > 0 && (
                <optgroup label="WordPress">
                  {wordpressSites.map((s) => (
                    <option key={s.id} value={`wp:${s.id}`}>
                      {s.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {headlessSites.length > 0 && (
                <optgroup label="Headless / Next.js">
                  {headlessSites.map((s) => (
                    <option key={s.id} value={`hl:${s.id}`}>
                      {s.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
        )}
      </div>

      {dailyEngine && (
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block">
            <span className="eyebrow mb-1 block">Approve by day</span>
            <input
              type="number"
              min={1}
              max={28}
              className="field !py-1"
              value={approvalDeadlineDay}
              onChange={(e) =>
                setApprovalDeadlineDay(Math.max(1, Math.min(28, Number(e.target.value) || 3)))
              }
            />
          </label>
          <label className="block">
            <span className="eyebrow mb-1 block">Write-ahead (days)</span>
            <input
              type="number"
              min={1}
              max={31}
              className="field !py-1"
              value={bufferDays}
              onChange={(e) => setBufferDays(Math.max(1, Math.min(31, Number(e.target.value) || 10)))}
            />
          </label>
          <label className="block">
            <span className="eyebrow mb-1 block">Blog length</span>
            <select
              className="field !py-1"
              value={wordCount}
              onChange={(e) => setWordCount(Number(e.target.value))}
            >
              {LENGTHS.map((l) => (
                <option key={l.words} value={l.words}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>
          {brandProfiles.length > 0 && (
            <label className="block">
              <span className="eyebrow mb-1 block">Brand (template)</span>
              <select
                className="field !py-1"
                value={brandId}
                onChange={(e) => setBrandId(e.target.value)}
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
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          onClick={() => save()}
          disabled={saving || !product}
          className="btn-ghost rounded-[6px] px-3 py-1.5 text-[11.5px] disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save schedule"}
        </button>
        {nextRunAt && enabled && (
          <span className="text-[11px] text-[var(--color-t3)]">
            Next run: {new Date(nextRunAt).toLocaleString()}
          </span>
        )}
        {msg && <span className="text-[11px] text-[var(--color-t3)]">{msg}</span>}
      </div>
    </div>
  );
}
