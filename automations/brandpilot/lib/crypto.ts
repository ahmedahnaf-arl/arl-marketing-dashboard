import crypto from "node:crypto";

/**
 * Symmetric encryption for secrets at rest (per-user API keys, WordPress
 * application passwords, headless tokens). Values are AES-256-GCM encrypted
 * before they touch the database and decrypted on read, so a database dump never
 * exposes usable credentials.
 *
 * The key comes from ENCRYPTION_KEY (32 bytes, hex or base64) if set, otherwise
 * it is derived from AUTH_SECRET — which must already stay stable in production.
 * Rotating either makes previously stored secrets unreadable (they read back as
 * empty and must be re-entered), never a crash.
 */

const PREFIX = "enc:v1:";

let cachedKey: Buffer | null = null;

function encryptionKey(): Buffer {
  if (cachedKey) return cachedKey;
  const explicit = process.env.ENCRYPTION_KEY;
  if (explicit) {
    if (/^[0-9a-fA-F]{64}$/.test(explicit)) {
      cachedKey = Buffer.from(explicit, "hex");
      return cachedKey;
    }
    const decoded = Buffer.from(explicit, "base64");
    if (decoded.length === 32) {
      cachedKey = decoded;
      return cachedKey;
    }
    throw new Error("ENCRYPTION_KEY must be 32 bytes (hex or base64).");
  }
  const secret = process.env.AUTH_SECRET;
  if (!secret) {
    throw new Error(
      "AUTH_SECRET (or ENCRYPTION_KEY) is required to encrypt stored secrets.",
    );
  }
  cachedKey = crypto.scryptSync(secret, "brandpilot-config-enc-v1", 32);
  return cachedKey;
}

/** Encrypt a secret. Empty string stays empty (an unset key is not a secret). */
export function encryptSecret(plain: string): string {
  if (!plain) return "";
  if (plain.startsWith(PREFIX)) return plain; // already encrypted
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([
    cipher.update(plain, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return (
    PREFIX +
    [iv, tag, ciphertext].map((b) => b.toString("base64")).join(":")
  );
}

/** Decrypt a value. Legacy plaintext (no prefix) passes through unchanged. */
export function decryptSecret(value: string): string {
  if (!value) return "";
  if (!value.startsWith(PREFIX)) return value; // plaintext written before encryption
  try {
    const [ivB64, tagB64, ctB64] = value.slice(PREFIX.length).split(":");
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      encryptionKey(),
      Buffer.from(ivB64, "base64"),
    );
    decipher.setAuthTag(Buffer.from(tagB64, "base64"));
    return Buffer.concat([
      decipher.update(Buffer.from(ctB64, "base64")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    // Wrong key or corrupt value — treat as unset rather than crashing the app.
    return "";
  }
}
