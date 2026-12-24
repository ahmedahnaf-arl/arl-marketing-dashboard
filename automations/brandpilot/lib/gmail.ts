import crypto from "node:crypto";
import {
  exchangeGoogleCode,
  googleAuthUrl,
  refreshGoogleAccessToken,
  type OAuthClient,
} from "./google-oauth";
import type { AppConfig } from "./types";

/**
 * Sends email through the connected Gmail account (Gmail API, gmail.send scope)
 * — used for the daily publishing report. The OAuth client is the dedicated
 * Gmail one from Settings, or the Analytics client when that is left blank.
 */

export const GMAIL_SCOPES = [
  "https://www.googleapis.com/auth/gmail.send",
  "openid",
  "email",
];

export function gmailClient(config: AppConfig): OAuthClient {
  if (config.gmailClientId) {
    return { clientId: config.gmailClientId, clientSecret: config.gmailClientSecret ?? "" };
  }
  return {
    clientId: config.googleClientId || process.env.GOOGLE_CLIENT_ID || "",
    clientSecret: config.googleClientSecret || process.env.GOOGLE_CLIENT_SECRET || "",
  };
}

export function gmailConfigured(config: AppConfig): boolean {
  const c = gmailClient(config);
  return Boolean(c.clientId && c.clientSecret);
}

export function gmailAuthUrl(config: AppConfig, redirectUri: string, state: string): string {
  return googleAuthUrl(gmailClient(config), redirectUri, state, GMAIL_SCOPES);
}

export function exchangeGmailCode(config: AppConfig, code: string, redirectUri: string) {
  return exchangeGoogleCode(gmailClient(config), code, redirectUri);
}

/** RFC 2047 encoding so non-ASCII subjects/names survive. */
function encodeHeader(value: string): string {
  return /^[\x20-\x7e]*$/.test(value)
    ? value
    : `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

function base64Lines(text: string): string {
  return (Buffer.from(text, "utf8").toString("base64").match(/.{1,76}/g) ?? []).join("\r\n");
}

export interface OutgoingEmail {
  to: string[];
  subject: string;
  html: string;
  text: string;
  fromName?: string;
}

export async function sendGmail(
  config: AppConfig,
  email: OutgoingEmail,
): Promise<{ id: string }> {
  const refreshToken = config.gmail?.refreshToken;
  if (!refreshToken) throw new Error("Gmail is not connected.");
  if (!email.to.length) throw new Error("No recipients.");

  const accessToken = await refreshGoogleAccessToken(gmailClient(config), refreshToken);
  const boundary = `bp_${crypto.randomBytes(12).toString("hex")}`;
  const from = config.gmail?.email
    ? `${encodeHeader(email.fromName ?? "BrandPilot AI")} <${config.gmail.email}>`
    : undefined;

  const mime = [
    ...(from ? [`From: ${from}`] : []),
    `To: ${email.to.join(", ")}`,
    `Subject: ${encodeHeader(email.subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(email.text),
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(email.html),
    `--${boundary}--`,
    "",
  ].join("\r\n");

  const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: {
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ raw: Buffer.from(mime, "utf8").toString("base64url") }),
  });
  if (!res.ok) {
    const body = (await res.text()).slice(0, 300);
    const hint =
      res.status === 403
        ? " — enable the Gmail API in Google Cloud and reconnect Gmail (needs the gmail.send permission)."
        : "";
    throw new Error(`Gmail send failed: ${res.status} ${body}${hint}`);
  }
  const data = (await res.json()) as { id?: string };
  return { id: data.id ?? "" };
}
