"use client";

import { useEffect, useState } from "react";
import {
  AGENT_META,
  AGENT_RECOMMENDATION,
  EFFORT_OPTIONS,
  MODEL_OPTIONS,
  PLANNER_ROLE_META,
  SEO_ROLE_META,
} from "@/lib/agent-meta";

type RosterMeta = {
  id: AgentId;
  order: number;
  codename: string;
  name: string;
  tagline: string;
};

const SEO_AGENT_META = SEO_ROLE_META.filter((r) => !r.human) as RosterMeta[];
const PLANNER_AGENT_META = PLANNER_ROLE_META.filter(
  (r) => !r.human,
) as RosterMeta[];
import type {
  AgentConfig,
  AgentId,
  AppConfig,
  BrandProfile,
  HeadlessSite,
  Provider,
  TemplateSettings,
  WordPressSite,
} from "@/lib/types";

const TEMPLATE_DEFAULTS: Omit<TemplateSettings, "imageDataUrl"> = {
  boxXPct: 8,
  boxYPct: 58,
  boxWidthPct: 62,
  fontSizePct: 8,
  color: "#ffffff",
  align: "center",
  fontWeight: "bold",
  uppercase: false,
};
import { Callsign } from "./Callsign";
import { ApiKeyManager } from "./ApiKeyManager";
import { UserManager } from "./UserManager";

