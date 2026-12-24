import Link from "next/link";
import { redirect } from "next/navigation";
import { PipelineWorkspace } from "@/components/PipelineWorkspace";
import { RecentRuns } from "@/components/RecentRuns";
import { getCurrentUser } from "@/lib/auth";
import { getConfig, hasAnyModelKey } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * The Marketing Planner: a paid-advertising campaign architect. Give it a
 * business, its service lines, a target market, a channel, a duration and a
 * lead-magnet type; the agent chain returns a full execution blueprint —
 * campaign/ad-group structure, asset totals, per-ad-group briefs and a phased
 * rollout. It plans; it does not write the ad copy.
 */
export default async function PlannerPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const config = await getConfig(user.id);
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
        track="planner"
        brandProfiles={config.brandProfiles}
        wordpressSites={config.wordpressSites}
        headlessSites={config.headlessSites}
      />
      <RecentRuns track="planner" />
    </div>
  );
}
