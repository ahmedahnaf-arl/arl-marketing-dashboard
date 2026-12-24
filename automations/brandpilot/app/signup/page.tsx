"use client";

import Link from "next/link";
import { useState } from "react";
import { GoogleButton } from "@/components/GoogleButton";

export default function SignupPage() {
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [company, setCompany] = useState(""); // honeypot — humans leave it empty
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username, email, password, company }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Signup ব্যর্থ হয়েছে।");
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "অজানা error");
    } finally {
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

        {done ? (
          <>
            <h1 className="text-[19px] font-medium tracking-[-0.02em] text-[var(--color-t1)]">
              Account তৈরি হয়েছে
            </h1>
            <p className="mt-2 text-[12.5px] leading-relaxed text-[var(--color-t2)]">
              আপনার account এখন <b>approval-এর অপেক্ষায়</b>। Super admin approve
              করলে আপনি username ও password দিয়ে login করতে পারবেন।
            </p>
            <Link
              href="/login"
              className="btn-brass mt-6 inline-block rounded-[8px] px-5 py-2.5 text-[13px] font-semibold"
            >
              Login page-এ যান
            </Link>
          </>
        ) : (
          <>
            <h1 className="text-[19px] font-medium tracking-[-0.02em] text-[var(--color-t1)]">
              Create account
            </h1>
            <p className="mt-1 text-[12.5px] text-[var(--color-t3)]">
              Signup করুন — super admin approve করলে login করতে পারবেন।
            </p>

            <form onSubmit={submit} className="mt-6 flex flex-col gap-3.5">
              {/* Honeypot: hidden from humans, tempting to bots. */}
              <input
                type="text"
                name="company"
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                tabIndex={-1}
                autoComplete="off"
                aria-hidden="true"
                style={{
                  position: "absolute",
                  left: "-9999px",
                  width: "1px",
                  height: "1px",
                  opacity: 0,
                }}
              />
              <label className="flex flex-col gap-1.5">
                <span className="eyebrow">Username</span>
                <input
                  className="field"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="3–32 chars · a-z 0-9 . _ -"
                  autoComplete="username"
                  autoFocus
                  required
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="eyebrow">Email</span>
                <input
                  className="field"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  autoComplete="email"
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
                  placeholder="min 8 characters"
                  autoComplete="new-password"
                  required
                />
              </label>

              {error && (
                <p
                  className="rounded-[5px] border px-3 py-2 text-[12px]"
                  style={{
                    borderColor:
                      "color-mix(in srgb, var(--color-coral) 35%, transparent)",
                    background:
                      "color-mix(in srgb, var(--color-coral) 8%, transparent)",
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
                {busy ? "Creating…" : "Create account"}
              </button>
            </form>

            <div className="my-5 flex items-center gap-3">
              <span className="h-px flex-1 bg-[var(--color-line)]" />
              <span className="text-[11px] text-[var(--color-t3)]">or</span>
              <span className="h-px flex-1 bg-[var(--color-line)]" />
            </div>
            <GoogleButton label="Sign up with Google" />

            <p className="mt-5 text-[11px] text-[var(--color-t3)]">
              Account আছে?{" "}
              <Link
                href="/login"
                className="text-[var(--color-brass)] underline underline-offset-[3px]"
              >
                Login করুন
              </Link>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
