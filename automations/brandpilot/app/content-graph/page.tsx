import Link from "next/link";
import { redirect } from "next/navigation";
import { ContentGraphDashboard } from "@/components/ContentGraphDashboard";
import { getCurrentUser } from "@/lib/auth";
import { getConfig, hasAnyModelKey } from "@/lib/store";

export const dynamic = "force-dynamic";

export default async function ContentGraphPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const config = await getConfig(user.id);
  if (!hasAnyModelKey(config)) redirect("/settings");

  const sites = config.wordpressSites.map((s) => ({
    id: s.id,
    label: s.label || s.siteUrl,
  }));

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-[20px] font-medium tracking-[-0.01em] text-[var(--color-t1)]">
          Link Health
        </h1>
        <p className="mt-1 max-w-[80ch] text-[12.5px] leading-relaxed text-[var(--color-t3)]">
          A semantic content graph of your WordPress site — every post and page,
          its internal links, and (with an OpenAI key) an embedding so Autopilot
          can pick the most relevant reverse-link targets. Sync to surface orphan
          posts, money pages with weak internal support, broken internal links,
          and over-used anchors.
        </p>
      </div>

      {sites.length === 0 ? (
        <p
          className="rounded-[5px] border px-4 py-2.5 text-[12.5px]"
          style={{
            borderColor: "color-mix(in srgb, var(--color-coral) 35%, transparent)",
            color: "var(--color-coral)",
          }}
        >
          No WordPress site connected.{" "}
          <Link href="/settings" className="underline underline-offset-[3px]">
            Add one in Settings
          </Link>
          .
        </p>
      ) : (
        <ContentGraphDashboard sites={sites} hasOpenAI={Boolean(config.openaiApiKey)} />
      )}
    </div>
  );
}
