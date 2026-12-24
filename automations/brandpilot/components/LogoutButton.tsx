"use client";

import { useState } from "react";

export function LogoutButton({ username }: { username: string }) {
  const [busy, setBusy] = useState(false);

  const logout = async () => {
    setBusy(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      window.location.href = "/login";
    }
  };

  return (
    <div className="flex items-center gap-2.5">
      <span className="eyebrow" title="Signed in">
        {username}
      </span>
      <button
        onClick={logout}
        disabled={busy}
        className="btn-ghost rounded-[6px] px-2.5 py-1 text-[11.5px] disabled:opacity-50"
      >
        {busy ? "…" : "Sign out"}
      </button>
    </div>
  );
}
