import Link from "next/link";
import { redirect } from "next/navigation";
import { AutopilotWorkspace } from "@/components/AutopilotWorkspace";
import { PublishingBanner } from "@/components/PublishingBanner";
import { RecentRuns } from "@/components/RecentRuns";
import { getCurrentUser } from "@/lib/auth";
import { getConfigCached, hasAnyModelKey } from "@/lib/store";
import { getKnowledgeSummary } from "@/lib/knowledge";

export const dynamic = "force-dynamic";

export default async function AutopilotPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const config = await getConfigCached(user.id);
  if (!hasAnyModelKey(config)) redirect("/settings");

  const knowledgeSummary = await getKnowledgeSummary(user.id);
  const knowledgeProducts = knowledgeSummary.products.map((p) => p.product);

  const noSite = config.wordpressSites.length === 0;
  const noMagnific = !config.magnificApiKey;
  const noKeywordApi = !config.ahrefsApiKey && !config.openseoApiKey;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-[20px] font-medium tracking-[-0.01em] text-[var(--color-t1)]">
          Autopilot
        </h1>
        <p className="mt-1 max-w-[80ch] text-[12.5px] leading-relaxed text-[var(--color-t3)]">
          Keywords in, published posts out — no approval step. Each run researches
          the keyword, writes an SEO-optimized article, generates and uploads
          images, links to your real pages, and publishes straight to WordPress.
          Set a schedule and it runs one keyword per fire with the browser closed.
        </p>
      </div>

      <PublishingBanner initialPaused={Boolean(config.publishingPaused)} />

      {(noSite || noKeywordApi || noMagnific) && (
        <div className="flex flex-col gap-1">
          {noSite && (
            <Notice tone="error">
              No WordPress site connected — Autopilot publishes to WordPress.{" "}
              <SettingsLink />
            </Notice>
          )}
          {noKeywordApi && (
            <Notice tone="warn">
              No Ahrefs or OpenSEO key set — keyword figures will be estimates.{" "}
              <SettingsLink />
            </Notice>
          )}
          {noMagnific && (
            <Notice tone="warn">
              No Magnific key set — posts will publish without generated images.{" "}
              <SettingsLink />
            </Notice>
          )}
        </div>
      )}

      <AutopilotWorkspace
        brandProfiles={config.brandProfiles.map((p) => ({ id: p.id, name: p.name }))}
        wordpressSites={config.wordpressSites.map((s) => ({
          id: s.id,
          label: s.label || s.siteUrl,
        }))}
        headlessSites={(config.headlessSites ?? []).map((s) => ({
          id: s.id,
          label: s.label || s.apiUrl,
        }))}
        knowledgeProducts={knowledgeProducts}
        knowledgeProductStats={knowledgeSummary.products}
        hasOpenAiKey={Boolean(config.openaiApiKey)}
        autopilot={config.autopilot ?? {}}
        providers={{
          anthropic: Boolean(config.anthropicApiKey),
          openai: Boolean(config.openaiApiKey),
          deepseek: Boolean(config.deepseekApiKey),
        }}
      />

      <RecentRuns track="autopilot" />
    </div>
  );
}

function SettingsLink() {
  return (
    <Link href="/settings" className="underline underline-offset-[3px]">
      Set it in Settings
    </Link>
  );
}

function Notice({
  children,
  tone,
}: {
  children: React.ReactNode;
  tone: "warn" | "error";
}) {
  const color = tone === "error" ? "var(--color-coral)" : "var(--color-brass)";
  return (
    <p
      className="rounded-[5px] border px-4 py-2.5 text-[12.5px]"
      style={{
        borderColor: `color-mix(in srgb, ${color} 35%, transparent)`,
        background: `color-mix(in srgb, ${color} 6%, transparent)`,
        color,
      }}
    >
      {children}
    </p>
  );
}
