"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { GoogleButton } from "@/components/GoogleButton";

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Surface messages passed back by the Google callback.
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get("pending"))
      setNotice(
        "Account তৈরি হয়েছে — super admin approve করলে login করতে পারবেন।",
      );
    else if (p.get("error") === "google")
      setError("Google sign-in ব্যর্থ হয়েছে — আবার চেষ্টা করুন।");
    else if (p.get("error") === "email")
      setError("Google account-এর email verified নয়।");
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Login ব্যর্থ হয়েছে।");
      // Full navigation so the layout re-renders server-side with the session.
      // Honour ?next= (e.g. the OAuth /oauth/authorize flow), but only same-site
      // relative paths — never an absolute URL (open-redirect guard).
      const next = new URLSearchParams(window.location.search).get("next");
      window.location.href =
        next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
    } catch (err) {
      setError(err instanceof Error ? err.message : "অজানা error");
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-[calc(100vh-4rem)] items-center justify-center px-6">
      <div className="glass edge-lit w-full max-w-[380px] px-7 py-8">
        <div className="mb-6 flex items-baseline gap-2">
          <span className="callsign grad-text text-[15px]">BRANDPILOT</span>
          <span className="callsign text-[12px] text-[var(--color-brass)] opacity-70">
            AI
          </span>
        </div>
        <h1 className="text-[19px] font-medium tracking-[-0.02em] text-[var(--color-t1)]">
          Sign in
        </h1>
        <p className="mt-1 text-[12.5px] text-[var(--color-t3)]">
          Dashboard-এ ঢুকতে আপনার account দিয়ে login করুন।
        </p>

        <form onSubmit={submit} className="mt-6 flex flex-col gap-3.5">
          <label className="flex flex-col gap-1.5">
            <span className="eyebrow">Username</span>
            <input
              className="field"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              autoFocus
              required
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="eyebrow">Password</span>
            <input
              className="field"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
          </label>

          {error && (
            <p
              className="rounded-[5px] border px-3 py-2 text-[12px]"
              style={{
                borderColor: "color-mix(in srgb, var(--color-coral) 35%, transparent)",
                background: "color-mix(in srgb, var(--color-coral) 8%, transparent)",
                color: "var(--color-coral)",
              }}
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="btn-brass mt-1 rounded-[8px] px-5 py-2.5 text-[13px] font-semibold disabled:opacity-40"
          >
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>

        {notice && (
          <p
            className="mt-4 rounded-[5px] border px-3 py-2 text-[12px]"
            style={{
              borderColor: "color-mix(in srgb, var(--color-jade) 35%, transparent)",
              background: "color-mix(in srgb, var(--color-jade) 8%, transparent)",
              color: "var(--color-jade)",
            }}
          >
            {notice}
          </p>
        )}

        <div className="my-5 flex items-center gap-3">
          <span className="h-px flex-1 bg-[var(--color-line)]" />
          <span className="text-[11px] text-[var(--color-t3)]">or</span>
          <span className="h-px flex-1 bg-[var(--color-line)]" />
        </div>
        <GoogleButton label="Sign in with Google" />

        <p className="mt-5 text-[11px] leading-relaxed text-[var(--color-t3)]">
          নতুন?{" "}
          <Link
            href="/signup"
            className="text-[var(--color-brass)] underline underline-offset-[3px]"
          >
            Account তৈরি করুন
          </Link>{" "}
          — super admin approve করলে login করতে পারবেন।
        </p>
      </div>
    </div>
  );
}
