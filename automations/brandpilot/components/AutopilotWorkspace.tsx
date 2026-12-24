"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { MODEL_OPTIONS } from "@/lib/agent-meta";
import { ContentPlanPanel } from "./ContentPlanPanel";
import type {
  AutopilotAgentId,
  AutopilotSettings,
  ContentLanguage,
  KnowledgeProductStat,
  Provider,
  Schedule,
  ScheduleFrequency,
} from "@/lib/types";

type Picker = { id: string; name?: string; label?: string };
type ProviderAvail = { anthropic: boolean; openai: boolean; deepseek: boolean };
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const LANGS: ContentLanguage[] = ["English", "Bangla", "Banglish"];

const browserTz = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Dhaka";
  } catch {
    return "Asia/Dhaka";
  }
};

function blankForm(brandId: string, siteId: string): Partial<Schedule> {
  return {
    name: "",
    enabled: true,
    keywords: [],
    brandProfileId: brandId,
    wordpressSiteId: siteId,
    contentLanguage: "English",
    ahrefsCountry: "bd",
    generateImages: true,
    autoReverseLink: true,
    frequency: "daily",
    timeOfDay: "09:00",
    daysOfWeek: [1],
    intervalMinutes: 1440,
    timezone: browserTz(),
  };
}

export function AutopilotWorkspace({
  brandProfiles,
  wordpressSites,
  headlessSites = [],
  knowledgeProducts = [],
  knowledgeProductStats = [],
  hasOpenAiKey = false,
  autopilot,
  providers,
}: {
  brandProfiles: Picker[];
  wordpressSites: Picker[];
  headlessSites?: Picker[];
  knowledgeProducts?: string[];
  knowledgeProductStats?: KnowledgeProductStat[];
  hasOpenAiKey?: boolean;
  autopilot: AutopilotSettings;
  providers: ProviderAvail;
}) {
  const brand0 = brandProfiles[0]?.id ?? "";
  // Only pre-select a site when there is exactly one. With several sites, force
  // the operator to pick the right one per schedule instead of silently
  // defaulting to the first site (which published blogs to the wrong site).
  const site0 = wordpressSites.length === 1 ? (wordpressSites[0]?.id ?? "") : "";

  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<null | "new" | string>(null);
  const [form, setForm] = useState<Partial<Schedule>>(blankForm(brand0, site0));
  const [kwText, setKwText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/schedules");
      if (res.ok) setSchedules(await res.json());
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load();
  }, []);

  const patch = (p: Partial<Schedule>) => setForm((f) => ({ ...f, ...p }));

  const startNew = () => {
    setForm(blankForm(brand0, site0));
    setKwText("");
    setEditing("new");
    setErr(null);
  };
  const startEdit = (s: Schedule) => {
    setForm(s);
    setKwText(s.keywords.join("\n"));
    setEditing(s.id);
    setErr(null);
  };
  const cancel = () => {
    setEditing(null);
    setErr(null);
  };

  const saveForm = async () => {
    setErr(null);
    const keywords = kwText
      .split("\n")
      .map((k) => k.trim())
      .filter(Boolean);
    const payload = { ...form, keywords };
    setBusy("save");
    try {
      const isNew = editing === "new";
      const res = await fetch(isNew ? "/api/schedules" : `/api/schedules/${editing}`, {
        method: isNew ? "POST" : "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save");
      setEditing(null);
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(null);
    }
  };

  const remove = async (id: string) => {
    if (!confirm("Delete this schedule?")) return;
    setBusy(id);
    try {
      await fetch(`/api/schedules/${id}`, { method: "DELETE" });
      await load();
    } finally {
      setBusy(null);
    }
  };

  const toggle = async (s: Schedule) => {
    setBusy(s.id);
    try {
      await fetch(`/api/schedules/${s.id}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...s, enabled: !s.enabled }),
      });
      await load();
    } finally {
      setBusy(null);
    }
  };

  const runNow = async (scheduleId: string) => {
    setBusy(scheduleId);
    setMsg(null);
    try {
      const res = await fetch("/api/autopilot/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scheduleId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not start");
      setMsg("Run started — it publishes on the server; watch it under Recent runs / History.");
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Run failed");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <AdhocRun
        brandProfiles={brandProfiles}
        wordpressSites={wordpressSites}
        headlessSites={headlessSites}
        knowledgeProducts={knowledgeProducts}
        onStarted={(m) => setMsg(m)}
        onError={(e) => setErr(e)}
      />

      {(msg || err) && (
        <p
          className="rounded-[5px] border px-4 py-2.5 text-[12px]"
          style={{
            borderColor: err
              ? "color-mix(in srgb, var(--color-coral) 35%, transparent)"
              : "color-mix(in srgb, var(--color-jade) 35%, transparent)",
            color: err ? "var(--color-coral)" : "var(--color-jade)",
          }}
        >
          {err || msg}
        </p>
      )}

      <AutopilotSettingsCard
        autopilot={autopilot}
        providers={providers}
        onSaved={() => setMsg("Autopilot settings saved.")}
        onError={(e) => setErr(e)}
      />

      <ContentPlanPanel
        products={knowledgeProductStats}
        wordpressSites={wordpressSites.map((s) => ({ id: s.id, name: s.name || s.label || s.id }))}
        headlessSites={headlessSites.map((s) => ({ id: s.id, name: s.name || s.label || s.id }))}
        brandProfiles={brandProfiles.map((b) => ({ id: b.id, name: b.name || b.label || b.id }))}
        hasOpenAiKey={hasOpenAiKey}
      />

      <section className="flex flex-col gap-4 glass edge-lit px-6 py-5">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-[14px] font-medium text-[var(--color-t1)]">Schedules</h2>
            <p className="mt-1 text-[11.5px] text-[var(--color-t3)]">
              Each schedule publishes one keyword per fire, cycling through the list.
            </p>
          </div>
          {editing === null && (
            <button
              onClick={startNew}
              className="btn-brass rounded-[8px] px-4 py-2 text-[12.5px] font-semibold"
            >
              + New schedule
            </button>
          )}
        </div>

        {editing !== null && (
          <ScheduleForm
            form={form}
            kwText={kwText}
            setKwText={setKwText}
            patch={patch}
            brandProfiles={brandProfiles}
            wordpressSites={wordpressSites}
            headlessSites={headlessSites}
            knowledgeProducts={knowledgeProducts}
            onSave={saveForm}
            onCancel={cancel}
            saving={busy === "save"}
            error={err}
          />
        )}

        {loading ? (
          <p className="text-[12px] text-[var(--color-t3)]">Loading…</p>
        ) : schedules.length === 0 && editing === null ? (
          <p className="text-[12px] text-[var(--color-t3)]">
            No schedules yet. Create one to publish on a cadence.
          </p>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {schedules.map((s) => (
              <li key={s.id} className="glass-flat px-4 py-3.5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{
                          background: s.enabled
                            ? "var(--color-jade)"
                            : "var(--color-line2)",
                        }}
                      />
                      <p className="text-[13px] text-[var(--color-t1)]">
                        {s.name || "Untitled schedule"}
                      </p>
                    </div>
                    <p className="mt-1 text-[11.5px] text-[var(--color-t3)]">
                      {cadenceLabel(s)} · {s.keywords.length} keyword
                      {s.keywords.length === 1 ? "" : "s"} ·{" "}
                      {s.generateImages ? "images on" : "no images"} ·{" "}
                      {s.autoReverseLink ? "reverse-links on" : "no reverse-links"}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[var(--color-t3)]">
                      Next:{" "}
                      {s.enabled && s.nextRunAt
                        ? new Date(s.nextRunAt).toLocaleString()
                        : "paused"}
                      {s.lastRunAt && (
                        <>
                          {" "}
                          · Last: {new Date(s.lastRunAt).toLocaleString()}
                          {s.lastRunId && (
                            <>
                              {" "}
                              (
                              <Link
                                href={`/history/${s.lastRunId}`}
                                className="underline underline-offset-2"
                              >
                                view
                              </Link>
                              )
                            </>
                          )}
                        </>
                      )}
                    </p>
                    {s.lastError && (
                      <p className="mt-0.5 text-[11px]" style={{ color: "var(--color-coral)" }}>
                        Last error: {s.lastError}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      onClick={() => runNow(s.id)}
                      disabled={busy === s.id}
                      className="btn-ghost rounded-[5px] px-2.5 py-1 text-[11.5px] disabled:opacity-50"
                    >
                      {busy === s.id ? "…" : "Run now"}
                    </button>
                    <button
                      onClick={() => toggle(s)}
                      disabled={busy === s.id}
                      className="btn-ghost rounded-[5px] px-2.5 py-1 text-[11.5px] disabled:opacity-50"
                    >
                      {s.enabled ? "Pause" : "Enable"}
                    </button>
                    <button
                      onClick={() => startEdit(s)}
                      className="btn-ghost rounded-[5px] px-2.5 py-1 text-[11.5px]"
                    >
                      Edit
                    </button>
                    <button
                      onClick={() => remove(s.id)}
                      disabled={busy === s.id}
                      className="btn-ghost rounded-[5px] px-2.5 py-1 text-[11.5px] disabled:opacity-50"
                      style={{ color: "var(--color-coral)" }}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function cadenceLabel(s: Schedule): string {
  if (s.frequency === "interval")
    return `Every ${Math.round((s.intervalMinutes ?? 1440) / 60)}h`;
  if (s.frequency === "weekly")
    return `Weekly (${(s.daysOfWeek ?? []).map((d) => DAYS[d]).join(", ")}) at ${s.timeOfDay}`;
  return `Daily at ${s.timeOfDay} (${s.timezone})`;
}

function ScheduleForm({
  form,
  kwText,
  setKwText,
  patch,
  brandProfiles,
  wordpressSites,
  headlessSites,
  knowledgeProducts,
  onSave,
  onCancel,
  saving,
  error,
}: {
  form: Partial<Schedule>;
  kwText: string;
  setKwText: (v: string) => void;
  patch: (p: Partial<Schedule>) => void;
  brandProfiles: Picker[];
  wordpressSites: Picker[];
  headlessSites: Picker[];
  knowledgeProducts: string[];
  onSave: () => void;
  onCancel: () => void;
  saving: boolean;
  error: string | null;
}) {
  const freq = form.frequency ?? "daily";
  const [cats, setCats] = useState<{ id: number; name: string }[]>([]);
  useEffect(() => {
    if (!form.wordpressSiteId) {
      setCats([]);
      return;
    }
    let live = true;
    fetch(`/api/wordpress/taxonomies?siteId=${encodeURIComponent(form.wordpressSiteId)}`)
      .then((r) => r.json())
      .then((d) => {
        if (live) setCats(d.categories ?? []);
      })
      .catch(() => {
        if (live) setCats([]);
      });
    return () => {
      live = false;
    };
  }, [form.wordpressSiteId]);

  const catValue = form.categoryAuto
    ? "auto"
    : form.categoryId
      ? String(form.categoryId)
      : "";
  const setCategory = (v: string) => {
    if (v === "auto") patch({ categoryAuto: true, categoryId: undefined });
    else if (v === "") patch({ categoryAuto: false, categoryId: undefined });
    else patch({ categoryAuto: false, categoryId: Number(v) });
  };

  return (
    <div className="glass-flat flex flex-col gap-4 px-4 py-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Schedule name">
          <input
            className="field"
            value={form.name ?? ""}
            onChange={(e) => patch({ name: e.target.value })}
            placeholder="Daily blog — iBOS"
          />
        </Field>
        <Field label="Content language">
          <select
            className="field"
            value={form.contentLanguage ?? "English"}
            onChange={(e) => patch({ contentLanguage: e.target.value as ContentLanguage })}
          >
            {LANGS.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </Field>
      </div>

      <Field label="Keywords (one per line — each becomes its own post, cycled one per fire)">
        <textarea
          className="field h-[110px] resize-y"
          value={kwText}
          onChange={(e) => setKwText(e.target.value)}
          placeholder={"employee monitoring software\nremote team productivity\ntime tracking for agencies"}
        />
      </Field>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Brand profile">
          <select
            className="field"
            value={form.brandProfileId ?? ""}
            onChange={(e) => patch({ brandProfileId: e.target.value })}
          >
            {brandProfiles.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name || b.id}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Publish site">
          <select
            className="field"
            value={
              form.headlessSiteId
                ? `hl:${form.headlessSiteId}`
                : form.wordpressSiteId
                  ? `wp:${form.wordpressSiteId}`
                  : ""
            }
            onChange={(e) => {
              const v = e.target.value;
              if (v.startsWith("hl:")) patch({ headlessSiteId: v.slice(3), wordpressSiteId: "" });
              else patch({ wordpressSiteId: v.slice(3), headlessSiteId: undefined });
            }}
          >
            {wordpressSites.length === 0 && headlessSites.length === 0 && (
              <option value="">No site configured</option>
            )}
            {wordpressSites.length > 0 && (
              <optgroup label="WordPress">
                {wordpressSites.map((s) => (
                  <option key={s.id} value={`wp:${s.id}`}>
                    {s.label || s.id}
                  </option>
                ))}
              </optgroup>
            )}
            {headlessSites.length > 0 && (
              <optgroup label="Headless / Next.js">
                {headlessSites.map((s) => (
                  <option key={s.id} value={`hl:${s.id}`}>
                    {s.label || s.id}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </Field>
        {knowledgeProducts.length > 0 && (
          <Field label="Knowledge base (grounding)">
            <select
              className="field"
              value={form.knowledgeProduct ?? ""}
              onChange={(e) => patch({ knowledgeProduct: e.target.value || undefined })}
            >
              <option value="">None — write without the KB</option>
              {knowledgeProducts.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Category">
          <select className="field" value={catValue} onChange={(e) => setCategory(e.target.value)}>
            <option value="auto">Auto — AI picks the best existing category</option>
            <option value="">Site default (Uncategorized)</option>
            {cats.map((c) => (
              <option key={c.id} value={String(c.id)}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Country (2-letter, for keyword volumes)">
          <input
            className="field"
            value={form.ahrefsCountry ?? "bd"}
            onChange={(e) => patch({ ahrefsCountry: e.target.value })}
            placeholder="bd"
          />
        </Field>
        <Field label="Target market / geo (optional)">
          <input
            className="field"
            value={form.geoLocation ?? ""}
            onChange={(e) => patch({ geoLocation: e.target.value })}
            placeholder="Dhaka, Bangladesh"
          />
        </Field>
        <Field label="Target word count (optional)">
          <input
            className="field"
            type="number"
            value={form.wordCount ?? ""}
            onChange={(e) =>
              patch({ wordCount: e.target.value ? Number(e.target.value) : undefined })
            }
            placeholder="1500"
          />
        </Field>
      </div>

      <div className="flex flex-wrap gap-5">
        <label className="flex cursor-pointer items-center gap-2 text-[12px] text-[var(--color-t2)]">
          <input
            type="checkbox"
            checked={form.generateImages ?? true}
            onChange={(e) => patch({ generateImages: e.target.checked })}
            className="h-3.5 w-3.5 accent-[var(--color-brass)]"
          />
          Generate + upscale images (Magnific)
        </label>
        <label className="flex cursor-pointer items-center gap-2 text-[12px] text-[var(--color-t2)]">
          <input
            type="checkbox"
            checked={form.autoReverseLink ?? true}
            onChange={(e) => patch({ autoReverseLink: e.target.checked })}
            className="h-3.5 w-3.5 accent-[var(--color-brass)]"
          />
          Add reverse internal links to related posts
        </label>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Frequency">
          <select
            className="field"
            value={freq}
            onChange={(e) => patch({ frequency: e.target.value as ScheduleFrequency })}
          >
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
            <option value="interval">Every N hours</option>
          </select>
        </Field>
        {freq !== "interval" && (
          <Field label="Time of day">
            <input
              className="field"
              type="time"
              value={form.timeOfDay ?? "09:00"}
              onChange={(e) => patch({ timeOfDay: e.target.value })}
            />
          </Field>
        )}
        {freq === "interval" && (
          <Field label="Interval (hours)">
            <input
              className="field"
              type="number"
              min={1}
              value={Math.round((form.intervalMinutes ?? 1440) / 60)}
              onChange={(e) =>
                patch({ intervalMinutes: Math.max(1, Number(e.target.value)) * 60 })
              }
            />
          </Field>
        )}
        <Field label="Timezone">
          <input
            className="field"
            value={form.timezone ?? browserTz()}
            onChange={(e) => patch({ timezone: e.target.value })}
            placeholder="Asia/Dhaka"
          />
        </Field>
      </div>

      {freq === "weekly" && (
        <div>
          <span className="eyebrow mb-1.5 block">Days</span>
          <div className="flex flex-wrap gap-1.5">
            {DAYS.map((d, i) => {
              const on = (form.daysOfWeek ?? []).includes(i);
              return (
                <button
                  key={d}
                  onClick={() => {
                    const days = new Set(form.daysOfWeek ?? []);
                    if (on) days.delete(i);
                    else days.add(i);
                    patch({ daysOfWeek: [...days].sort() });
                  }}
                  className="rounded-[6px] px-3 py-1.5 text-[12px]"
                  style={
                    on
                      ? { background: "var(--color-brass)", color: "#fff" }
                      : {
                          background: "rgba(23,30,60,0.04)",
                          border: "1px solid rgba(23,30,60,0.1)",
                          color: "var(--color-t2)",
                        }
                  }
                >
                  {d}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <label className="flex cursor-pointer items-center gap-2 text-[12px] text-[var(--color-t2)]">
        <input
          type="checkbox"
          checked={form.enabled ?? true}
          onChange={(e) => patch({ enabled: e.target.checked })}
          className="h-3.5 w-3.5 accent-[var(--color-brass)]"
        />
        Enabled (start firing on the cadence)
      </label>

      {error && (
        <p className="text-[12px]" style={{ color: "var(--color-coral)" }}>
          {error}
        </p>
      )}

      <div className="flex items-center gap-2">
        <button
          onClick={onSave}
          disabled={saving}
          className="btn-brass rounded-[8px] px-4 py-2 text-[12.5px] font-semibold disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save schedule"}
        </button>
        <button
          onClick={onCancel}
          className="btn-ghost rounded-[8px] px-4 py-2 text-[12.5px]"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

function AdhocRun({
  brandProfiles,
  wordpressSites,
  headlessSites,
  knowledgeProducts,
  onStarted,
  onError,
}: {
  brandProfiles: Picker[];
  wordpressSites: Picker[];
  headlessSites: Picker[];
  knowledgeProducts: string[];
  onStarted: (m: string) => void;
  onError: (e: string) => void;
}) {
  const [keyword, setKeyword] = useState("");
  const [brandProfileId, setBrand] = useState(brandProfiles[0]?.id ?? "");
  // Site selection encodes the target type: "wp:<id>" or "hl:<id>".
  const [siteSel, setSite] = useState(
    wordpressSites[0] ? `wp:${wordpressSites[0].id}` : headlessSites[0] ? `hl:${headlessSites[0].id}` : "",
  );
  const [knowledgeProduct, setKnowledgeProduct] = useState("");
  const [wordCount, setWordCount] = useState("");
  const [busy, setBusy] = useState(false);

  const run = async () => {
    if (!keyword.trim()) {
      onError("Enter a keyword.");
      return;
    }
    setBusy(true);
    try {
      const isHeadless = siteSel.startsWith("hl:");
      const siteId = siteSel.slice(3);
      const res = await fetch("/api/autopilot/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          seedKeyword: keyword,
          brandProfileId,
          wordpressSiteId: isHeadless ? "" : siteId,
          headlessSiteId: isHeadless ? siteId : undefined,
          knowledgeProduct: knowledgeProduct || undefined,
          wordCount: wordCount ? Number(wordCount) : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not start");
      onStarted("Run started — it publishes on the server; watch it under Recent runs / History.");
      setKeyword("");
    } catch (e) {
      onError(e instanceof Error ? e.message : "Run failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="flex flex-col gap-3 glass edge-lit px-6 py-5">
      <div>
        <h2 className="text-[14px] font-medium text-[var(--color-t1)]">Run one now</h2>
        <p className="mt-1 text-[11.5px] text-[var(--color-t3)]">
          Publish a single keyword immediately — full research → write → images →
          publish. It runs on the server; you can close the tab.
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-[180px] flex-1 flex-col gap-1 text-[11px] text-[var(--color-t3)]">
          Keyword / topic to write about
          <input
            className="field"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="employee monitoring software"
            onKeyDown={(e) => {
              if (e.key === "Enter" && !busy) void run();
            }}
          />
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-[var(--color-t3)]">
          Brand (voice &amp; template)
          <select
            className="field"
            value={brandProfileId}
            onChange={(e) => setBrand(e.target.value)}
          >
            {brandProfiles.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name || b.id}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-[var(--color-t3)]">
          Publish to site
          <select
            className="field"
            value={siteSel}
            onChange={(e) => setSite(e.target.value)}
          >
            {wordpressSites.length === 0 && headlessSites.length === 0 && (
              <option value="">No site</option>
            )}
            {wordpressSites.length > 0 && (
              <optgroup label="WordPress">
                {wordpressSites.map((s) => (
                  <option key={s.id} value={`wp:${s.id}`}>
                    {s.label || s.id}
                  </option>
                ))}
              </optgroup>
            )}
            {headlessSites.length > 0 && (
              <optgroup label="Headless / Next.js">
                {headlessSites.map((s) => (
                  <option key={s.id} value={`hl:${s.id}`}>
                    {s.label || s.id}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        {knowledgeProducts.length > 0 && (
          <label className="flex flex-col gap-1 text-[11px] text-[var(--color-t3)]">
            Knowledge base grounding
            <select
              className="field"
              value={knowledgeProduct}
              onChange={(e) => setKnowledgeProduct(e.target.value)}
              title="Ground the article in this product's knowledge base"
            >
              <option value="">No KB grounding</option>
              {knowledgeProducts.map((p) => (
                <option key={p} value={p}>
                  KB: {p}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="flex flex-col gap-1 text-[11px] text-[var(--color-t3)]">
          Length (words)
          <input
            className="field w-[120px]"
            type="number"
            min={300}
            value={wordCount}
            onChange={(e) => setWordCount(e.target.value)}
            placeholder="default"
            title="Target word count (blank = Autopilot default)"
          />
        </label>
        <button
          onClick={run}
          disabled={busy}
          className="btn-brass rounded-[8px] px-4 py-2 text-[12.5px] font-semibold disabled:opacity-50"
        >
          {busy ? "Starting…" : "Publish now"}
        </button>
      </div>
    </section>
  );
}

const AUTOPILOT_STEPS: {
  id: AutopilotAgentId;
  label: string;
  needsSearch: boolean;
  kind: "search" | "write" | "analyze";
  note?: string;
}[] = [
  { id: "quarry", label: "QUARRY — Keyword research", needsSearch: true, kind: "search" },
  { id: "recon", label: "RECON — SERP analysis", needsSearch: true, kind: "search" },
  {
    id: "strategist",
    label: "STRATEGIST — Competitor strategy + learnings",
    needsSearch: true,
    kind: "search",
  },
  { id: "scribe", label: "SCRIBE — Article writing", needsSearch: false, kind: "write" },
  { id: "polish", label: "POLISH — On-page SEO", needsSearch: false, kind: "write" },
  {
    id: "analyst",
    label: "ANALYST — Performance review",
    needsSearch: false,
    kind: "analyze",
    note: "runs after publish (GA4 + Search Console)",
  },
];

/** What "Auto" resolves to for a step, given which provider keys exist. */
function autoTarget(step: "search" | "write" | "analyze", p: ProviderAvail): string {
  const label: Record<Provider, string> = {
    anthropic: "Claude",
    openai: "ChatGPT",
    deepseek: "DeepSeek",
  };
  const order: Provider[] =
    step === "write"
      ? ["deepseek", "openai", "anthropic"]
      : step === "analyze"
        ? ["openai", "anthropic", "deepseek"]
        : ["openai", "anthropic"]; // search — DeepSeek has no web search
  for (const pr of order) if (p[pr]) return label[pr];
  return step === "search" ? "(no search-capable key!)" : "(no key!)";
}

function AutopilotSettingsCard({
  autopilot,
  providers,
  onSaved,
  onError,
}: {
  autopilot: AutopilotSettings;
  providers: ProviderAvail;
  onSaved: () => void;
  onError: (e: string) => void;
}) {
  const [wordCount, setWordCount] = useState(
    autopilot.defaultWordCount ? String(autopilot.defaultWordCount) : "",
  );
  const [reviewWindow, setReviewWindow] = useState(
    autopilot.reviewWindowHours === undefined ? "5" : String(autopilot.reviewWindowHours),
  );
  const [checkpoints, setCheckpoints] = useState(
    (autopilot.monitorCheckpointsDays?.length ? autopilot.monitorCheckpointsDays : [10, 30, 60]).join(
      ", ",
    ),
  );
  const [agents, setAgents] = useState<
    Partial<Record<AutopilotAgentId, { provider: Provider; model: string }>>
  >(autopilot.agents ?? {});
  const [saving, setSaving] = useState(false);

  const setStep = (id: AutopilotAgentId, provider: "" | Provider) => {
    setAgents((a) => {
      const next = { ...a };
      if (!provider) delete next[id];
      else next[id] = { provider, model: MODEL_OPTIONS[provider][0].id };
      return next;
    });
  };
  const setStepModel = (id: AutopilotAgentId, model: string) =>
    setAgents((a) => (a[id] ? { ...a, [id]: { ...a[id]!, model } } : a));

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/config", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          autopilot: {
            defaultWordCount: wordCount ? Number(wordCount) : undefined,
            reviewWindowHours: reviewWindow === "" ? 5 : Number(reviewWindow),
            monitorCheckpointsDays: checkpoints
              .split(",")
              .map((s) => Number(s.trim()))
              .filter((n) => Number.isFinite(n) && n > 0),
            agents,
          },
        }),
      });
      if (!res.ok) throw new Error("Could not save");
      onSaved();
    } catch (e) {
      onError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const providerLabel: Record<Provider, string> = {
    anthropic: "Claude",
    openai: "ChatGPT",
    deepseek: "DeepSeek",
  };

  return (
    <section className="flex flex-col gap-4 glass edge-lit px-6 py-5">
      <div>
        <h2 className="text-[14px] font-medium text-[var(--color-t1)]">
          Autopilot settings
        </h2>
        <p className="mt-1 max-w-[80ch] text-[11.5px] leading-relaxed text-[var(--color-t3)]">
          The model each step uses, and the default article length. Every step
          that runs is listed below. Leave a step on <strong>Auto</strong> and
          Autopilot picks for you: DeepSeek for writing, ChatGPT/Claude for the
          research + strategy steps, a capable model for the ANALYST.{" "}
          <strong>QUARRY, RECON and STRATEGIST need live web search — DeepSeek can’t
          do that</strong>, so keep them on ChatGPT/Claude. ANALYST runs after
          publish (reads GA4 + Search Console).
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-[220px_140px_1fr]">
        {AUTOPILOT_STEPS.map((step) => {
          const sel = agents[step.id];
          return (
            <div key={step.id} className="contents">
              <div className="flex flex-col justify-center">
                <span className="text-[12.5px] text-[var(--color-t1)]">{step.label}</span>
                {step.needsSearch && (
                  <span className="text-[10.5px] text-[var(--color-brass)]">
                    needs web search
                  </span>
                )}
                {step.note && (
                  <span className="text-[10.5px] text-[var(--color-t3)]">{step.note}</span>
                )}
              </div>
              <select
                className="field"
                value={sel?.provider ?? ""}
                onChange={(e) => setStep(step.id, e.target.value as "" | Provider)}
              >
                <option value="">Auto</option>
                <option value="openai">
                  ChatGPT {providers.openai ? "" : "(no key)"}
                </option>
                <option value="anthropic">
                  Claude {providers.anthropic ? "" : "(no key)"}
                </option>
                <option value="deepseek">
                  DeepSeek {providers.deepseek ? "" : "(no key)"}
                </option>
              </select>
              {sel ? (
                <select
                  className="field"
                  value={sel.model}
                  onChange={(e) => setStepModel(step.id, e.target.value)}
                >
                  {MODEL_OPTIONS[sel.provider].map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="flex items-center text-[11.5px] text-[var(--color-t3)]">
                  Auto {`→ ${autoTarget(step.kind, providers)}`}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-end gap-4">
        <Field label="Default article length (words)">
          <input
            className="field w-[160px]"
            type="number"
            min={300}
            value={wordCount}
            onChange={(e) => setWordCount(e.target.value)}
            placeholder="1200"
          />
        </Field>
        <Field label="Review window (hours before auto-publish)">
          <input
            className="field w-[200px]"
            type="number"
            min={0}
            step={0.5}
            value={reviewWindow}
            onChange={(e) => setReviewWindow(e.target.value)}
            placeholder="5"
          />
        </Field>
        <Field label="Monitor checkpoints (days after publish)">
          <input
            className="field w-[200px]"
            value={checkpoints}
            onChange={(e) => setCheckpoints(e.target.value)}
            placeholder="10, 30, 60"
          />
        </Field>
        <button
          onClick={save}
          disabled={saving}
          className="btn-brass rounded-[8px] px-4 py-2 text-[12.5px] font-semibold disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save autopilot settings"}
        </button>
      </div>
      <p className="text-[11px] leading-relaxed text-[var(--color-t3)]">
        After a blog is written it waits this many hours in review; you can Publish
        now, Cancel, or give feedback (a feedback re-run publishes right away). Set
        0 to publish immediately with no review hold.
      </p>
    </section>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="eyebrow mb-1.5 block">{label}</span>
      {children}
    </label>
  );
}
