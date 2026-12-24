import crypto from "node:crypto";
import { cookies } from "next/headers";
import { query } from "./db";

/**
 * Authentication backed by PostgreSQL. Users live in the `users` table with
 * scrypt-hashed passwords; the session is an HMAC-signed cookie, so there is no
 * server-side session store to keep.
 *
 * Accounts are created only from the backend (the Settings > Users panel or
 * scripts/create-user.mjs) — there is no signup route.
 */

export const SESSION_COOKIE = "bp_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

export type UserRole = "super_admin" | "user";
export type UserStatus = "pending" | "approved" | "rejected";

export interface StoredUser {
  id: string;
  username: string;
  salt: string;
  passwordHash: string;
  role: UserRole;
  status: UserStatus;
  email: string | null;
  googleId: string | null;
  createdAt: string;
}

export interface SessionUser {
  id: string;
  username: string;
}

// --- password hashing (same scrypt format as scripts/create-user.mjs) ---

export function hashPassword(
  password: string,
  salt = crypto.randomBytes(16).toString("hex"),
): { salt: string; passwordHash: string } {
  const passwordHash = crypto.scryptSync(password, salt, 64).toString("hex");
  return { salt, passwordHash };
}

export function verifyPassword(
  password: string,
  salt: string,
  expectedHex: string,
): boolean {
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, "hex");
  return (
    actual.length === expected.length &&
    crypto.timingSafeEqual(actual, expected)
  );
}

// --- user store ---

interface UserRow {
  id: string;
  username: string;
  salt: string;
  password_hash: string;
  role: UserRole;
  status: UserStatus;
  email: string | null;
  google_id: string | null;
  created_at: Date;
}

const USER_COLS =
  "id, username, salt, password_hash, role, status, email, google_id, created_at";

const toStoredUser = (r: UserRow): StoredUser => ({
  id: r.id,
  username: r.username,
  salt: r.salt,
  passwordHash: r.password_hash,
  role: r.role,
  status: r.status,
  email: r.email,
  googleId: r.google_id,
  createdAt: r.created_at.toISOString(),
});

export async function readUsers(): Promise<StoredUser[]> {
  try {
    const res = await query<UserRow>(
      `SELECT ${USER_COLS} FROM users ORDER BY created_at`,
    );
    return res.rows.map(toStoredUser);
  } catch {
    return [];
  }
}

export async function findUser(username: string): Promise<StoredUser | null> {
  const res = await query<UserRow>(
    `SELECT ${USER_COLS} FROM users WHERE lower(username) = lower($1)`,
    [username.trim()],
  );
  return res.rows[0] ? toStoredUser(res.rows[0]) : null;
}

export async function findUserById(id: string): Promise<StoredUser | null> {
  const res = await query<UserRow>(
    `SELECT ${USER_COLS} FROM users WHERE id = $1`,
    [id],
  );
  return res.rows[0] ? toStoredUser(res.rows[0]) : null;
}

export async function findUserByGoogleId(
  googleId: string,
): Promise<StoredUser | null> {
  const res = await query<UserRow>(
    `SELECT ${USER_COLS} FROM users WHERE google_id = $1`,
    [googleId],
  );
  return res.rows[0] ? toStoredUser(res.rows[0]) : null;
}

export async function findUserByEmail(
  email: string,
): Promise<StoredUser | null> {
  const res = await query<UserRow>(
    `SELECT ${USER_COLS} FROM users WHERE lower(email) = lower($1)`,
    [email],
  );
  return res.rows[0] ? toStoredUser(res.rows[0]) : null;
}

/** A safe, unique username derived from a Google email/name. */
async function uniqueUsername(base: string): Promise<string> {
  let name =
    base.toLowerCase().replace(/[^a-z0-9._-]/g, "").slice(0, 28) || "user";
  if (name.length < 3) name = `user_${name}`;
  let candidate = name;
  for (let i = 1; await findUser(candidate); i++) {
    candidate = `${name}${i}`.slice(0, 32);
  }
  return candidate;
}

/**
 * Find or create the BrandPilot user behind a Google identity. Matches on
 * google_id, then links to an existing account by email; otherwise creates a new
 * account as `pending` — like any public signup, it still needs admin approval.
 */
export async function upsertGoogleUser(profile: {
  googleId: string;
  email: string;
  name?: string;
}): Promise<StoredUser> {
  const byGoogle = await findUserByGoogleId(profile.googleId);
  if (byGoogle) return byGoogle;

  const byEmail = await findUserByEmail(profile.email);
  if (byEmail) {
    await query("UPDATE users SET google_id = $2 WHERE id = $1", [
      byEmail.id,
      profile.googleId,
    ]);
    return { ...byEmail, googleId: profile.googleId };
  }

  const id = "usr_" + crypto.randomBytes(6).toString("hex");
  const username = await uniqueUsername(
    profile.name || profile.email.split("@")[0],
  );
  await query(
    `INSERT INTO users (id, username, salt, password_hash, role, status, email, google_id)
       VALUES ($1, $2, '', '', 'user', 'pending', $3, $4)`,
    [id, username, profile.email, profile.googleId],
  );
  return (await findUserById(id))!;
}

