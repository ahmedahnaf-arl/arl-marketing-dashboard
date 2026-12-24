import { listPublishedPosts, logActivity, type PublishedEntry } from "./activity";
import { query } from "./db";
import { sendGmail } from "./gmail";
import { getConfig } from "./store";
import {
  addDays,
  dayRange,
  localMinutes,
  localYmd,
  ymdString,
  type Ymd,
} from "./timezone";
import type { AppConfig } from "./types";

/**
 * The daily publishing report: every morning (default 09:00, Asia/Dhaka) each
 * user with the report enabled gets one email listing the blogs published the
 * previous day — how many, on which websites, and each live link.
 *
 * Driven by the scheduler tick. The email_digests primary key is the send lock,
 * so a day is sent once even with several ticks or replicas; a failed send is
 * retried up to 3 times, 30 minutes apart.
 */

const DEFAULT_TZ = "Asia/Dhaka";
const DEFAULT_TIME = "09:00";
const MAX_ATTEMPTS = 3;

export interface DigestSite {
  siteId: string;
  label: string;
  host: string;
  posts: PublishedEntry[];
}

export interface Digest {
  day: Ymd;
  timezone: string;
  posts: PublishedEntry[];
  sites: DigestSite[];
}

function digestTimezone(config: AppConfig): string {
  return config.emailDigest?.timezone || DEFAULT_TZ;
}

export function digestRecipients(config: AppConfig): string[] {
  const list = config.emailDigest?.recipients?.filter(Boolean) ?? [];
  if (list.length) return list;
  return config.gmail?.email ? [config.gmail.email] : [];
}

