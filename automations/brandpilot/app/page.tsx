import Link from "next/link";
import { redirect } from "next/navigation";
import { PipelineWorkspace } from "@/components/PipelineWorkspace";
import { RecentRuns } from "@/components/RecentRuns";
import { getCurrentUser } from "@/lib/auth";
import { getConfig, hasAnyModelKey } from "@/lib/store";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const config = await getConfig(user.id);
  // First-run onboarding: no keys yet → send them to Settings to add their own.
  if (!hasAnyModelKey(config)) redirect("/settings");
  const missing = [
    !config.anthropicApiKey && "Anthropic",
    !config.openaiApiKey && "OpenAI",
  ].filter(Boolean) as string[];

  return (
    <div className="flex flex-col gap-6">
      {missing.length > 0 && (
        <p
          className="rounded-[5px] border px-4 py-2.5 text-[12.5px]"
          style={{
            borderColor: "var(--color-brass-dim)",
            background: "color-mix(in srgb, var(--color-brass) 6%, transparent)",
            color: "var(--color-brass)",
          }}
        >
          {missing.join(" and ")} API key not set.{" "}
          <Link href="/settings" className="underline underline-offset-[3px]">
            Add it in Settings
          </Link>{" "}
          — agents assigned to that provider will fail without it.
        </p>
      )}
      <PipelineWorkspace track="social" brandProfiles={config.brandProfiles} />
      <RecentRuns track="social" />
    </div>
  );
}
