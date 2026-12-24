"use client";

import { useCallback, useEffect, useState } from "react";

type UserRole = "super_admin" | "user";
type UserStatus = "pending" | "approved" | "rejected";

interface PublicUser {
  id: string;
  username: string;
  role: UserRole;
  status: UserStatus;
  email: string | null;
  createdAt: string;
}

const STATUS_COLOR: Record<UserStatus, string> = {
  pending: "var(--color-brass)",
  approved: "var(--color-jade)",
  rejected: "var(--color-coral)",
};

export function UserManager({ currentUsername }: { currentUsername: string }) {
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/users");
      if (res.ok) setUsers((await res.json()).users ?? []);
    } catch {
      /* ignore — the list just stays as-is */
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const patch = async (id: string, body: Record<string, unknown>) => {
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/users", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, ...body }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "কাজটি হয়নি।");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "অজানা error");
    }
  };

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/users", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username, email, password }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "User তৈরি করা যায়নি।");
      setNotice(`"${body.user.username}" তৈরি হয়েছে (approved)।`);
      setUsername("");
      setEmail("");
      setPassword("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "অজানা error");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (u: PublicUser) => {
    if (!confirm(`"${u.username}" user মুছে ফেলবেন?`)) return;
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/users", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: u.id }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "মুছতে ব্যর্থ।");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "অজানা error");
    }
  };

  // Pending first so approvals surface at the top.
  const sorted = [...users].sort((a, b) => {
    if (a.status === "pending" && b.status !== "pending") return -1;
    if (b.status === "pending" && a.status !== "pending") return 1;
    return a.createdAt.localeCompare(b.createdAt);
  });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        {sorted.map((u) => {
          const isSelf = u.username === currentUsername;
          return (
            <div
              key={u.id}
              className="glass-flat flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3.5 py-2.5"
            >
              <span className="text-[13px] text-[var(--color-t1)]">
                {u.username}
                {isSelf && (
                  <span className="ml-2 text-[11px] text-[var(--color-brass)]">
                    you
                  </span>
                )}
              </span>
              {u.role === "super_admin" && (
                <span
                  className="eyebrow rounded-[3px] px-1.5 py-0.5"
                  style={{
                    color: "var(--color-brass)",
                    background:
                      "color-mix(in srgb, var(--color-brass) 12%, transparent)",
                  }}
                >
                  super admin
                </span>
              )}
              <span
                className="eyebrow"
                style={{ color: STATUS_COLOR[u.status], letterSpacing: "0.08em" }}
              >
                {u.status}
              </span>
              {u.email && (
                <span className="text-[11px] text-[var(--color-t3)]">
                  {u.email}
                </span>
              )}
              <span className="tnum text-[11px] text-[var(--color-t3)]">
                {new Date(u.createdAt).toLocaleDateString()}
              </span>

              <div className="ml-auto flex items-center gap-1.5">
                {u.status === "pending" && (
                  <>
                    <button
                      onClick={() => patch(u.id, { status: "approved" })}
                      className="btn-ghost rounded-[5px] px-2.5 py-1 text-[11.5px]"
                      style={{ color: "var(--color-jade)" }}
                    >
                      Approve
                    </button>
                    <button
                      onClick={() => patch(u.id, { status: "rejected" })}
                      className="btn-ghost rounded-[5px] px-2.5 py-1 text-[11.5px]"
                      style={{ color: "var(--color-coral)" }}
                    >
                      Reject
                    </button>
                  </>
                )}
                {u.status === "approved" && !isSelf && (
                  <button
                    onClick={() =>
                      patch(u.id, {
                        role: u.role === "super_admin" ? "user" : "super_admin",
                      })
                    }
                    className="btn-ghost rounded-[5px] px-2.5 py-1 text-[11.5px] text-[var(--color-t2)]"
                  >
                    {u.role === "super_admin" ? "Make user" : "Make admin"}
                  </button>
                )}
                {u.status === "rejected" && (
                  <button
                    onClick={() => patch(u.id, { status: "approved" })}
                    className="btn-ghost rounded-[5px] px-2.5 py-1 text-[11.5px]"
                    style={{ color: "var(--color-jade)" }}
                  >
                    Re-approve
                  </button>
                )}
                <button
                  onClick={() => remove(u)}
                  disabled={isSelf}
                  title={isSelf ? "নিজের account এখান থেকে মোছা যায় না" : "Remove"}
                  className="btn-ghost rounded-[5px] px-2.5 py-1 text-[11.5px] disabled:opacity-30"
                  style={{ color: isSelf ? undefined : "var(--color-coral)" }}
                >
                  Remove
                </button>
              </div>
            </div>
          );
        })}
        {users.length === 0 && (
          <p className="text-[12px] text-[var(--color-t3)]">
            এখনো কোনো user নেই।
          </p>
        )}
      </div>

      <form
        onSubmit={add}
        className="flex flex-col gap-3 border-t border-[var(--color-line)] pt-4"
      >
        <p className="eyebrow">Add user (approved)</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] text-[var(--color-t3)]">Username</span>
            <input
              className="field"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="3–32 chars"
              autoComplete="off"
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] text-[var(--color-t3)]">Email</span>
            <input
              className="field"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="optional"
              autoComplete="off"
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] text-[var(--color-t3)]">Password</span>
            <input
              className="field"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="min 8 characters"
              autoComplete="new-password"
            />
          </label>
        </div>

        {error && (
          <p className="text-[12px]" style={{ color: "var(--color-coral)" }}>
            {error}
          </p>
        )}
        {notice && (
          <p className="text-[12px]" style={{ color: "var(--color-jade)" }}>
            {notice}
          </p>
        )}

        <button
          type="submit"
          disabled={busy || !username || !password}
          className="btn-ghost self-start rounded-[6px] px-3.5 py-1.5 text-[12px] disabled:opacity-40"
        >
          {busy ? "Creating…" : "+ Create user"}
        </button>
      </form>
    </div>
  );
}
