import { NextResponse } from "next/server";
import { createUser } from "@/lib/auth";

export const runtime = "nodejs";

/**
 * Public self-signup. Anyone may create an account, but it starts as `pending`
 * and cannot log in until a super admin approves it. Reachable without a session
 * (middleware allowlists /api/auth/*).
 *
 * Spam guards: a hidden honeypot field and a best-effort in-memory per-IP rate
 * limit. Neither is bulletproof across replicas — the admin-approval gate is the
 * real defence — but together they blunt casual bot signups.
 */
const RATE_WINDOW_MS = 60 * 60 * 1000;
const RATE_MAX = 5;
const hits = new Map<string, number[]>();

function rateLimited(ip: string): boolean {
  const now = Date.now();
  if (hits.size > 5000) hits.clear(); // crude cap so the map can't grow forever
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  recent.push(now);
  hits.set(ip, recent);
  return recent.length > RATE_MAX;
}

const PENDING_OK = {
  ok: true,
  pending: true,
  message: "Account তৈরি হয়েছে — super admin approve করলে login করতে পারবেন।",
};

export async function POST(request: Request) {
  const { username, password, email, company } = (await request
    .json()
    .catch(() => ({}))) as {
    username?: string;
    password?: string;
    email?: string;
    company?: string; // honeypot — must stay empty
  };

  // A filled honeypot means a bot. Return the same success shape so it learns
  // nothing, but create no account.
  if (company && company.trim()) {
    return NextResponse.json(PENDING_OK);
  }

  if (!username || !password) {
    return NextResponse.json(
      { error: "Username আর password দুটোই দিন।" },
      { status: 400 },
    );
  }

  const ip =
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown";
  if (rateLimited(ip)) {
    return NextResponse.json(
      { error: "অনেক বেশি চেষ্টা — একটু পরে আবার করুন।" },
      { status: 429 },
    );
  }

  const result = await createUser(username, password, {
    email,
    status: "pending",
    role: "user",
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }

  return NextResponse.json(PENDING_OK);
}
