import { SettingsForm } from "@/components/SettingsForm";
import { getConfigCached, redactConfig } from "@/lib/store";
import { getCurrentFullUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const user = await getCurrentFullUser();
  const config = redactConfig(await getConfigCached(user?.id ?? ""));

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <header>
        <p className="eyebrow">Configuration</p>
        <h1 className="mt-1 text-[24px] font-medium tracking-[-0.02em]">
          Settings
        </h1>
        <p className="mt-1 text-[12.5px] text-[var(--color-t2)]">
          API credentials, brand guidelines, and the model each agent runs on.
        </p>
      </header>
      <SettingsForm
        initial={config}
        currentUsername={user?.username ?? ""}
        isSuperAdmin={user?.role === "super_admin"}
      />
    </div>
  );
}
