import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { listRunSummaries } from "@/lib/store";

export const dynamic = "force-dynamic";

const STATUS_COLOR: Record<string, string> = {
  draft: "var(--color-t3)",
  running: "var(--color-brass)",
  completed: "var(--color-jade)",
  failed: "var(--color-coral)",
};

export default async function HistoryPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const runs = await listRunSummaries(user.id);

  return (
    <div className="flex flex-col gap-6">
      <header>
        <p className="eyebrow">Archive</p>
        <h1 className="mt-1 text-[24px] font-medium tracking-[-0.02em]">History</h1>
        <p className="mt-1 text-[12.5px] text-[var(--color-t2)]">
          Every run is kept in full — reopen it, copy from it, or export it.
        </p>
      </header>

      {runs.length === 0 ? (
        <div className="flex flex-col items-center gap-2 glass edge-lit px-6 py-20 text-center">
          <span className="eyebrow">No runs yet</span>
          <p className="text-[12.5px] text-[var(--color-t3)]">
            <Link
              href="/"
              className="text-[var(--color-brass)] underline underline-offset-[3px]"
            >
              Run your first pipeline
            </Link>{" "}
            to see it here.
          </p>
        </div>
      ) : (
        <div className="scroll-thin overflow-x-auto glass edge-lit">
          <table className="w-full min-w-[820px] border-collapse text-[12.5px]">
            <thead>
              <tr>
                {[
                  "Campaign",
                  "Platform",
                  "Language",
                  "Status",
                  "Agents",
                  "Signed",
                  "Created",
                  "",
                ].map((h) => (
                  <th
                    key={h}
                    className="eyebrow whitespace-nowrap border-b border-[var(--color-line)] px-4 py-3 text-left"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => {
                return (
                  <tr
                    key={run.id}
                    className="border-b border-[var(--color-line)] transition-colors last:border-0 hover:bg-[var(--color-s2)]"
                  >
                    <td className="px-4 py-3.5">
                      <Link
                        href={`/history/${run.id}`}
                        className="font-medium text-[var(--color-t1)] transition-colors hover:text-[var(--color-brass)]"
                      >
                        {run.title || "Untitled campaign"}
                      </Link>
                      <p className="mt-0.5 max-w-[380px] truncate text-[11.5px] text-[var(--color-t3)]">
                        {run.objective}
                      </p>
                    </td>
                    <td className="px-4 py-3.5 text-[var(--color-t2)]">
                      {run.platform}
                      <span className="text-[var(--color-t3)]">
                        {" · "}
                        {run.format}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-[var(--color-t2)]">
                      {run.contentLanguage ?? "—"}
                    </td>
                    <td className="px-4 py-3.5">
                      <span
                        className="eyebrow"
                        style={{
                          color: STATUS_COLOR[run.status],
                          letterSpacing: "0.1em",
                        }}
                      >
                        {run.status}
                      </span>
                    </td>
                    {/* Denominator comes from the run's own steps — the two
                        tracks have different agent counts. */}
                    <td className="tnum px-4 py-3.5 text-[var(--color-t2)]">
                      {run.doneSteps}/{run.totalSteps}
                    </td>
                    <td className="px-4 py-3.5">
                      <span
                        style={{
                          color: run.approvedByHuman
                            ? "var(--color-jade)"
                            : "var(--color-t3)",
                        }}
                      >
                        {run.approvedByHuman ? "Approved" : "Pending"}
                      </span>
                    </td>
                    <td className="tnum whitespace-nowrap px-4 py-3.5 text-[var(--color-t3)]">
                      {new Date(run.createdAt).toLocaleDateString("en-GB", {
                        day: "2-digit",
                        month: "short",
                      })}
                      {" · "}
                      {new Date(run.createdAt).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <a
                        href={`/api/runs/${run.id}/export`}
                        className="text-[var(--color-t2)] transition-colors hover:text-[var(--color-brass)]"
                      >
                        .docx
                      </a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
