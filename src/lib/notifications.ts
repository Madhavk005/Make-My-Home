import "server-only";

import { pool } from "@/lib/db";
import { sendOptionalEmail } from "@/lib/email";

export type NotificationInput = {
  userId?: string | null;
  customerId?: string | null;
  recipientEmail?: string | null;
  eventType: string;
  title: string;
  message: string;
  link?: string | null;
  metadata?: Record<string, unknown>;
};

/**
 * Records an in-app notification in PostgreSQL and dispatches an email if a
 * delivery provider (`RESEND_API_KEY`) is configured. Never throws on delivery
 * failure so core business transactions stay resilient.
 */
export async function createNotification(input: NotificationInput): Promise<void> {
  try {
    let resolvedUserId = input.userId ?? null;
    let resolvedEmail = input.recipientEmail?.trim() || null;

    if (!resolvedUserId && resolvedEmail) {
      const userRes = await pool.query<{ id: string }>(
        `SELECT id FROM "user" WHERE LOWER(email) = $1 LIMIT 1`,
        [resolvedEmail.toLowerCase()],
      );
      resolvedUserId = userRes.rows[0]?.id ?? null;
    }

    if (!resolvedEmail && resolvedUserId) {
      const userRes = await pool.query<{ email: string }>(
        `SELECT email FROM "user" WHERE id = $1 LIMIT 1`,
        [resolvedUserId],
      );
      resolvedEmail = userRes.rows[0]?.email ?? null;
    }

    if (!resolvedUserId && !input.customerId && !resolvedEmail) {
      return;
    }

    const emailStatus = resolvedEmail
      ? await sendOptionalEmail({
          to: resolvedEmail,
          subject: input.title,
          text: input.link
            ? `${input.message}\n\nView details: ${input.link}`
            : input.message,
        })
      : "skipped";

    const channel = emailStatus === "sent" ? "both" : "in_app";

    await pool.query(
      `INSERT INTO notifications (
         user_id, customer_id, recipient_email, event_type,
         title, message, link, channel, email_status, metadata
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)`,
      [
        resolvedUserId,
        input.customerId ?? null,
        resolvedEmail,
        input.eventType,
        input.title.slice(0, 200),
        input.message.slice(0, 2000),
        input.link ?? null,
        channel,
        emailStatus,
        JSON.stringify(input.metadata ?? {}),
      ],
    );
  } catch (error) {
    console.warn(
      "Notification recording skipped:",
      error instanceof Error ? error.message : error,
    );
  }
}
