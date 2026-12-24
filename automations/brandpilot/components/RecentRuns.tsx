import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { listRunSummaries } from "@/lib/store";
import type { RunStatus, Track } from "@/lib/types";

/**
 * A compact list of the most recent runs for this track, shown right on the
 * workspace page so history is reachable without leaving the dashboard. The full
 * History page still lives in the top nav.
 */
const STATUS_COLOR: Record<RunStatus, string> = {
  draft: "var(--color-t3)",
  running: "var(--color-brass)",
  completed: "var(--color-jade)",
  failed: "var(--color-coral)",
};

export async function RecentRuns({
  track,
  limit = 6,
}: {
  track: Track;
  limit?: number;
}) {
  const user = await getCurrentUser();
  if (!user) return null;
  const runs = await listRunSummaries(user.id, { track, limit });

  if (runs.length === 0) return null;

  return (
    <section className="glass edge-lit overflow-hidden">
      <header className="flex items-center justify-between border-b border-[var(--color-line)] px-5 py-3.5">
        <p className="eyebrow">Recent runs</p>
        <Link
          href="/history"
          className="text-[11.5px] text-[var(--color-t2)] transition-colors hover:text-[var(--color-brass)]"
        >
          All history →
        </Link>
      </header>
      <ul className="divide-y divide-[var(--color-line)]">
        {runs.map((r) => {
          return (
            <li key={r.id}>
              <Link
                href={`/history/${r.id}`}
                className="flex items-center justify-between gap-4 px-5 py-3 transition-colors hover:bg-[color-mix(in_srgb,var(--color-brass)_5%,transparent)]"
              >
                <div className="min-w-0">
                  <p className="truncate text-[13px] text-[var(--color-t1)]">
                    {r.title || "Untitled run"}
                  </p>
                  <p className="mt-0.5 truncate text-[11.5px] text-[var(--color-t3)]">
                    {r.format} ·{" "}
                    <span className="tnum">
                      {new Date(r.createdAt).toLocaleDateString()}
                    </span>{" "}
                    · {r.doneSteps}/{r.totalSteps} agents
                  </p>
                </div>
                <span
                  className="eyebrow shrink-0"
                  style={{
                    color: STATUS_COLOR[r.status],
                    letterSpacing: "0.1em",
                  }}
                >
                  {r.status}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
