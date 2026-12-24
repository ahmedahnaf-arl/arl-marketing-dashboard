import { redirect } from "next/navigation";
import { DecayPanel } from "@/components/DecayPanel";
import { getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * Content Decay: finds published blogs losing Search traffic (GSC recent window
 * vs the window before it) so they can be refreshed before they fade out.
 */
export default async function DecayPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="text-lg font-semibold">Content Decay</h1>
        <p className="text-[12.5px]" style={{ color: "var(--color-t3)" }}>
          Published blogs that are losing Google Search clicks, compared to the previous period. Refresh
          these first before they fade out of the index.
        </p>
      </header>
      <DecayPanel />
    </div>
  );
}