export function SettingsForm({
  initial,
  currentUsername,
  isSuperAdmin = false,
}: {
  initial: AppConfig;
  currentUsername: string;
  isSuperAdmin?: boolean;
}) {
  const [config, setConfig] = useState<AppConfig>(initial);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Diagnostics for the credit-based / image APIs.
  const [apiTest, setApiTest] = useState<
    Record<
      string,
      | { ok: boolean; message: string; rawExcerpt?: string; keywordCount?: number }
      | "loading"
    >
  >({});
  const runApiTest = async (which: "openseo" | "magnific") => {
    setApiTest((r) => ({ ...r, [which]: "loading" }));
    try {
      await save(); // test uses stored keys, so persist the form first
      const res = await fetch(`/api/${which}/test`, { method: "POST" });
      const data = await res.json();
      setApiTest((r) => ({ ...r, [which]: data }));
    } catch (e) {
      setApiTest((r) => ({
        ...r,
        [which]: { ok: false, message: e instanceof Error ? e.message : "Test failed" },
      }));
    }
  };

  const setAgent = (id: AgentId, patch: Partial<AgentConfig>) =>
    setConfig((c) => ({
      ...c,
      agents: { ...c.agents, [id]: { ...c.agents[id], ...patch } },
    }));

  const [activeBrand, setActiveBrand] = useState(0);

  const setBrand = (patch: Partial<BrandProfile>) =>
    setConfig((c) => ({
      ...c,
      brandProfiles: c.brandProfiles.map((p, i) =>
        i === activeBrand ? { ...p, ...patch } : p,
      ),
    }));

  const addBrand = () => {
    setConfig((c) => ({
      ...c,
      brandProfiles: [
        ...c.brandProfiles,
        {
          ...c.brandProfiles[0],
          id: `brand_${Date.now().toString(36)}`,
          name: "New brand",
          brandName: "",
          websiteUrl: "",
          productInfo: "",
          audienceNotes: "",
        },
      ],
    }));
    setActiveBrand(config.brandProfiles.length);
  };

  const removeBrand = () => {
    if (config.brandProfiles.length <= 1) return;
    setConfig((c) => ({
      ...c,
      brandProfiles: c.brandProfiles.filter((_, i) => i !== activeBrand),
    }));
    setActiveBrand(0);
  };

  const brand = config.brandProfiles[activeBrand] ?? config.brandProfiles[0];

  const [docBusy, setDocBusy] = useState(false);
  const [docError, setDocError] = useState<string | null>(null);
  // Document metadata is loaded from the server (text lives in its own table,
  // not the config blob) so uploads persist immediately, independent of Save.
  const [docs, setDocs] = useState<{ id: string; name: string; kind: string; chars: number }[]>(
    [],
  );

  const loadDocs = async (brandId: string) => {
    try {
      const res = await fetch(`/api/brand-docs?brandProfileId=${encodeURIComponent(brandId)}`);
      const data = await res.json();
      setDocs(data.documents ?? []);
    } catch {
      setDocs([]);
    }
  };
  useEffect(() => {
    if (brand?.id) void loadDocs(brand.id);
    else setDocs([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [brand?.id]);

  /** Uploads a brand document (md/txt/pdf/docx); the server extracts + stores it. */
  const uploadBrandDoc = async (file: File) => {
    setDocBusy(true);
    setDocError(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("brandProfileId", brand.id);
      const res = await fetch("/api/brand-docs", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not read the file");
      if (data.websiteUrl && !brand.websiteUrl) setBrand({ websiteUrl: data.websiteUrl });
      await loadDocs(brand.id);
    } catch (e) {
      setDocError(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setDocBusy(false);
    }
  };

  const removeBrandDoc = async (id: string) => {
    await fetch(`/api/brand-docs/${id}`, { method: "DELETE" }).catch(() => {});
    await loadDocs(brand.id);
  };

  /** Reads a template image into a data URL for the brand's featured template. */
  const uploadTemplate = (file: File) => {
    const reader = new FileReader();
    reader.onload = () =>
      setBrand({
        template: {
          ...TEMPLATE_DEFAULTS,
          ...(brand.template ?? {}),
          imageDataUrl: String(reader.result),
        },
      });
    reader.readAsDataURL(file);
  };
  const setTemplateField = (patch: Partial<TemplateSettings>) =>
    brand.template &&
    setBrand({ template: { ...brand.template, ...patch } });

  const setSite = (index: number, patch: Partial<WordPressSite>) =>
    setConfig((c) => ({
      ...c,
      wordpressSites: c.wordpressSites.map((s, i) =>
        i === index ? { ...s, ...patch } : s,
      ),
    }));

  const addSite = () =>
    setConfig((c) => ({
      ...c,
      wordpressSites: [
        ...c.wordpressSites,
        {
          id: `site_${Date.now().toString(36)}`,
          label: "",
          siteUrl: "",
          username: "",
          applicationPassword: "",
        },
      ],
    }));

  const [testing, setTesting] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<
    Record<string, { ok: boolean; message: string; user?: string; roles?: string[]; rankMathReady?: boolean }>
  >({});

  /** Saves first — the server tests with stored credentials, not form state. */
  const testSite = async (siteId: string) => {
    setTesting(siteId);
    try {
      await save();
      const res = await fetch("/api/wordpress/test", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ siteId }),
      });
      const result = await res.json();
      setTestResult((r) => ({ ...r, [siteId]: result }));
    } catch (e) {
      setTestResult((r) => ({
        ...r,
        [siteId]: {
          ok: false,
          message: e instanceof Error ? e.message : "Test failed",
        },
      }));
    } finally {
      setTesting(null);
    }
  };

  const removeSite = (index: number) =>
    setConfig((c) => ({
      ...c,
      wordpressSites: c.wordpressSites.filter((_, i) => i !== index),
    }));

  // --- Headless / custom sites (Strapi, Sanity-style REST, custom endpoints) ---
  const setHeadless = (index: number, patch: Partial<HeadlessSite>) =>
    setConfig((c) => ({
      ...c,
      headlessSites: c.headlessSites.map((s, i) =>
        i === index ? { ...s, ...patch } : s,
      ),
    }));

  const setHeadlessField = (
    index: number,
    key: keyof HeadlessSite["fields"],
    value: string,
  ) =>
    setConfig((c) => ({
      ...c,
      headlessSites: c.headlessSites.map((s, i) =>
        i === index ? { ...s, fields: { ...s.fields, [key]: value } } : s,
      ),
    }));

  // Custom request headers (cookie auth, x-api-key, etc.) per headless site.
  const setHeadlessHeader = (
    index: number,
    hIndex: number,
    patch: Partial<{ key: string; value: string }>,
  ) =>
    setConfig((c) => ({
      ...c,
      headlessSites: c.headlessSites.map((s, i) =>
        i === index
          ? {
              ...s,
              headers: (s.headers ?? []).map((h, j) =>
                j === hIndex ? { ...h, ...patch } : h,
              ),
            }
          : s,
      ),
    }));

  const addHeadlessHeader = (index: number) =>
    setConfig((c) => ({
      ...c,
      headlessSites: c.headlessSites.map((s, i) =>
        i === index ? { ...s, headers: [...(s.headers ?? []), { key: "", value: "" }] } : s,
      ),
    }));

  const removeHeadlessHeader = (index: number, hIndex: number) =>
    setConfig((c) => ({
      ...c,
      headlessSites: c.headlessSites.map((s, i) =>
        i === index
          ? { ...s, headers: (s.headers ?? []).filter((_, j) => j !== hIndex) }
          : s,
      ),
    }));

  // Constant / extra body fields (robots, a fixed tag, etc.).
  const setHeadlessStatic = (
    index: number,
    fIndex: number,
    patch: Partial<{ key: string; value: string }>,
  ) =>
    setConfig((c) => ({
      ...c,
      headlessSites: c.headlessSites.map((s, i) =>
        i === index
          ? {
              ...s,
              staticFields: (s.staticFields ?? []).map((f, j) =>
                j === fIndex ? { ...f, ...patch } : f,
              ),
            }
          : s,
      ),
    }));

  const addHeadlessStatic = (index: number) =>
    setConfig((c) => ({
      ...c,
      headlessSites: c.headlessSites.map((s, i) =>
        i === index ? { ...s, staticFields: [...(s.staticFields ?? []), { key: "", value: "" }] } : s,
      ),
    }));

  const removeHeadlessStatic = (index: number, fIndex: number) =>
    setConfig((c) => ({
      ...c,
      headlessSites: c.headlessSites.map((s, i) =>
        i === index
          ? { ...s, staticFields: (s.staticFields ?? []).filter((_, j) => j !== fIndex) }
          : s,
      ),
    }));

  const addHeadless = () =>
    setConfig((c) => ({
      ...c,
      headlessSites: [
        ...c.headlessSites,
        {
          id: `hs_${Date.now().toString(36)}`,
          label: "",
          apiUrl: "",
          token: "",
          headers: [],
          wrapInData: true,
          draftStrategy: "publishedAtNull",
          fields: {
            title: "title",
            content: "content",
            slug: "slug",
            excerpt: "",
            metaTitle: "",
            metaDescription: "",
          },
        },
      ],
    }));

  const removeHeadless = (index: number) =>
    setConfig((c) => ({
      ...c,
      headlessSites: c.headlessSites.filter((_, i) => i !== index),
    }));

  const [testingHl, setTestingHl] = useState<string | null>(null);
  const [hlResult, setHlResult] = useState<
    Record<string, { ok: boolean; message: string }>
  >({});

  const testHeadless = async (siteId: string) => {
    setTestingHl(siteId);
    try {
      await save();
      const res = await fetch("/api/headless/test", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ siteId }),
      });
      const result = await res.json();
      setHlResult((r) => ({ ...r, [siteId]: result }));
    } catch (e) {
      setHlResult((r) => ({
        ...r,
        [siteId]: { ok: false, message: e instanceof Error ? e.message : "Test failed" },
      }));
    } finally {
      setTestingHl(null);
    }
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      // Brand template images are base64 data URLs; sending every brand's image
      // on each save blows past the server's request-size limit once a few brands
      // have templates (that is why adding a brand failed to save). Send a
      // "__SET__" placeholder for any template image that has not changed since it
      // was loaded — the server restores the stored image. Only a newly uploaded
      // template carries its full data.
      const initialImg = new Map(
        initial.brandProfiles.map((b) => [b.id, b.template?.imageDataUrl]),
      );
      const payload = {
        ...config,
        brandProfiles: config.brandProfiles.map((b) => {
          const img = b.template?.imageDataUrl;
          if (!img || !b.template) return b;
          const unchanged = img === "__SET__" || img === initialImg.get(b.id);
          return unchanged
            ? { ...b, template: { ...b.template, imageDataUrl: "__SET__" } }
            : b;
        }),
      };
      const res = await fetch("/api/config", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => null);
        throw new Error(d?.error || "Could not save settings");
      }
      setConfig(await res.json());
      setSaved(true);
      setTimeout(() => setSaved(false), 2200);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unknown error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-5 pb-24">
      <Card
        title="Credentials"
        note="Stored server-side (encrypted at rest) and never sent to the browser. A key on file shows its last 5 characters so you can tell which one is set."
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <KeyField
            label="Anthropic — Claude"
            value={config.anthropicApiKey}
            placeholder="sk-ant-…"
            wasSet={initial.anthropicApiKey === "__SET__"}
            hint={initial.secretHints?.anthropicApiKey}
            onChange={(v) => setConfig({ ...config, anthropicApiKey: v })}
          />
          <KeyField
            label="OpenAI — ChatGPT"
            value={config.openaiApiKey}
            placeholder="sk-…"
            wasSet={initial.openaiApiKey === "__SET__"}
            hint={initial.secretHints?.openaiApiKey}
            onChange={(v) => setConfig({ ...config, openaiApiKey: v })}
          />
          <KeyField
            label="DeepSeek"
            value={config.deepseekApiKey}
            placeholder="sk-…  — platform.deepseek.com"
            wasSet={initial.deepseekApiKey === "__SET__"}
            hint={initial.secretHints?.deepseekApiKey}
            onChange={(v) => setConfig({ ...config, deepseekApiKey: v })}
          />
          <KeyField
            label="Ahrefs API (optional)"
            value={config.ahrefsApiKey}
            placeholder="Enterprise plans only"
            wasSet={initial.ahrefsApiKey === "__SET__"}
            hint={initial.secretHints?.ahrefsApiKey}
            onChange={(v) => setConfig({ ...config, ahrefsApiKey: v })}
          />
          <KeyField
            label="OpenSEO API (optional)"
            value={config.openseoApiKey}
            placeholder="oseo_…  — app.openseo.so → Settings → API keys"
            wasSet={initial.openseoApiKey === "__SET__"}
            hint={initial.secretHints?.openseoApiKey}
            onChange={(v) => setConfig({ ...config, openseoApiKey: v })}
          />
          <KeyField
            label="Magnific (Freepik) API — image generation"
            value={config.magnificApiKey}
            placeholder="Autopilot image generation + upscaling"
            wasSet={initial.magnificApiKey === "__SET__"}
            hint={initial.secretHints?.magnificApiKey}
            onChange={(v) => setConfig({ ...config, magnificApiKey: v })}
          />
        </div>
        <p className="text-[11px] leading-relaxed text-[var(--color-t3)]">
          Autopilot uses Ahrefs and OpenSEO for keyword research (whichever has
          credit — Ahrefs first, then OpenSEO) and Magnific to generate + upscale
          blog images.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <ApiTestButton
            label="Test OpenSEO"
            state={apiTest.openseo}
            onClick={() => runApiTest("openseo")}
          />
          <ApiTestButton
            label="Test Magnific"
            state={apiTest.magnific}
            onClick={() => runApiTest("magnific")}
          />
        </div>
        {(["openseo", "magnific"] as const).map((k) =>
          apiTest[k] && apiTest[k] !== "loading" ? (
            <p
              key={k}
              className="rounded-[5px] border px-3 py-2 text-[11.5px] leading-relaxed"
              style={{
                borderColor: (apiTest[k] as { ok: boolean }).ok
                  ? "color-mix(in srgb, var(--color-jade) 35%, transparent)"
                  : "color-mix(in srgb, var(--color-coral) 35%, transparent)",
                color: (apiTest[k] as { ok: boolean }).ok
                  ? "var(--color-jade)"
                  : "var(--color-coral)",
              }}
            >
              <strong>{k === "openseo" ? "OpenSEO" : "Magnific"}:</strong>{" "}
              {(apiTest[k] as { message: string }).message}
              {k === "openseo" &&
                (apiTest[k] as { rawExcerpt?: string }).rawExcerpt && (
                  <>
                    <span className="mt-1.5 block text-[10.5px] text-[var(--color-t3)]">
                      Raw tool output (first 500 chars) — paste this if 0 rows:
                    </span>
                    <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded bg-black/[0.04] p-2 text-[10.5px] text-[var(--color-t2)]">
                      {(apiTest[k] as { rawExcerpt?: string }).rawExcerpt}
                    </pre>
                  </>
                )}
            </p>
          ) : null,
        )}
      </Card>

      <Card
        title="Google Analytics & Search Console"
        note="Connect Google to monitor how each published blog performs (GA4 engagement + Search Console rank/clicks) — the ANALYST uses this to learn and improve future posts. Create an OAuth client (Web) in Google Cloud, enable the Analytics Data API + Search Console API, and add this redirect URI:  {your-app-url}/api/integrations/google/callback"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Google OAuth Client ID">
            <input
              className="field"
              value={config.googleClientId ?? ""}
              onChange={(e) => setConfig({ ...config, googleClientId: e.target.value })}
              placeholder="…apps.googleusercontent.com"
            />
          </Field>
          <KeyField
            label="Google OAuth Client Secret"
            value={config.googleClientSecret ?? ""}
            placeholder="GOCSPX-…"
            wasSet={initial.googleClientSecret === "__SET__"}
            hint={initial.secretHints?.googleClientSecret}
            onChange={(v) => setConfig({ ...config, googleClientSecret: v })}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {initial.google?.refreshToken === "__SET__" ? (
            <span className="text-[12px]" style={{ color: "var(--color-jade)" }}>
              ✓ Connected{initial.google.email ? ` as ${initial.google.email}` : ""}.
            </span>
          ) : (
            <span className="text-[12px] text-[var(--color-t3)]">Not connected.</span>
          )}
          <a
            href="/api/integrations/google"
            className="btn-brass rounded-[7px] px-4 py-2 text-[12px] font-semibold"
          >
            {initial.google?.refreshToken === "__SET__" ? "Reconnect Google" : "Connect Google"}
          </a>
          <span className="text-[11px] text-[var(--color-t3)]">
            Save settings first (so the client id/secret are stored), then click Connect.
          </span>
        </div>
        <p className="text-[11px] leading-relaxed text-[var(--color-t3)]">
          Then set each WordPress site&apos;s GA4 property id and Search Console
          property above so the ANALYST can find that site&apos;s data.
        </p>
      </Card>

      <EmailReportCard
        config={config}
        initial={initial}
        setConfig={setConfig}
        save={save}
      />

      <Card
        title="API keys (MCP / programmatic access)"
        note="Generate a key to let the BrandPilot MCP server (or any client) act as you — same per-user config and private runs. Sent as an Authorization: Bearer header. Shown once; store it safely."
      >
        <ApiKeyManager />
      </Card>

      {isSuperAdmin && (
        <Card
          title="Users & approvals"
          note="Approve pending signups, manage roles, and create or remove accounts. Super-admin only. Passwords are hashed (scrypt) and stored server-side. You cannot block/remove yourself or the last super admin."
        >
          <UserManager currentUsername={currentUsername} />
        </Card>
      )}

      <Card
        title="WordPress sites"
        note="Add one entry per site you publish to; the SEO brief picks which one. Site URL is the public home URL (https://example.com) — not the /wp-admin URL. Use an Application Password for a dedicated Editor-role user, never an administrator and never your login password. Stored server-side, revocable from WordPress at any time. HERALD creates DRAFTS only."
      >
        <div className="flex flex-col gap-3">
          {config.wordpressSites.map((site, i) => (
            <div key={site.id} className="glass-flat px-4 py-4">
              <div className="flex items-center justify-between gap-3">
                <span className="eyebrow">Site {String(i + 1).padStart(2, "0")}</span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => testSite(site.id)}
                    disabled={testing === site.id}
                    className="btn-ghost rounded-[5px] px-2.5 py-1 text-[11.5px] disabled:opacity-50"
                  >
                    {testing === site.id ? "Testing…" : "Test connection"}
                  </button>
                  <button
                    onClick={() => removeSite(i)}
                    className="btn-ghost rounded-[5px] px-2.5 py-1 text-[11.5px]"
                    style={{ color: "var(--color-coral)" }}
                  >
                    Remove
                  </button>
                </div>
              </div>

              {testResult[site.id] && (
                <p
                  className="mt-3 rounded-[5px] border px-3 py-2 text-[11.5px] leading-relaxed"
                  style={{
                    borderColor: testResult[site.id].ok
                      ? "color-mix(in srgb, var(--color-jade) 35%, transparent)"
                      : "color-mix(in srgb, var(--color-coral) 35%, transparent)",
                    background: testResult[site.id].ok
                      ? "color-mix(in srgb, var(--color-jade) 8%, transparent)"
                      : "color-mix(in srgb, var(--color-coral) 8%, transparent)",
                    color: testResult[site.id].ok
                      ? "var(--color-jade)"
                      : "var(--color-coral)",
                  }}
                >
                  {testResult[site.id].ok ? (
                    <>
                      Connected as <strong>{testResult[site.id].user}</strong> (
                      {testResult[site.id].roles?.join(", ") || "no role"}).
                      {" "}
                      Rank Math REST fields:{" "}
                      {testResult[site.id].rankMathReady
                        ? "detected ✓"
                        : "NOT detected — the snippet is missing or inactive, so SEO meta will be silently dropped."}
                      {testResult[site.id].roles?.includes("administrator") && (
                        <> ⚠ This is an administrator account; an Editor-role user is safer.</>
                      )}
                    </>
                  ) : (
                    testResult[site.id].message
                  )}
                </p>
              )}
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <Field label="Label">
                  <input
                    className="field"
                    value={site.label}
                    onChange={(e) => setSite(i, { label: e.target.value })}
                    placeholder="iBOS main site"
                  />
                </Field>
                <Field label="Site URL (not /wp-admin)">
                  <input
                    className="field"
                    value={site.siteUrl}
                    onChange={(e) => setSite(i, { siteUrl: e.target.value })}
                    placeholder="https://ibos.io"
                  />
                </Field>
                <Field label="Username">
                  <input
                    className="field"
                    value={site.username}
                    onChange={(e) => setSite(i, { username: e.target.value })}
                    placeholder="content-bot"
                  />
                </Field>
                <KeyField
                  label="Application Password"
                  value={site.applicationPassword}
                  placeholder="xxxx xxxx xxxx xxxx"
                  wasSet={
                    initial.wordpressSites[i]?.applicationPassword === "__SET__"
                  }
                  onChange={(v) => setSite(i, { applicationPassword: v })}
                />
                <Field label="GA4 property id (for monitoring)">
                  <input
                    className="field"
                    value={site.ga4PropertyId ?? ""}
                    onChange={(e) => setSite(i, { ga4PropertyId: e.target.value })}
                    placeholder="properties/123456789  or  123456789"
                  />
                </Field>
                <Field label="Search Console property">
                  <input
                    className="field"
                    value={site.gscSiteUrl ?? ""}
                    onChange={(e) => setSite(i, { gscSiteUrl: e.target.value })}
                    placeholder="https://example.com/  or  sc-domain:example.com"
                  />
                </Field>
              </div>
            </div>
          ))}
          <button
            onClick={addSite}
            className="btn-ghost self-start rounded-[6px] px-3 py-1.5 text-[12px]"
          >
            + Add WordPress site
          </button>
        </div>
      </Card>

      <Card
        title="Headless / custom sites"
        note="For non-WordPress sites (Next.js, Laravel, PHP). Point it at your headless CMS collection endpoint (Strapi, Sanity-style REST) or a custom receiver endpoint, and map which JSON field holds each part of the article. Bearer token stored server-side. Posts are created unpublished; a human still presses publish. Images stay at their original URLs — they are not re-uploaded."
      >
        <div className="flex flex-col gap-3">
          {config.headlessSites.map((site, i) => (
            <div key={site.id} className="glass-flat px-4 py-4">
              <div className="flex items-center justify-between gap-3">
                <span className="eyebrow">
                  Target {String(i + 1).padStart(2, "0")}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => testHeadless(site.id)}
                    disabled={testingHl === site.id}
                    className="btn-ghost rounded-[5px] px-2.5 py-1 text-[11.5px] disabled:opacity-50"
                  >
                    {testingHl === site.id ? "Testing…" : "Test connection"}
                  </button>
                  <button
                    onClick={() => removeHeadless(i)}
                    className="btn-ghost rounded-[5px] px-2.5 py-1 text-[11.5px]"
                    style={{ color: "var(--color-coral)" }}
                  >
                    Remove
                  </button>
                </div>
              </div>

              {hlResult[site.id] && (
                <p
                  className="mt-3 rounded-[5px] border px-3 py-2 text-[11.5px] leading-relaxed"
                  style={{
                    borderColor: hlResult[site.id].ok
                      ? "color-mix(in srgb, var(--color-jade) 35%, transparent)"
                      : "color-mix(in srgb, var(--color-coral) 35%, transparent)",
                    background: hlResult[site.id].ok
                      ? "color-mix(in srgb, var(--color-jade) 8%, transparent)"
                      : "color-mix(in srgb, var(--color-coral) 8%, transparent)",
                    color: hlResult[site.id].ok
                      ? "var(--color-jade)"
                      : "var(--color-coral)",
                  }}
                >
                  {hlResult[site.id].message}
                </p>
              )}

              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <Field label="Label">
                  <input
                    className="field"
                    value={site.label}
                    onChange={(e) => setHeadless(i, { label: e.target.value })}
                    placeholder="Travilo blog (Strapi)"
                  />
                </Field>
                <Field label="API endpoint (collection URL)">
                  <input
                    className="field"
                    value={site.apiUrl}
                    onChange={(e) => setHeadless(i, { apiUrl: e.target.value })}
                    placeholder="https://cms.example.com/api/articles"
                  />
                </Field>
                <KeyField
                  label="API token (Bearer)"
                  value={site.token}
                  placeholder="paste token"
                  wasSet={initial.headlessSites?.[i]?.token === "__SET__"}
                  onChange={(v) => setHeadless(i, { token: v })}
                />
                <Field label="Draft strategy">
                  <select
                    className="field"
                    value={site.draftStrategy}
                    onChange={(e) =>
                      setHeadless(i, {
                        draftStrategy: e.target
                          .value as HeadlessSite["draftStrategy"],
                      })
                    }
                  >
                    <option value="publishedAtNull">
                      Strapi — leave publishedAt null
                    </option>
                    <option value="statusDraft">Set status = &quot;draft&quot;</option>
                    <option value="publishedBool">Set published = false (boolean)</option>
                    <option value="none">None (endpoint handles it)</option>
                  </select>
                </Field>
              </div>

              <label className="mt-3 flex cursor-pointer items-center gap-2 text-[11.5px] text-[var(--color-t2)]">
                <input
                  type="checkbox"
                  checked={site.wrapInData}
                  onChange={(e) => setHeadless(i, { wrapInData: e.target.checked })}
                />
                Wrap fields under a <code>data</code> object (Strapi needs this;
                custom endpoints usually do not)
              </label>

              <p className="eyebrow mt-4">Custom request headers</p>
              <p className="mb-2 text-[11px] text-[var(--color-t3)]">
                Sent on every request (test + publish). Use these when the API is
                not Bearer-authenticated: cookie auth (<code>Cookie</code> =
                <code> name=value</code>), an API key (<code>x-api-key</code>), or
                to override <code>Authorization</code>. A custom header wins over
                the Bearer token above. Values are stored securely and hidden
                after saving.
              </p>
              <div className="flex flex-col gap-2">
                {(site.headers ?? []).map((h, j) => (
                  <div key={j} className="flex items-center gap-2">
                    <input
                      className="field"
                      style={{ maxWidth: 190 }}
                      value={h.key}
                      onChange={(e) => setHeadlessHeader(i, j, { key: e.target.value })}
                      placeholder="Header name (e.g. Cookie)"
                    />
                    <input
                      className="field flex-1"
                      value={h.value === "__SET__" ? "" : h.value}
                      onChange={(e) => setHeadlessHeader(i, j, { value: e.target.value })}
                      placeholder={
                        h.value === "__SET__"
                          ? "saved (hidden) — type to replace"
                          : "Header value (e.g. admin_session=…)"
                      }
                    />
                    <button
                      type="button"
                      onClick={() => removeHeadlessHeader(i, j)}
                      className="text-[11px] text-[var(--color-t3)] hover:text-[var(--color-coral)]"
                    >
                      Remove
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => addHeadlessHeader(i)}
                  className="self-start text-[11.5px]"
                  style={{ color: "var(--color-brass)" }}
                >
                  + Add header
                </button>
              </div>

              <p className="eyebrow mt-4">Field mapping</p>
              <p className="mb-2 text-[11px] text-[var(--color-t3)]">
                For each part of the article, type the exact JSON field name your
                API expects (empty = do not send it). This is how one setup fits
                any schema — e.g. body as <code>content</code> for Trackforce or
                <code> body</code> for Travilo.
              </p>
              <div className="grid gap-3 sm:grid-cols-3">
                {(
                  [
                    ["title", "Title", "title"],
                    ["content", "Body (HTML)", "content / body"],
                    ["slug", "Slug", "slug"],
                    ["excerpt", "Excerpt", "excerpt"],
                    ["subtitle", "Subtitle (uses meta desc)", "subtitle"],
                    ["metaTitle", "SEO title", "seoTitle"],
                    ["metaDescription", "SEO description", "metaDesc"],
                    ["focusKeyword", "Focus keyword", "focusKeyword"],
                    ["category", "Category (from POLISH)", "category"],
                    ["tag", "Tag (from POLISH)", "tag"],
                    ["author", "Author (uses Author name)", "author"],
                    ["date", "Date (today)", "date"],
                    ["image", "Cover image (uses Default image)", "image / coverImage"],
                    ["ogImage", "OG image (uses Default image)", "ogImage"],
                    ["heroAlt", "Hero alt (uses title)", "heroAlt"],
                    ["ogTitle", "OG title (uses title)", "ogTitle"],
                    ["ogDescription", "OG description (uses meta desc)", "ogDescription"],
                    ["canonicalUrl", "Canonical URL (uses Canonical base)", "canonicalUrl"],
                  ] as [keyof HeadlessSite["fields"], string, string][]
                ).map(([key, label, ph]) => (
                  <Field key={key} label={label}>
                    <input
                      className="field text-[11.5px]"
                      value={site.fields[key] ?? ""}
                      onChange={(e) => setHeadlessField(i, key, e.target.value)}
                      placeholder={ph}
                    />
                  </Field>
                ))}
              </div>

              <p className="eyebrow mt-4">Values BrandPilot cannot produce</p>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Author name">
                  <input
                    className="field text-[11.5px]"
                    value={site.authorName ?? ""}
                    onChange={(e) => setHeadless(i, { authorName: e.target.value })}
                    placeholder="e.g. Ahadul Islam"
                  />
                </Field>
                <Field label="Default cover image URL">
                  <input
                    className="field text-[11.5px]"
                    value={site.defaultImageUrl ?? ""}
                    onChange={(e) => setHeadless(i, { defaultImageUrl: e.target.value })}
                    placeholder="https://cdn.example.com/hero.jpg"
                  />
                </Field>
                <Field label="Canonical base URL">
                  <input
                    className="field text-[11.5px]"
                    value={site.canonicalBase ?? ""}
                    onChange={(e) => setHeadless(i, { canonicalBase: e.target.value })}
                    placeholder="https://trackforce.io/blog"
                  />
                </Field>
              </div>

              <p className="eyebrow mt-4">Constant / extra fields</p>
              <p className="mb-2 text-[11px] text-[var(--color-t3)]">
                Sent on every post exactly as typed — for fixed values like
                <code> robots</code> = <code>index, follow</code> or a default tag.
              </p>
              <div className="flex flex-col gap-2">
                {(site.staticFields ?? []).map((f, j) => (
                  <div key={j} className="flex items-center gap-2">
                    <input
                      className="field"
                      style={{ maxWidth: 190 }}
                      value={f.key}
                      onChange={(e) => setHeadlessStatic(i, j, { key: e.target.value })}
                      placeholder="Field name (e.g. robots)"
                    />
                    <input
                      className="field flex-1"
                      value={f.value}
                      onChange={(e) => setHeadlessStatic(i, j, { value: e.target.value })}
                      placeholder="Value (e.g. index, follow)"
                    />
                    <button
                      type="button"
                      onClick={() => removeHeadlessStatic(i, j)}
                      className="text-[11px] text-[var(--color-t3)] hover:text-[var(--color-coral)]"
                    >
                      Remove
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => addHeadlessStatic(i)}
                  className="self-start text-[11.5px]"
                  style={{ color: "var(--color-brass)" }}
                >
                  + Add field
                </button>
              </div>
            </div>
          ))}
          <button
            onClick={addHeadless}
            className="btn-ghost self-start rounded-[6px] px-3 py-1.5 text-[12px]"
          >
            + Add headless / custom site
          </button>
        </div>
      </Card>

      <Card
        title="Brand profiles"
        note="Each run picks one profile, and that profile's guidelines outrank every agent's own stylistic instincts. Add one per brand you write for. Prefer files? Upload brand docs (Markdown, PDF, or Word) below — one per product if you like — and their text becomes the whole brand context, overriding the fields."
      >
        <div className="flex flex-wrap items-center gap-2">
          {config.brandProfiles.map((p, i) => (
            <button
              key={p.id}
              onClick={() => setActiveBrand(i)}
              className="rounded-[6px] px-3 py-1.5 text-[12px] transition-colors"
              style={
                i === activeBrand
                  ? { background: "var(--color-brass)", color: "#fff" }
                  : {
                      background: "rgba(23,30,60,0.04)",
                      border: "1px solid rgba(23,30,60,0.1)",
                      color: "var(--color-t2)",
                    }
              }
            >
              {p.name || "Untitled"}
            </button>
          ))}
          <button
            onClick={addBrand}
            className="btn-ghost rounded-[6px] px-3 py-1.5 text-[12px]"
          >
            + Add brand
          </button>
          {config.brandProfiles.length > 1 && (
            <button
              onClick={removeBrand}
              className="btn-ghost rounded-[6px] px-3 py-1.5 text-[12px]"
              style={{ color: "var(--color-coral)" }}
            >
              Delete
            </button>
          )}
        </div>

        <div className="glass-flat px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="max-w-[60ch]">
              <p className="eyebrow">Brand knowledge files</p>
              <p className="text-[11px] leading-relaxed text-[var(--color-t3)]">
                Upload one or more files describing the brand — <strong>Markdown,
                text, PDF, or Word (.docx)</strong>. Add a separate file per product
                (e.g. Managerium, PeopleDesk, PrimeVAT). Their text is extracted and
                injected as the brand context for every agent, overriding the fields
                below. The website URL is auto-detected.
              </p>
            </div>
            <label className="btn-ghost cursor-pointer rounded-[6px] px-3 py-1.5 text-[12px]">
              {docBusy ? "Reading…" : "+ Upload files"}
              <input
                type="file"
                multiple
                accept=".md,.markdown,.txt,.pdf,.docx,text/markdown,text/plain,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                className="hidden"
                disabled={docBusy}
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  void (async () => {
                    for (const f of files) await uploadBrandDoc(f);
                  })();
                  e.target.value = "";
                }}
              />
            </label>
          </div>

          {docError && (
            <p className="mt-2 text-[11.5px]" style={{ color: "var(--color-coral)" }}>
              {docError}
            </p>
          )}

          {docs.length > 0 ? (
            <ul className="mt-3 flex flex-col gap-1.5">
              {docs.map((d) => (
                <li
                  key={d.id}
                  className="flex items-center justify-between gap-3 rounded-[5px] px-3 py-2"
                  style={{ background: "rgba(23,30,60,0.04)" }}
                >
                  <span className="min-w-0 truncate text-[12px] text-[var(--color-t2)]">
                    📄 {d.name}{" "}
                    <span className="text-[10.5px] text-[var(--color-t3)]">
                      ({d.kind} · {d.chars.toLocaleString()} chars)
                    </span>
                  </span>
                  <button
                    onClick={() => void removeBrandDoc(d.id)}
                    className="btn-ghost shrink-0 rounded-[5px] px-2 py-1 text-[11px]"
                    style={{ color: "var(--color-coral)" }}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          ) : brand.rawMarkdown ? (
            <p className="mt-2 text-[11.5px]" style={{ color: "var(--color-jade)" }}>
              1 legacy Markdown brief on file ({brand.rawMarkdown.length.toLocaleString()}{" "}
              chars). Upload files above to replace it, or{" "}
              <button
                onClick={() => setBrand({ rawMarkdown: undefined })}
                className="underline underline-offset-2"
                style={{ color: "var(--color-coral)" }}
              >
                clear it
              </button>
              .
            </p>
          ) : (
            <p className="mt-2 text-[11px] text-[var(--color-t3)]">
              No files yet — the structured fields below will be used.
            </p>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Profile label">
            <input
              className="field"
              value={brand.name}
              onChange={(e) => setBrand({ name: e.target.value })}
              placeholder="iBOS"
            />
          </Field>
          <Field label="Brand name (as written in copy)">
            <input
              className="field"
              value={brand.brandName}
              onChange={(e) => setBrand({ brandName: e.target.value })}
            />
          </Field>
          <Field label="Website URL">
            <input
              className="field"
              value={brand.websiteUrl}
              onChange={(e) => setBrand({ websiteUrl: e.target.value })}
              placeholder="https://ibos.io"
            />
          </Field>
        </div>
        <Field label="Tone of voice">
          <input
            className="field"
            value={brand.toneOfVoice}
            onChange={(e) => setBrand({ toneOfVoice: e.target.value })}
          />
        </Field>
        <Field label="Product / service">
          <textarea
            className="field h-[92px] resize-y"
            value={brand.productInfo}
            onChange={(e) => setBrand({ productInfo: e.target.value })}
            placeholder="What you sell, key features, pricing, differentiators, proof points."
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Do's">
            <textarea
              className="field h-[112px] resize-y"
              value={brand.dos}
              onChange={(e) => setBrand({ dos: e.target.value })}
            />
          </Field>
          <Field label="Don'ts">
            <textarea
              className="field h-[112px] resize-y"
              value={brand.donts}
              onChange={(e) => setBrand({ donts: e.target.value })}
            />
          </Field>
        </div>
        <Field label="Audience notes">
          <textarea
            className="field h-[72px] resize-y"
            value={brand.audienceNotes}
            onChange={(e) => setBrand({ audienceNotes: e.target.value })}
            placeholder="Who you're always talking to, their language, what they already believe."
          />
        </Field>
        <Field label="Competitors (one URL per line)">
          <textarea
            className="field h-[88px] resize-y"
            value={brand.competitors ?? ""}
            onChange={(e) => setBrand({ competitors: e.target.value })}
            placeholder={"https://competitor-one.com\nhttps://competitor-two.com/pricing"}
          />
          <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--color-t3)]">
            Given these, the research agents analyze only these sites instead of
            searching the web to find competitors — more focused, and it spends
            fewer tokens. Leave blank to let the agents discover competitors themselves.
          </p>
        </Field>

        {/* Featured-image template */}
        <div className="glass-flat px-4 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="max-w-[60ch]">
              <p className="eyebrow">Featured-image template</p>
              <p className="text-[11px] leading-relaxed text-[var(--color-t3)]">
                Upload one template image for this brand. Autopilot renders each
                blog&apos;s title onto it as the single featured image (no AI
                image, no body images). Best at your final size, e.g. 1200×630.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <label className="btn-ghost cursor-pointer rounded-[6px] px-3 py-1.5 text-[12px]">
                {brand.template?.imageDataUrl ? "Replace template" : "Upload template"}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) uploadTemplate(f);
                    e.target.value = "";
                  }}
                />
              </label>
              {brand.template?.imageDataUrl && (
                <button
                  onClick={() => setBrand({ template: undefined })}
                  className="btn-ghost rounded-[6px] px-3 py-1.5 text-[12px]"
                  style={{ color: "var(--color-coral)" }}
                >
                  Remove
                </button>
              )}
            </div>
          </div>

          {brand.template?.imageDataUrl && (
            <div className="mt-4 grid gap-4 lg:grid-cols-2">
              {/* Live-ish preview (approximate; exact rendering happens server-side) */}
              <div>
                <span className="eyebrow mb-1.5 block">Preview (approximate)</span>
                <div
                  className="relative overflow-hidden rounded-[6px]"
                  style={{ border: "1px solid rgba(23,30,60,0.12)" }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={brand.template.imageDataUrl}
                    alt="template"
                    style={{ width: "100%", display: "block" }}
                  />
                  <div
                    style={{
                      position: "absolute",
                      top: `${brand.template.boxYPct ?? 58}%`,
                      width: `${brand.template.boxWidthPct ?? 62}%`,
                      ...((brand.template.align ?? "center") === "center"
                        ? { left: "50%", transform: "translateX(-50%)" }
                        : { left: `${brand.template.boxXPct ?? 8}%` }),
                      color: brand.template.color ?? "#ffffff",
                      textAlign: brand.template.align ?? "center",
                      fontWeight: brand.template.fontWeight ?? "bold",
                      textTransform: brand.template.uppercase ? "uppercase" : "none",
                      lineHeight: 1.2,
                      fontSize: `${((brand.template.fontSizePct ?? 8) / 100) * (480 / 1.9)}px`,
                      textShadow: "0 1px 3px rgba(0,0,0,0.5)",
                    }}
                  >
                    {brand.name || "Your blog title goes here"}
                  </div>
                </div>
              </div>

              {/* Placement controls */}
              <div className="grid grid-cols-2 gap-3">
                <Field
                  label={
                    (brand.template.align ?? "center") === "center"
                      ? "Text box X % (auto-centered)"
                      : "Text box X %"
                  }
                >
                  <input className="field" type="number" value={brand.template.boxXPct ?? 8}
                    disabled={(brand.template.align ?? "center") === "center"}
                    onChange={(e) => setTemplateField({ boxXPct: Number(e.target.value) })} />
                </Field>
                <Field label="Text box Y %">
                  <input className="field" type="number" value={brand.template.boxYPct ?? 58}
                    onChange={(e) => setTemplateField({ boxYPct: Number(e.target.value) })} />
                </Field>
                <Field label={`Text width — ${brand.template.boxWidthPct ?? 62}%`}>
                  <input className="w-full accent-[var(--color-brass)]" type="range" min={20} max={100} step={1}
                    value={brand.template.boxWidthPct ?? 62}
                    onChange={(e) => setTemplateField({ boxWidthPct: Number(e.target.value) })} />
                </Field>
                <Field label={`Font size — ${brand.template.fontSizePct ?? 8}% of height`}>
                  <input className="w-full accent-[var(--color-brass)]" type="range" min={3} max={20} step={1}
                    value={brand.template.fontSizePct ?? 8}
                    onChange={(e) => setTemplateField({ fontSizePct: Number(e.target.value) })} />
                </Field>
                <Field label="Text color">
                  <input className="field h-[38px]" type="color" value={brand.template.color ?? "#ffffff"}
                    onChange={(e) => setTemplateField({ color: e.target.value })} />
                </Field>
                <Field label="Alignment">
                  <select className="field" value={brand.template.align ?? "center"}
                    onChange={(e) => setTemplateField({ align: e.target.value as TemplateSettings["align"] })}>
                    <option value="left">Left</option>
                    <option value="center">Center</option>
                    <option value="right">Right</option>
                  </select>
                </Field>
                <Field label="Weight">
                  <select className="field" value={brand.template.fontWeight ?? "bold"}
                    onChange={(e) => setTemplateField({ fontWeight: e.target.value as TemplateSettings["fontWeight"] })}>
                    <option value="bold">Bold</option>
                    <option value="normal">Normal</option>
                  </select>
                </Field>
                <label className="flex cursor-pointer items-center gap-2 self-end pb-2 text-[12px] text-[var(--color-t2)]">
                  <input type="checkbox" checked={brand.template.uppercase ?? false}
                    onChange={(e) => setTemplateField({ uppercase: e.target.checked })} />
                  Uppercase
                </label>
              </div>
            </div>
          )}
        </div>
      </Card>

      <AgentRoster
        title="Social track agents"
        note="Runs on the Social page — Static, Carousel, Reel, Story."
        metas={AGENT_META}
        config={config}
        setAgent={setAgent}
      />
      <AgentRoster
        title="SEO track agents"
        note="Runs on the SEO Blog page — the full keyword-to-draft workflow."
        metas={SEO_AGENT_META}
        config={config}
        setAgent={setAgent}
      />
      <AgentRoster
        title="Planner track agents"
        note="Runs on the Planner page — the paid-advertising campaign blueprint chain."
        metas={PLANNER_AGENT_META}
        config={config}
        setAgent={setAgent}
      />

      {/* Save bar */}
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-black/[0.06] bg-[rgba(255,255,255,0.78)] backdrop-blur-xl backdrop-saturate-150">
        <div className="mx-auto flex max-w-[1480px] items-center gap-4 px-8 py-3.5">
          <button
            onClick={save}
            disabled={saving}
            className="btn-brass rounded-[8px] px-5 py-2 text-[12.5px] font-semibold disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save settings"}
          </button>
          {saved && (
            <span className="text-[12.5px]" style={{ color: "var(--color-jade)" }}>
              Saved
            </span>
          )}
          {error && (
            <span className="text-[12.5px]" style={{ color: "var(--color-coral)" }}>
              {error}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function AgentRoster({
  title,
  note,
  metas,
  config,
  setAgent,
}: {
  title: string;
  note: string;
  metas: { id: AgentId; order: number; codename: string; name: string; tagline: string }[];
  config: AppConfig;
  setAgent: (id: AgentId, patch: Partial<AgentConfig>) => void;
}) {
  return (
      <Card title={title} note={note}>
        <div className="flex flex-col gap-3">
          {metas.map((meta) => {
            const agent = config.agents[meta.id];
            return (
              <div
                key={meta.id}
                className="glass-flat px-4 py-4"
              >
                <div className="flex flex-wrap items-baseline gap-2.5">
                  <span className="eyebrow">
                    {String(meta.order - 1).padStart(2, "0")}
                  </span>
                  <p className="text-[var(--color-t1)]">
                    <Callsign meta={{ codename: meta.codename }} size={14} />
                  </p>
                  <p className="text-[12px] text-[var(--color-t2)]">{meta.name}</p>
                  <p className="text-[11.5px] text-[var(--color-t3)]">
                    · {meta.tagline}
                  </p>
                </div>

                <div className="mt-4 grid gap-3 sm:grid-cols-3">
                  <Field label="Provider">
                    <select
                      className="field"
                      value={agent.provider}
                      onChange={(e) => {
                        const provider = e.target.value as Provider;
                        setAgent(meta.id, {
                          provider,
                          model: MODEL_OPTIONS[provider][0].id,
                        });
                      }}
                    >
                      <option value="anthropic">Anthropic — Claude</option>
                      <option value="openai">OpenAI — ChatGPT</option>
                      <option value="deepseek">DeepSeek</option>
                    </select>
                  </Field>
                  <Field label="Model">
                    <select
                      className="field"
                      value={agent.model}
                      onChange={(e) => setAgent(meta.id, { model: e.target.value })}
                    >
                      {MODEL_OPTIONS[agent.provider].map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Reasoning effort">
                    <select
                      className="field"
                      value={agent.effort}
                      onChange={(e) =>
                        setAgent(meta.id, {
                          effort: e.target.value as AgentConfig["effort"],
                        })
                      }
                    >
                      {EFFORT_OPTIONS.map((eff) => (
                        <option key={eff} value={eff}>
                          {eff}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>

                <label className="mt-3.5 flex cursor-pointer items-center gap-2.5 text-[12px]">
                  <input
                    type="checkbox"
                    checked={agent.webSearch}
                    onChange={(e) =>
                      setAgent(meta.id, { webSearch: e.target.checked })
                    }
                    className="h-3.5 w-3.5 accent-[var(--color-brass)]"
                  />
                  <span className="text-[var(--color-t2)]">
                    Live web search
                    <span className="text-[var(--color-t3)]">
                      {" "}
                      ·{" "}
                      {agent.provider === "anthropic"
                        ? "Anthropic server-side tool"
                        : agent.provider === "deepseek"
                          ? "DeepSeek-এ web search নেই — উপেক্ষিত হবে"
                          : "OpenAI hosted tool"}
                    </span>
                  </span>
                </label>

                <div className="mt-3.5">
                  <Field label="Extra instructions">
                    <textarea
                      className="field h-[54px] resize-y"
                      value={agent.extraInstructions}
                      onChange={(e) =>
                        setAgent(meta.id, { extraInstructions: e.target.value })
                      }
                      placeholder="Appended to this agent's system prompt."
                    />
                  </Field>
                </div>

                <p
                  className="mt-3.5 border-l-2 pl-3 text-[11.5px] leading-relaxed text-[var(--color-t3)]"
                  style={{ borderColor: "var(--color-brass-dim)" }}
                >
                  {AGENT_RECOMMENDATION[meta.id]}
                </p>
              </div>
            );
          })}
        </div>
      </Card>
  );
}

/**
 * The daily "yesterday's published blogs" email report: connect Gmail (its own
 * OAuth client, or reuse the Analytics one), pick recipients + send time, and
 * send a test. The scheduler tick sends it every morning.
 */
function EmailReportCard({
  config,
  initial,
  setConfig,
  save,
}: {
  config: AppConfig;
  initial: AppConfig;
  setConfig: (c: AppConfig) => void;
  save: () => Promise<void>;
}) {
  const digest = config.emailDigest ?? {};
  const connected = initial.gmail?.refreshToken === "__SET__";
  const reuseAnalytics = !config.gmailClientId?.trim();
  const [test, setTest] = useState<{ ok: boolean; message: string } | "loading" | null>(null);
  const [recipientText, setRecipientText] = useState((digest.recipients ?? []).join(", "));

  const setDigest = (patch: Partial<NonNullable<AppConfig["emailDigest"]>>) =>
    setConfig({ ...config, emailDigest: { ...digest, ...patch } });

  const commitRecipients = (raw: string) =>
    setDigest({
      recipients: raw
        .split(/[,\n]/)
        .map((r) => r.trim())
        .filter(Boolean),
    });

  const sendTest = async () => {
    setTest("loading");
    try {
      await save(); // persist recipients/time first — the test reads stored config
      const res = await fetch("/api/email-digest/test", { method: "POST" });
      setTest(await res.json());
    } catch (e) {
      setTest({ ok: false, message: e instanceof Error ? e.message : "Test failed" });
    }
  };

  return (
    <Card
      title="Daily email report"
      note="Every morning, email yesterday's published blogs — how many, on which websites, and each live link. Sent from your connected Gmail. Use its own Google OAuth client, or leave the client id blank to reuse the Analytics one above. Enable the Gmail API in Google Cloud and add this redirect URI to the client:  {your-app-url}/api/integrations/gmail/callback"
    >
      <div id="email-report" className="scroll-mt-20" />

      <label className="flex cursor-pointer items-center gap-2.5 text-[12.5px]">
        <input
          type="checkbox"
          checked={Boolean(digest.enabled)}
          onChange={(e) => setDigest({ enabled: e.target.checked })}
          className="h-3.5 w-3.5 accent-[var(--color-brass)]"
        />
        <span className="text-[var(--color-t1)]">Send the daily report automatically</span>
      </label>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Gmail OAuth Client ID (optional — blank = reuse Analytics)">
          <input
            className="field"
            value={config.gmailClientId ?? ""}
            onChange={(e) => setConfig({ ...config, gmailClientId: e.target.value })}
            placeholder="…apps.googleusercontent.com"
          />
        </Field>
        <KeyField
          label="Gmail OAuth Client Secret"
          value={config.gmailClientSecret ?? ""}
          placeholder={reuseAnalytics ? "Using the Analytics client" : "GOCSPX-…"}
          wasSet={initial.gmailClientSecret === "__SET__"}
          hint={initial.secretHints?.gmailClientSecret}
          onChange={(v) => setConfig({ ...config, gmailClientSecret: v })}
        />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {connected ? (
          <span className="text-[12px]" style={{ color: "var(--color-jade)" }}>
            ✓ Gmail connected{initial.gmail?.email ? ` as ${initial.gmail.email}` : ""}.
          </span>
        ) : (
          <span className="text-[12px] text-[var(--color-t3)]">Gmail not connected.</span>
        )}
        <a
          href="/api/integrations/gmail"
          className="btn-brass rounded-[7px] px-4 py-2 text-[12px] font-semibold"
        >
          {connected ? "Reconnect Gmail" : "Connect Gmail"}
        </a>
        <span className="text-[11px] text-[var(--color-t3)]">
          Save first (so the client id/secret are stored), then Connect.
        </span>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Recipients (comma-separated)">
          <input
            className="field"
            value={recipientText}
            onChange={(e) => setRecipientText(e.target.value)}
            onBlur={(e) => commitRecipients(e.target.value)}
            placeholder={initial.gmail?.email || "you@company.com, teammate@company.com"}
          />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Send time">
            <input
              type="time"
              className="field"
              value={digest.timeOfDay ?? "09:00"}
              onChange={(e) => setDigest({ timeOfDay: e.target.value })}
            />
          </Field>
          <Field label="Timezone">
            <input
              className="field"
              value={digest.timezone ?? "Asia/Dhaka"}
              onChange={(e) => setDigest({ timezone: e.target.value })}
              placeholder="Asia/Dhaka"
            />
          </Field>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          onClick={sendTest}
          disabled={test === "loading" || !connected}
          className="btn-ghost rounded-[6px] px-3 py-1.5 text-[12px] disabled:opacity-50"
        >
          {test === "loading" ? "Sending…" : "Send a test now"}
        </button>
        <span className="text-[11px] text-[var(--color-t3)]">
          Sends yesterday&apos;s report to the recipients above, marked [Test].
        </span>
      </div>
      {test && test !== "loading" && (
        <p
          className="rounded-[5px] border px-3 py-2 text-[11.5px] leading-relaxed"
          style={{
            borderColor: test.ok
              ? "color-mix(in srgb, var(--color-jade) 35%, transparent)"
              : "color-mix(in srgb, var(--color-coral) 35%, transparent)",
            color: test.ok ? "var(--color-jade)" : "var(--color-coral)",
          }}
        >
          {test.message}
        </p>
      )}
    </Card>
  );
}

/**
 * A secret input. The stored value never reaches the browser — the server sends
 * the "__SET__" placeholder plus a hint (the last 5 characters) so you can tell
 * which key is on file. Clearing the box keeps the stored key; use Remove to
 * delete it.
 */
function KeyField({
  label,
  value,
  placeholder,
  wasSet,
  hint,
  onChange,
}: {
  label: string;
  value: string;
  placeholder: string;
  wasSet: boolean;
  hint?: string;
  onChange: (v: string) => void;
}) {
  const [removed, setRemoved] = useState(false);
  const stored = value === "__SET__";
  const onFile = stored || (wasSet && !removed);
  const masked = hint ? `•••••••••••• ${hint}` : "••••••••••••";

  return (
    <Field label={label}>
      <input
        type="password"
        autoComplete="off"
        className="field"
        value={stored ? "" : value}
        placeholder={stored ? masked : removed ? "Removed — saves as empty" : placeholder}
        onChange={(e) => {
          const v = e.target.value;
          setRemoved(false);
          // Emptying the box means "keep what's stored", not "delete".
          onChange(v === "" && wasSet ? "__SET__" : v);
        }}
      />
      {removed ? (
        <p className="mt-1.5 text-[11px]" style={{ color: "var(--color-coral)" }}>
          This key will be removed when you save.{" "}
          <button
            type="button"
            className="underline underline-offset-[3px]"
            onClick={(e) => {
              e.preventDefault();
              setRemoved(false);
              onChange("__SET__");
            }}
          >
            Undo
          </button>
        </p>
      ) : onFile ? (
        <p className="mt-1.5 text-[11px]" style={{ color: "var(--color-jade)" }}>
          {stored ? (
            <>
              ✓ Key on file
              {hint && (
                <>
                  {" "}— ends in{" "}
                  <span className="tnum rounded bg-white/[0.06] px-1.5 py-[1px] font-mono text-[var(--color-t1)]">
                    {hint}
                  </span>
                </>
              )}
              . Type a new one to replace it.
            </>
          ) : (
            <>
              Replaces the saved key{hint ? ` (…${hint})` : ""} when you save.
            </>
          )}{" "}
          <button
            type="button"
            className="text-[var(--color-t3)] underline underline-offset-[3px] hover:text-[var(--color-coral)]"
            onClick={(e) => {
              e.preventDefault();
              setRemoved(true);
              onChange("");
            }}
          >
            Remove
          </button>
        </p>
      ) : null}
    </Field>
  );
}

function ApiTestButton({
  label,
  state,
  onClick,
}: {
  label: string;
  state: { ok: boolean; message: string } | "loading" | undefined;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      disabled={state === "loading"}
      className="btn-ghost rounded-[6px] px-3 py-1.5 text-[12px] disabled:opacity-50"
    >
      {state === "loading" ? "Testing…" : label}
    </button>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="eyebrow mb-1.5 block">{label}</span>
      {children}
    </label>
  );
}

function Card({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-4 glass edge-lit px-6 py-5">
      <div>
        <h2 className="text-[14px] font-medium tracking-[-0.01em] text-[var(--color-t1)]">
          {title}
        </h2>
        {note && (
          <p className="mt-1 max-w-[70ch] text-[11.5px] leading-relaxed text-[var(--color-t3)]">
            {note}
          </p>
        )}
      </div>
      {children}
    </section>
  );
}
