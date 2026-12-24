import Link from "next/link";
import { redirect } from "next/navigation";
import { PipelineWorkspace } from "@/components/PipelineWorkspace";
import { RecentRuns } from "@/components/RecentRuns";
import { getCurrentUser } from "@/lib/auth";
import { getConfig, hasAnyModelKey } from "@/lib/store";

export const dynamic = "force-dynamic";

export default async function SeoPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const config = await getConfig(user.id);
  if (!hasAnyModelKey(config)) redirect("/settings");
  const noKeys = !config.anthropicApiKey && !config.openaiApiKey;
  const noBrandSite = !config.brandProfiles.some((p) => p.websiteUrl);

  return (
    <div className="flex flex-col gap-6">
      {(noKeys || noBrandSite) && (
        <div className="flex flex-col gap-1">
          {noKeys && (
            <Notice>
              No model API key set.{" "}
              <Link href="/settings" className="underline underline-offset-[3px]">
                Add one in Settings
              </Link>
              .
            </Notice>
          )}
          {noBrandSite && (
            <Notice>
              No brand profile has a website URL yet — QUARRY needs it to check for
              keyword cannibalization on your own domain.{" "}
              <Link href="/settings" className="underline underline-offset-[3px]">
                Set it in Settings
              </Link>
              .
            </Notice>
          )}
        </div>
      )}
      <PipelineWorkspace
        track="seo"
        brandProfiles={config.brandProfiles}
        wordpressSites={config.wordpressSites}
        headlessSites={config.headlessSites}
      />
      <RecentRuns track="seo" />
    </div>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <p
      className="rounded-[5px] border px-4 py-2.5 text-[12.5px]"
      style={{
        borderColor: "var(--color-brass-dim)",
        background: "color-mix(in srgb, var(--color-brass) 6%, transparent)",
        color: "var(--color-brass)",
      }}
    >
      {children}
    </p>
  );
}
