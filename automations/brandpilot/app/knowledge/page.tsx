import { redirect } from "next/navigation";
import { KnowledgeWorkspace } from "@/components/KnowledgeWorkspace";
import { getCurrentUser } from "@/lib/auth";
import { getConfigCached, hasAnyModelKey } from "@/lib/store";
import { getKnowledgeSummary } from "@/lib/knowledge";

export const dynamic = "force-dynamic";

export default async function KnowledgePage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const config = await getConfigCached(user.id);
  if (!hasAnyModelKey(config)) redirect("/settings");

  const summary = await getKnowledgeSummary(user.id);

  return (
    <div className="flex flex-col gap-6">
      <header>
        <p className="eyebrow">Company brain</p>
        <h1 className="mt-1 text-[24px] font-medium tracking-[-0.02em]">Knowledge Base</h1>
        <p className="mt-1 max-w-[80ch] text-[12.5px] leading-relaxed text-[var(--color-t2)]">
          Upload your company knowledge folder once, then just pick a product and an
          output type — no brief. The agents read only that product&apos;s knowledge
          and write from it. Internal-only material is kept out of published copy.
        </p>
      </header>

      <KnowledgeWorkspace
        initialSummary={summary}
        brandProfiles={config.brandProfiles.map((p) => ({ id: p.id, name: p.name }))}
        wordpressSites={config.wordpressSites.map((s) => ({ id: s.id, name: s.label || s.siteUrl }))}
        hasOpenAiKey={Boolean(config.openaiApiKey)}
        gitlab={
          config.knowledgeGit
            ? {
                repoUrl: config.knowledgeGit.repoUrl,
                branch: config.knowledgeGit.branch ?? "",
                subdir: config.knowledgeGit.subdir ?? "",
                autoSync: Boolean(config.knowledgeGit.autoSync),
                tokenSet: Boolean(config.knowledgeGit.token),
                lastSyncedAt: config.knowledgeGit.lastSyncedAt,
              }
            : null
        }
        github={
          config.knowledgeGitHub
            ? {
                repoUrl: config.knowledgeGitHub.repoUrl,
                branch: config.knowledgeGitHub.branch ?? "",
                subdir: config.knowledgeGitHub.subdir ?? "",
                autoSync: Boolean(config.knowledgeGitHub.autoSync),
                tokenSet: Boolean(config.knowledgeGitHub.token),
                lastSyncedAt: config.knowledgeGitHub.lastSyncedAt,
              }
            : null
        }
      />
    </div>
  );
}
