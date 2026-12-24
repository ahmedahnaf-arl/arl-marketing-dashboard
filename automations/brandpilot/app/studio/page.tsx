import Link from "next/link";
import { redirect } from "next/navigation";
import { PipelineWorkspace } from "@/components/PipelineWorkspace";
import { RecentRuns } from "@/components/RecentRuns";
import { getCurrentUser } from "@/lib/auth";
import { getConfigCached, hasAnyModelKey } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * The unified workspace: one brief where you pick the deliverables you want
 * (blog, social post, caption, creative copy, keyword research) and only the
 * agents those outputs need run. The fixed Social and SEO pages stay as they
 * were; this is an additional entry point.
 */
export default async function StudioPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const config = await getConfigCached(user.id);
  if (!hasAnyModelKey(config)) redirect("/settings");
  const noKeys = !config.anthropicApiKey && !config.openaiApiKey;

  return (
    <div className="flex flex-col gap-6">
      {noKeys && (
        <p
          className="rounded-[5px] border px-4 py-2.5 text-[12.5px]"
          style={{
            borderColor: "var(--color-brass-dim)",
            background: "color-mix(in srgb, var(--color-brass) 6%, transparent)",
            color: "var(--color-brass)",
          }}
        >
          No model API key set.{" "}
          <Link href="/settings" className="underline underline-offset-[3px]">
            Add one in Settings
          </Link>
          .
        </p>
      )}
      <PipelineWorkspace
        track="custom"
        brandProfiles={config.brandProfiles}
        wordpressSites={config.wordpressSites}
        headlessSites={config.headlessSites}
      />
      <RecentRuns track="custom" />
    </div>
  );
}
