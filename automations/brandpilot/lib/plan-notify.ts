import { logActivity } from "./activity";
import { query } from "./db";
import { digestRecipients } from "./email-digest";
import { sendGmail } from "./gmail";
import { getConfig, getPlanSchedule, savePlanSchedule } from "./store";
import { localYmd, zonedTimeToUtc } from "./timezone";
import type { AppConfig, PlanSchedule } from "./types";

/**
 * Approval-workflow emails. Reuses the same Gmail transport + recipient list as
 * the daily publishing digest. Two triggers:
 *  - "Topics ready" — fired once right after a monthly plan is generated.
 *  - "Reminder" — fired once, the day before the approval deadline, if any topic
 *    is still awaiting approval (so the auto-approve deadline isn't missed blind).
 */

function canEmail(config: AppConfig): { recipients: string[] } | null {
  if (!config.gmail?.refreshToken) return null;
  const recipients = digestRecipients(config);
  if (!recipients.length) return null;
  return { recipients };
}

function knowledgeUrl(config: AppConfig): string | undefined {
  const base = config.gmail?.appUrl?.replace(/\/$/, "");
  return base ? `${base}/knowledge` : undefined;
}

/** "Topics ready" — call after a successful monthly plan generation. */
export async function notifyTopicsReady(
  ownerId: string,
  config: AppConfig,
  product: string,
  count: number,
  deadlineDay: number,
): Promise<void> {
  const ok = canEmail(config);
  if (!ok) return;
  const url = knowledgeUrl(config);
  const cta = url ? `<p><a href="${url}">Review the plan →</a></p>` : "";
  const subject = `${count} new topics ready to review — ${product}`;
  const html = `<p>Your monthly content plan for <strong>${product}</strong> is ready: <strong>${count}</strong> topics.</p>
<p>Please approve or reject each topic by day ${deadlineDay}. Anything left untouched is auto-approved on day ${deadlineDay}; you can still reject any future (unpublished) blog at any time.</p>${cta}`;
  const text = `Your monthly content plan for ${product} is ready: ${count} topics.\nApprove or reject each by day ${deadlineDay}. Untouched topics auto-approve on day ${deadlineDay}. You can still reject any future blog later.${url ? `\n\nReview: ${url}` : ""}`;
  try {
    await sendGmail(config, { to: ok.recipients, subject, html, text });
    await logActivity({
      ownerId,
      level: "info",
      category: "run",
      message: `Emailed "topics ready" for ${product} (${count}).`,
    });
  } catch {
    /* an email failure must not fail plan generation */
  }
}

/**
 * Send approval reminders (once per plan per publish month) when the reminder
 * window is open and topics still await approval. Idempotent across ticks via a
 * `lastReminderMonth` marker on the plan schedule.
 */
export async function runDueApprovalReminders(
  now: Date = new Date(),
): Promise<{ product: string; pending: number }[]> {
  const groups = await query<{
    owner_id: string;
    product: string;
    first_date: string | null;
    pending: string;
  }>(
    `SELECT owner_id, product, min(scheduled_date) AS first_date, count(*) AS pending
       FROM content_plan_items WHERE status = 'planned'
       GROUP BY owner_id, product`,
  );
  const sent: { product: string; pending: number }[] = [];
  for (const g of groups.rows) {
    if (!g.first_date) continue;
    const [y, m] = g.first_date.split("-").map(Number);
    if (!y || !m) continue;
    const publishMonth = `${y}-${String(m).padStart(2, "0")}`;

    const ps = await getPlanSchedule(g.owner_id, g.product);
    if (!ps) continue;
    if (ps.lastReminderMonth === publishMonth) continue; // already reminded

    const tz = ps.timezone || "Asia/Dhaka";
    const deadlineDay = Math.max(1, Math.min(28, ps.approvalDeadlineDay ?? 3));
    const reminderDay = Math.max(1, deadlineDay - 1);
    const windowStart = zonedTimeToUtc(y, m, reminderDay, 9, 0, tz);
    const deadline = zonedTimeToUtc(y, m, deadlineDay, 23, 59, tz);
    if (now.getTime() < windowStart.getTime() || now.getTime() >= deadline.getTime()) continue;

    const config = await getConfig(g.owner_id);
    const ok = canEmail(config);
    if (!ok) {
      // Still stamp the marker so we don't retry every tick when email is off.
      await markReminded(ps, publishMonth);
      continue;
    }

    const pending = Number(g.pending ?? 0);
    const url = knowledgeUrl(config);
    const cta = url ? `<p><a href="${url}">Review now →</a></p>` : "";
    const subject = `Reminder: ${pending} topic(s) await approval — ${g.product}`;
    const html = `<p><strong>${pending}</strong> topic(s) for <strong>${g.product}</strong> are still awaiting your approval.</p>
<p>They auto-approve on day ${deadlineDay}. Reject anything you don't want before then (you can still reject future blogs later too).</p>${cta}`;
    const text = `${pending} topic(s) for ${g.product} still await approval. They auto-approve on day ${deadlineDay}.${url ? `\n\nReview: ${url}` : ""}`;
    try {
      await sendGmail(config, { to: ok.recipients, subject, html, text });
      sent.push({ product: g.product, pending });
    } catch {
      /* ignore send failure; marker still set below to avoid tight retries */
    }
    await markReminded(ps, publishMonth);
  }
  return sent;
}

async function markReminded(ps: PlanSchedule, month: string): Promise<void> {
  ps.lastReminderMonth = month;
  await savePlanSchedule(ps);
}