function hostOf(link: string): string {
  try {
    return new URL(link).host.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export async function buildDigest(
  ownerId: string,
  config: AppConfig,
  day: Ymd,
): Promise<Digest> {
  const timezone = digestTimezone(config);
  const { from, to } = dayRange(day, timezone);
  const posts = (await listPublishedPosts(ownerId, { from, to, limit: 500 })).reverse();

  const bySite = new Map<string, DigestSite>();
  for (const post of posts) {
    const key = post.siteId || hostOf(post.link);
    const site = bySite.get(key) ?? {
      siteId: key,
      label: post.siteLabel || hostOf(post.link),
      host: hostOf(post.link),
      posts: [],
    };
    site.posts.push(post);
    bySite.set(key, site);
  }
  const sites = [...bySite.values()].sort((a, b) => b.posts.length - a.posts.length);
  return { day, timezone, posts, sites };
}

/* ── Rendering ───────────────────────────────────────────────────── */

const esc = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

function dayLabel(day: Ymd, style: "long" | "short"): string {
  const date = new Date(Date.UTC(day.y, day.m - 1, day.d, 12));
  return date.toLocaleDateString("en-GB", {
    timeZone: "UTC",
    ...(style === "long"
      ? { weekday: "long", day: "numeric", month: "long", year: "numeric" }
      : { day: "numeric", month: "short", year: "numeric" }),
  });
}

function timeLabel(iso: string, tz: string): string {
  return new Date(iso).toLocaleTimeString("en-US", {
    timeZone: tz,
    hour: "numeric",
    minute: "2-digit",
  });
}

const C = {
  page: "#eef0f3",
  ink: "#12151a",
  card: "#ffffff",
  line: "#e3e6eb",
  t1: "#12151a",
  t2: "#4b5360",
  t3: "#8a919c",
  brass: "#e0ad55",
  brassDeep: "#b9822a",
  jade: "#1f9d6b",
  jadeBg: "#e6f6ef",
};

const FONT =
  "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif";

export function renderDigestEmail(
  digest: Digest,
  opts: { appUrl?: string; recipients: string[]; test?: boolean },
): { subject: string; html: string; text: string } {
  const n = digest.posts.length;
  const siteCount = digest.sites.length;
  const long = dayLabel(digest.day, "long");
  const short = dayLabel(digest.day, "short");
  const subject = `${opts.test ? "[Test] " : ""}BrandPilot daily report · ${
    n ? `${n} blog${n === 1 ? "" : "s"} published` : "no blogs published"
  } · ${short}`;
  const logsUrl = opts.appUrl ? `${opts.appUrl.replace(/\/$/, "")}/logs` : undefined;

  const stat = (value: string, label: string, accent: string) => `
    <td width="33%" align="center" style="padding:18px 8px;">
      <div style="font-family:${FONT};font-size:34px;line-height:38px;font-weight:700;color:${accent};">${value}</div>
      <div style="font-family:${FONT};font-size:11px;line-height:16px;letter-spacing:1.4px;text-transform:uppercase;color:${C.t3};margin-top:4px;">${label}</div>
    </td>`;

  const siteRows = digest.sites
    .map(
      (s, i) => `
      <tr>
        <td style="padding:12px 20px;${i ? `border-top:1px solid ${C.line};` : ""}">
          <div style="font-family:${FONT};font-size:14px;font-weight:600;color:${C.t1};">${esc(s.label)}</div>
          ${s.host && s.host !== s.label ? `<div style="font-family:${FONT};font-size:12px;color:${C.t3};margin-top:2px;">${esc(s.host)}</div>` : ""}
        </td>
        <td align="right" style="padding:12px 20px;${i ? `border-top:1px solid ${C.line};` : ""}">
          <span style="display:inline-block;font-family:${FONT};font-size:12px;font-weight:700;color:${C.jade};background:${C.jadeBg};border-radius:999px;padding:4px 12px;">${s.posts.length} post${s.posts.length === 1 ? "" : "s"}</span>
        </td>
      </tr>`,
    )
    .join("");

  const postCards = digest.sites
    .map(
      (s) => `
      <tr><td style="padding:22px 0 8px;">
        <div style="font-family:${FONT};font-size:11px;letter-spacing:1.4px;text-transform:uppercase;font-weight:700;color:${C.brassDeep};">${esc(s.label)}</div>
      </td></tr>
      ${s.posts
        .map(
          (p) => `
      <tr><td style="padding:0 0 12px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.card};border:1px solid ${C.line};border-radius:12px;">
          <tr><td style="padding:18px 20px;">
            <a href="${esc(p.link)}" style="font-family:${FONT};font-size:16px;line-height:22px;font-weight:600;color:${C.t1};text-decoration:none;">${esc(p.title)}</a>
            <div style="font-family:${FONT};font-size:12px;line-height:18px;color:${C.t3};margin-top:6px;">
              ${[
                timeLabel(p.publishedAt, digest.timezone),
                p.keyword ? `Keyword: ${esc(p.keyword)}` : "",
                p.brandName ? esc(p.brandName) : "",
              ]
                .filter(Boolean)
                .join(" &nbsp;·&nbsp; ")}
            </div>
            <div style="font-family:${FONT};font-size:12px;line-height:18px;margin-top:10px;word-break:break-all;">
              <a href="${esc(p.link)}" style="color:${C.t2};text-decoration:underline;">${esc(p.link)}</a>
            </div>
            <table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:14px;"><tr>
              <td style="background:${C.ink};border-radius:8px;">
                <a href="${esc(p.link)}" style="display:inline-block;font-family:${FONT};font-size:13px;font-weight:600;color:${C.brass};text-decoration:none;padding:9px 16px;">View live post &rarr;</a>
              </td>
            </tr></table>
          </td></tr>
        </table>
      </td></tr>`,
        )
        .join("")}`,
    )
    .join("");

  const empty = `
      <tr><td style="padding:8px 0 4px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.card};border:1px solid ${C.line};border-radius:12px;">
          <tr><td align="center" style="padding:34px 24px;">
            <div style="font-family:${FONT};font-size:16px;font-weight:600;color:${C.t1};">No blogs were published on ${esc(short)}.</div>
            <div style="font-family:${FONT};font-size:13px;line-height:20px;color:${C.t2};margin-top:8px;">Runs may have failed, be waiting in review, or no schedule was due. The log panel shows exactly what happened.</div>
          </td></tr>
        </table>
      </td></tr>`;

  const html = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:${C.page};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${n ? `${n} blog${n === 1 ? "" : "s"} went live on ${siteCount} website${siteCount === 1 ? "" : "s"} on ${esc(short)}.` : `Nothing was published on ${esc(short)}.`}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.page};">
<tr><td align="center" style="padding:28px 12px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;">

    <tr><td style="background:${C.ink};border-radius:16px 16px 0 0;padding:28px 28px 24px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
        <td valign="bottom" style="font-family:${FONT};">
          <span style="display:inline-block;width:4px;height:8px;background:#666d78;margin-right:3px;"></span><span style="display:inline-block;width:4px;height:13px;background:#9aa1ac;margin-right:3px;"></span><span style="display:inline-block;width:4px;height:18px;background:${C.brass};margin-right:10px;"></span><span style="font-size:13px;letter-spacing:3px;font-weight:700;color:#f0f1f4;">BRANDPILOT</span> <span style="font-size:11px;letter-spacing:2px;font-weight:700;color:${C.brass};">AI</span>
        </td>
        ${opts.test ? `<td align="right" valign="bottom"><span style="font-family:${FONT};font-size:10px;letter-spacing:1.5px;font-weight:700;color:${C.ink};background:${C.brass};border-radius:4px;padding:3px 8px;">TEST</span></td>` : ""}
      </tr></table>
      <div style="font-family:${FONT};font-size:26px;line-height:32px;font-weight:700;color:#ffffff;margin-top:22px;">Daily publishing report</div>
      <div style="font-family:${FONT};font-size:14px;line-height:20px;color:#9aa1ac;margin-top:6px;">${esc(long)}</div>
    </td></tr>

    <tr><td style="background:${C.card};border-left:1px solid ${C.line};border-right:1px solid ${C.line};">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
        ${stat(String(n), n === 1 ? "Blog published" : "Blogs published", C.t1)}
        ${stat(String(siteCount), siteCount === 1 ? "Website" : "Websites", C.t1)}
        ${stat(n ? "Live" : "—", "Status", n ? C.jade : C.t3)}
      </tr></table>
    </td></tr>
    <tr><td style="height:4px;background:linear-gradient(90deg,${C.brass},${C.jade});background-color:${C.brass};border-radius:0 0 16px 16px;font-size:0;line-height:0;">&nbsp;</td></tr>

    <tr><td style="padding:8px 4px 0;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        ${
          n
            ? `
        <tr><td style="padding:22px 0 10px;">
          <div style="font-family:${FONT};font-size:11px;letter-spacing:1.4px;text-transform:uppercase;font-weight:700;color:${C.t3};">By website</div>
        </td></tr>
        <tr><td>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.card};border:1px solid ${C.line};border-radius:12px;">${siteRows}</table>
        </td></tr>
        <tr><td style="padding:26px 0 0;">
          <div style="font-family:${FONT};font-size:11px;letter-spacing:1.4px;text-transform:uppercase;font-weight:700;color:${C.t3};">Published blogs</div>
        </td></tr>
        ${postCards}`
            : empty
        }
      </table>
    </td></tr>

    ${
      logsUrl
        ? `<tr><td align="center" style="padding:22px 0 4px;">
      <a href="${esc(logsUrl)}" style="display:inline-block;font-family:${FONT};font-size:13px;font-weight:600;color:${C.t1};text-decoration:none;border:1px solid #cfd4db;border-radius:8px;padding:10px 18px;background:${C.card};">Open the BrandPilot log panel</a>
    </td></tr>`
        : ""
    }

    <tr><td align="center" style="padding:22px 16px 8px;">
      <div style="font-family:${FONT};font-size:11px;line-height:17px;color:${C.t3};">
        Sent by BrandPilot AI to ${esc(opts.recipients.join(", "))}.<br>
        Times are in ${esc(digest.timezone)}. Change recipients or send time in Settings &rarr; Daily email report.
      </div>
    </td></tr>

  </table>
</td></tr>
</table>
</body></html>`;

  const text = [
    `BrandPilot daily publishing report — ${long}${opts.test ? " (TEST)" : ""}`,
    "",
    n
      ? `${n} blog${n === 1 ? "" : "s"} published on ${siteCount} website${siteCount === 1 ? "" : "s"}.`
      : `No blogs were published on ${short}.`,
    "",
    ...digest.sites.flatMap((s) => [
      `${s.label} (${s.posts.length})`,
      ...s.posts.map(
        (p) =>
          `  - ${p.title}\n    ${p.link}\n    ${timeLabel(p.publishedAt, digest.timezone)}${p.keyword ? ` · Keyword: ${p.keyword}` : ""}`,
      ),
      "",
    ]),
    ...(logsUrl ? [`Log panel: ${logsUrl}`] : []),
  ].join("\n");

  return { subject, html, text };
}

/* ── Sending ─────────────────────────────────────────────────────── */

/** The report day a send at `now` covers: yesterday in the report timezone. */
export function reportDay(config: AppConfig, now: Date = new Date()): Ymd {
  return addDays(localYmd(now, digestTimezone(config)), -1);
}

export async function sendDigest(
  ownerId: string,
  config: AppConfig,
  opts: { day?: Ymd; test?: boolean } = {},
): Promise<{ count: number; recipients: string[]; day: Ymd }> {
  const recipients = digestRecipients(config);
  if (!config.gmail?.refreshToken) throw new Error("Connect Gmail first.");
  if (!recipients.length) throw new Error("Add at least one recipient.");
  const day = opts.day ?? reportDay(config);
  const digest = await buildDigest(ownerId, config, day);
  const email = renderDigestEmail(digest, {
    appUrl: config.gmail.appUrl,
    recipients,
    test: opts.test,
  });
  await sendGmail(config, { to: recipients, ...email });
  return { count: digest.posts.length, recipients, day };
}

/**
 * Atomically claim (user, day) for sending: first attempt inserts the row; a
 * failed row may be re-claimed after 30 minutes, up to MAX_ATTEMPTS.
 */
async function claimDigest(ownerId: string, date: string): Promise<boolean> {
  const res = await query(
    `INSERT INTO email_digests (owner_id, digest_date, status, attempts, updated_at)
       VALUES ($1, $2, 'sending', 1, now())
     ON CONFLICT (owner_id, digest_date) DO UPDATE
       SET status = 'sending', attempts = email_digests.attempts + 1, updated_at = now()
     WHERE email_digests.status = 'failed'
       AND email_digests.attempts < $3
       AND email_digests.updated_at <= now() - interval '30 minutes'`,
    [ownerId, date, MAX_ATTEMPTS],
  );
  return (res.rowCount ?? 0) > 0;
}

/** Called every scheduler tick: sends each due user's report once per day. */
export async function runDueDigests(
  now: Date = new Date(),
): Promise<{ ownerId: string; status: string; error?: string }[]> {
  const results: { ownerId: string; status: string; error?: string }[] = [];
  const res = await query<{ id: string }>(
    `SELECT id FROM app_config WHERE data->'emailDigest'->>'enabled' = 'true'`,
  );

  for (const { id: ownerId } of res.rows) {
    let config: AppConfig;
    try {
      config = await getConfig(ownerId);
    } catch {
      continue;
    }
    if (!config.gmail?.refreshToken || !digestRecipients(config).length) continue;

    const tz = digestTimezone(config);
    const [hh, mm] = (config.emailDigest?.timeOfDay || DEFAULT_TIME).split(":").map(Number);
    if (localMinutes(now, tz) < hh * 60 + mm) continue;

    const day = reportDay(config, now);
    const date = ymdString(day);
    if (!(await claimDigest(ownerId, date))) continue;

    try {
      const sent = await sendDigest(ownerId, config, { day });
      await query(
        `UPDATE email_digests SET status = 'sent', sent_at = now(), updated_at = now(), data = $3::jsonb
          WHERE owner_id = $1 AND digest_date = $2`,
        [ownerId, date, JSON.stringify({ count: sent.count, recipients: sent.recipients })],
      );
      await logActivity({
        ownerId,
        level: "success",
        category: "email",
        message: `Daily report for ${dayLabel(day, "short")} emailed to ${sent.recipients.join(", ")} — ${sent.count} blog${sent.count === 1 ? "" : "s"} published.`,
        meta: { date, count: sent.count },
      });
      results.push({ ownerId, status: "sent" });
    } catch (error) {
      const message = error instanceof Error ? error.message : "send failed";
      await query(
        `UPDATE email_digests SET status = 'failed', updated_at = now(), data = $3::jsonb
          WHERE owner_id = $1 AND digest_date = $2`,
        [ownerId, date, JSON.stringify({ error: message })],
      );
      await logActivity({
        ownerId,
        level: "error",
        category: "email",
        message: `Daily report for ${dayLabel(day, "short")} could not be sent: ${message}`,
        meta: { date },
      });
      results.push({ ownerId, status: "failed", error: message });
    }
  }
  return results;
}
