#!/usr/bin/env node
/**
 * One-time import of the old file store into PostgreSQL.
 *
 *   DATABASE_URL=postgres://... node scripts/migrate-to-postgres.mjs
 *
 * Reads data/config.json, data/users.json and data/runs/*.json and upserts them
 * into the app_config, users and runs tables. Idempotent — safe to re-run.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import pg from "pg";

const DATA_DIR = path.join(process.cwd(), "data");

function sslConfig(cs) {
  if (process.env.DATABASE_SSL === "disable") return false;
  if (/@(localhost|127\.0\.0\.1)[:/]/.test(cs)) return false;
  return { rejectUnauthorized: false };
}

async function readJson(file) {
  const text = await fs.readFile(file, "utf8");
  return JSON.parse(text.replace(/^﻿/, ""));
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
    CREATE TABLE IF NOT EXISTS app_config (id text PRIMARY KEY, data jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE IF NOT EXISTS users (id text PRIMARY KEY, username text NOT NULL, salt text NOT NULL, password_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
    CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_idx ON users (lower(username));
    CREATE TABLE IF NOT EXISTS runs (id text PRIMARY KEY, created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL, status text NOT NULL, data jsonb NOT NULL);
    CREATE INDEX IF NOT EXISTS runs_created_at_idx ON runs (created_at DESC);
  `);

  // --- config ---
  try {
    const config = await readJson(path.join(DATA_DIR, "config.json"));
    await client.query(
      `INSERT INTO app_config (id, data, updated_at) VALUES ('singleton', $1::jsonb, now())
       ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
      [JSON.stringify(config)],
    );
    console.log("✓ config imported");
  } catch {
    console.log("· no config.json — skipped");
  }

  // --- users ---
  try {
    const users = await readJson(path.join(DATA_DIR, "users.json"));
    let n = 0;
    for (const u of Array.isArray(users) ? users : []) {
      const res = await client.query(
        `INSERT INTO users (id, username, salt, password_hash, created_at)
           VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (id) DO NOTHING`,
        [u.id, u.username, u.salt, u.passwordHash, u.createdAt ?? new Date().toISOString()],
      );
      n += res.rowCount ?? 0;
    }
    console.log(`✓ ${n} user(s) imported`);
  } catch {
    console.log("· no users.json — skipped");
  }

  // --- runs ---
  try {
    const dir = path.join(DATA_DIR, "runs");
    const files = (await fs.readdir(dir)).filter((f) => f.endsWith(".json"));
    let n = 0;
    for (const f of files) {
      try {
        const run = await readJson(path.join(dir, f));
        await client.query(
          `INSERT INTO runs (id, created_at, updated_at, status, data)
             VALUES ($1, $2, $3, $4, $5::jsonb)
           ON CONFLICT (id) DO UPDATE SET
             created_at = EXCLUDED.created_at, updated_at = EXCLUDED.updated_at,
             status = EXCLUDED.status, data = EXCLUDED.data`,
          [run.id, run.createdAt, run.updatedAt ?? run.createdAt, run.status, JSON.stringify(run)],
        );
        n++;
      } catch (e) {
        console.warn(`  ! skipped run ${f}: ${e.message}`);
      }
    }
    console.log(`✓ ${n} run(s) imported`);
  } catch {
    console.log("· no runs/ — skipped");
  }

  console.log("\nDone.");
} finally {
  await client.end();
}
