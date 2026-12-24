import { NextResponse } from "next/server";
import {
  findUser,
  verifyPassword,
  signSession,
  SESSION_COOKIE,
  SESSION_MAX_AGE,
} from "@/lib/auth";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const { username, password } = (await request.json().catch(() => ({}))) as {
    username?: string;
    password?: string;
  };

  if (!username || !password) {
    return NextResponse.json(
      { error: "Username আর password দুটোই দিন।" },
      { status: 400 },
    );
  }

  let user;
  try {
    user = await findUser(username);
  } catch (err) {
    // A misconfigured or unreachable database should read clearly, not as a
    // mysterious 500 — this is the first thing to check on a fresh deploy.
    console.error("Login DB error:", err);
    return NextResponse.json(
      { error: "Database-এ পৌঁছানো যাচ্ছে না। DATABASE_URL ঠিক আছে ও DB চালু কিনা দেখুন।" },
      { status: 503 },
    );
  }

  // Same generic message whether the user is missing or the password is wrong —
  // don't reveal which usernames exist.
  if (!user || !verifyPassword(password, user.salt, user.passwordHash)) {
    return NextResponse.json({ error: "ভুল username বা password।" }, { status: 401 });
  }

  // Approval gate — a pending or rejected account authenticates but cannot enter.
  if (user.status !== "approved") {
    const msg =
      user.status === "pending"
        ? "আপনার account এখনো approve হয়নি — super admin approve করলে login করতে পারবেন।"
        : "এই account-এ login বন্ধ করা হয়েছে।";
    return NextResponse.json({ error: msg }, { status: 403 });
  }

  const token = signSession({ id: user.id, username: user.username });
  const res = NextResponse.json({ ok: true, username: user.username });
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
  return res;
}
