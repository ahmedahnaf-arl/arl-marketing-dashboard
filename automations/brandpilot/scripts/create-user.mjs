#!/usr/bin/env node
/**
 * Create a login user from the backend, in PostgreSQL. No signup UI by design.
 *
 *   DATABASE_URL=postgres://... node scripts/create-user.mjs <username> <password>
 *
 * Inside the k8s pod DATABASE_URL is already in the environment, so:
 *   kubectl exec -it <pod> -- node scripts/create-user.mjs <username> <password>
 *
 * The scrypt hash format MUST match lib/auth.ts (scrypt, 64-byte key, 16-byte
 * hex salt) or logins will fail.
 */
import crypto from "node:crypto";
import pg from "pg";

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const passwordHash = crypto.scryptSync(password, salt, 64).toString("hex");
  return { salt, passwordHash };
}

function sslConfig(connectionString) {
  if (process.env.DATABASE_SSL === "disable") return false;
  if (/@(localhost|127\.0\.0\.1)[:/]/.test(connectionString)) return false;
  return { rejectUnauthorized: false };
}

const [, , username, password] = process.argv;

if (!username || !password) {
  console.error("Usage: node scripts/create-user.mjs <username> <password>");
  process.exit(1);
}
if (password.length < 8) {
  console.error("Password must be at least 8 characters.");
  process.exit(1);
}
if (!/^[a-zA-Z0-9._-]{3,32}$/.test(username)) {
  console.error("Username must be 3–32 chars: letters, numbers, . _ -");
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is not set.");
  process.exit(1);
}

const client = new pg.Client({
  connectionString: process.env.DATABASE_URL,
  ssl: sslConfig(process.env.DATABASE_URL),
});

await client.connect();
try {
  await client.query(`
    CREATE TABLE IF NOT EXISTS users (
      id text PRIMARY KEY,
      username text NOT NULL,
      salt text NOT NULL,
      password_hash text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_idx ON users (lower(username));
  `);

  const existing = await client.query(
    "SELECT 1 FROM users WHERE lower(username) = lower($1)",
    [username],
  );
  if (existing.rowCount > 0) {
    console.error(`User "${username}" already exists.`);
    process.exit(1);
  }

  const { salt, passwordHash } = hashPassword(password);
  await client.query(
    "INSERT INTO users (id, username, salt, password_hash) VALUES ($1, $2, $3, $4)",
    ["usr_" + crypto.randomBytes(6).toString("hex"), username, salt, passwordHash],
  );
  console.log(`✅ Created user "${username}". They can now sign in at /login.`);
} finally {
  await client.end();
}