/** The current session's full DB record (role/status), or null. Server-only. */
export async function getCurrentFullUser(): Promise<StoredUser | null> {
  const session = await getCurrentUser();
  return session ? findUserById(session.id) : null;
}

export async function isSuperAdmin(): Promise<boolean> {
  const user = await getCurrentFullUser();
  return user?.role === "super_admin";
}

/** Public shape — never exposes salt or the password hash. */
export interface PublicUser {
  id: string;
  username: string;
  role: UserRole;
  status: UserStatus;
  email: string | null;
  createdAt: string;
}

export async function listPublicUsers(): Promise<PublicUser[]> {
  const res = await query<UserRow>(
    `SELECT ${USER_COLS} FROM users ORDER BY created_at`,
  );
  return res.rows.map((r) => ({
    id: r.id,
    username: r.username,
    role: r.role,
    status: r.status,
    email: r.email,
    createdAt: r.created_at.toISOString(),
  }));
}

/** Approve / reject / suspend an account. */
export async function setUserStatus(
  id: string,
  status: UserStatus,
): Promise<boolean> {
  const res = await query("UPDATE users SET status = $2 WHERE id = $1", [
    id,
    status,
  ]);
  return (res.rowCount ?? 0) > 0;
}

export async function setUserRole(id: string, role: UserRole): Promise<boolean> {
  const res = await query("UPDATE users SET role = $2 WHERE id = $1", [id, role]);
  return (res.rowCount ?? 0) > 0;
}

export async function countSuperAdmins(): Promise<number> {
  const res = await query<{ n: string }>(
    "SELECT count(*)::int AS n FROM users WHERE role = 'super_admin'",
  );
  return Number(res.rows[0]?.n ?? 0);
}

export type CreateUserResult =
  | { ok: true; user: PublicUser }
  | { ok: false; error: string };

export interface CreateUserOptions {
  email?: string;
  /** Admin-created accounts default to approved; public signups pass "pending". */
  status?: UserStatus;
  role?: UserRole;
}

/** Shared by the Settings admin panel, the CLI, and the public signup route. */
export async function createUser(
  username: string,
  password: string,
  opts: CreateUserOptions = {},
): Promise<CreateUserResult> {
  const name = username.trim();
  if (!/^[a-zA-Z0-9._-]{3,32}$/.test(name)) {
    return {
      ok: false,
      error: "Username: 3–32 অক্ষর, শুধু অক্ষর/সংখ্যা ও . _ - চলবে।",
    };
  }
  if (password.length < 8) {
    return { ok: false, error: "Password অন্তত ৮ অক্ষরের হতে হবে।" };
  }
  const email = opts.email?.trim() || null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: "সঠিক email দিন।" };
  }

  if (await findUser(name)) {
    return { ok: false, error: `"${name}" নামে user ইতিমধ্যে আছে।` };
  }

  const status: UserStatus = opts.status ?? "approved";
  const role: UserRole = opts.role ?? "user";
  const { salt, passwordHash } = hashPassword(password);
  const id = "usr_" + crypto.randomBytes(6).toString("hex");
  try {
    const res = await query<{ created_at: Date }>(
      `INSERT INTO users (id, username, salt, password_hash, role, status, email)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING created_at`,
      [id, name, salt, passwordHash, role, status, email],
    );
    return {
      ok: true,
      user: {
        id,
        username: name,
        role,
        status,
        email,
        createdAt: res.rows[0].created_at.toISOString(),
      },
    };
  } catch (err) {
    // The unique index catches a race between the check above and the insert.
    if ((err as { code?: string })?.code === "23505") {
      return { ok: false, error: `"${name}" নামে user ইতিমধ্যে আছে।` };
    }
    throw err;
  }
}

export async function deleteUser(id: string): Promise<boolean> {
  const res = await query("DELETE FROM users WHERE id = $1", [id]);
  return (res.rowCount ?? 0) > 0;
}

// --- session token: base64url(payload) + "." + hmac-sha256-hex ---

function authSecret(): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret) {
    throw new Error(
      "AUTH_SECRET is not set — authentication cannot work. Add it to .env.local.",
    );
  }
  return secret;
}

export function signSession(user: SessionUser): string {
  const payload = {
    sub: user.id,
    name: user.username,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto
    .createHmac("sha256", authSecret())
    .update(payloadB64)
    .digest("hex");
  return `${payloadB64}.${sig}`;
}

export function verifySessionToken(token: string): SessionUser | null {
  const [payloadB64, sig] = token.split(".");
  if (!payloadB64 || !sig) return null;

  const expected = crypto
    .createHmac("sha256", authSecret())
    .update(payloadB64)
    .digest("hex");
  if (
    sig.length !== expected.length ||
    !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))
  ) {
    return null;
  }

  try {
    const payload = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf8"),
    ) as { sub?: string; name?: string; exp?: number };
    if (typeof payload.exp !== "number" || payload.exp < Date.now() / 1000) {
      return null;
    }
    if (!payload.sub || !payload.name) return null;
    return { id: payload.sub, username: payload.name };
  } catch {
    return null;
  }
}

/** The logged-in user for the current request, or null. Server-side only. */
export async function getCurrentUser(): Promise<SessionUser | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  try {
    return verifySessionToken(token);
  } catch {
    return null;
  }
}

export const SESSION_MAX_AGE = SESSION_TTL_SECONDS;
