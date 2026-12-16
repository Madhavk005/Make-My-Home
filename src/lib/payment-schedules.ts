import "server-only";

import type { PoolClient } from "pg";
import { pool } from "./db";
import {
  MAX_PAYMENT_SCHEDULES,
  effectiveQuoteAmountPaise,
  paiseToRupees,
  rupeesToPaise,
  slugifyMilestone,
  sumPaise,
  validateScheduleReplacement,
  type PaymentScheduleInput,
  type PaymentScheduleStatus,
} from "./payment-core";

export type PaymentSchedule = {
  id: string;
  enquiryId: string;
  orderId: string | null;
  sequence: number;
  milestoneKey: string;
  label: string;
  amountPaise: number;
  amount: number;
  currency: string;
  dueDate: string | null;
  status: PaymentScheduleStatus;
  paidAt: string | null;
  /** Set when an administrator opens this stage for payment. */
  enabledAt: string | null;
  enabledBy: string | null;
};

function mapSchedule(row: Record<string, unknown>): PaymentSchedule {
  const amountPaise = Number(row.amount_paise);
  return {
    id: String(row.id),
    enquiryId: String(row.enquiry_id),
    orderId: row.order_id ? String(row.order_id) : null,
    sequence: Number(row.sequence),
    milestoneKey: String(row.milestone_key),
    label: String(row.label),
    amountPaise,
    amount: amountPaise / 100,
    currency: String(row.currency ?? "INR"),
    dueDate: row.due_date ? String(row.due_date) : null,
    status: row.status as PaymentScheduleStatus,
    paidAt: row.paid_at ? new Date(row.paid_at as string).toISOString() : null,
    enabledAt: row.enabled_at ? new Date(row.enabled_at as string).toISOString() : null,
    enabledBy: row.enabled_by ? String(row.enabled_by) : null,
  };
}

const SCHEDULE_COLUMNS = `id, enquiry_id, order_id, sequence, milestone_key, label,
  amount_paise, currency, due_date, status, paid_at, enabled_at, enabled_by`;

export async function loadSchedulesForEnquiry(enquiryId: string): Promise<PaymentSchedule[]> {
  const result = await pool.query(
    `SELECT ${SCHEDULE_COLUMNS}
       FROM payment_schedules
      WHERE enquiry_id = $1
      ORDER BY sequence ASC`,
    [enquiryId],
  );
  return result.rows.map(mapSchedule);
}

/**
 * Ensures a quotation has a schedule. Existing quotations get one full-payment
 * milestone, so the old checkout behaviour is preserved without a data fix.
 */
export async function ensureDefaultSchedule(input: {
  enquiryId: string;
  amountPaise: number;
  orderId?: string | null;
}): Promise<void> {
  if (!Number.isInteger(input.amountPaise) || input.amountPaise <= 0) return;

  const existing = await pool.query(
    "SELECT 1 FROM payment_schedules WHERE enquiry_id = $1 LIMIT 1",
    [input.enquiryId],
  );
  if (existing.rowCount) {
    if (input.orderId) {
      await pool.query(
        `UPDATE payment_schedules
            SET order_id = COALESCE(order_id, $2), updated_at = NOW()
          WHERE enquiry_id = $1`,
        [input.enquiryId, input.orderId],
      );
    }
    return;
  }

  await pool.query(
    `INSERT INTO payment_schedules (
       enquiry_id, order_id, sequence, milestone_key, label, amount_paise,
       enabled_at, enabled_by
     )
     VALUES ($1, $2, 1, 'full', 'Full quotation payment', $3, NOW(), 'system:default')
     ON CONFLICT (enquiry_id, sequence) DO NOTHING`,
    [input.enquiryId, input.orderId ?? null, input.amountPaise],
  );
}

export type QuoteScheduleSummary = {
  schedules: PaymentSchedule[];
  totalPaise: number;
  paidPaise: number;
  outstandingPaise: number;
  nextSchedule: PaymentSchedule | null;
};

export async function loadScheduleSummary(
  enquiryId: string,
  totalPaise: number,
): Promise<QuoteScheduleSummary> {
  const schedules = await loadSchedulesForEnquiry(enquiryId);
  const paidPaise = sumPaise(
    schedules.filter((schedule) => schedule.status === "paid").map((schedule) => schedule.amountPaise),
  );
  const payable = schedules.filter(
    (schedule) =>
      (schedule.status === "pending" || schedule.status === "overdue") &&
      schedule.enabledAt !== null,
  );

  return {
    schedules,
    totalPaise,
    paidPaise,
    outstandingPaise: Math.max(totalPaise - paidPaise, 0),
    nextSchedule: payable[0] ?? null,
  };
}

/** Finds the schedule a customer is allowed to pay, scoped to this quotation. */
export async function findPayableSchedule(input: {
  enquiryId: string;
  scheduleId?: string | null;
}): Promise<PaymentSchedule | null> {
  const result = await pool.query(
    `SELECT ${SCHEDULE_COLUMNS}
       FROM payment_schedules
      WHERE enquiry_id = $1
        AND status IN ('pending', 'overdue')
        AND enabled_at IS NOT NULL
        ${input.scheduleId ? "AND id = $2" : ""}
      ORDER BY sequence ASC
      LIMIT 1`,
    input.scheduleId ? [input.enquiryId, input.scheduleId] : [input.enquiryId],
  );

  return result.rowCount ? mapSchedule(result.rows[0]) : null;
}

/**
 * Opens or closes one construction stage for payment.
 *
 * Disabling is refused while an attempt is open, so a customer can never be
 * paying a stage that was closed underneath them. Paid and waived stages are
 * terminal and cannot be re-opened.
 */
export async function setScheduleEnabled(input: {
  scheduleId: string;
  enquiryId: string;
  enabled: boolean;
  actorEmail: string;
}): Promise<PaymentSchedule> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const found = await client.query(
      `SELECT ${SCHEDULE_COLUMNS}
         FROM payment_schedules
        WHERE id = $1 AND enquiry_id = $2
        FOR UPDATE`,
      [input.scheduleId, input.enquiryId],
    );
    if (found.rowCount === 0) {
      throw new ScheduleError("Milestone not found.", "NOT_FOUND", 404);
    }

    const schedule = mapSchedule(found.rows[0]);
    if (schedule.status === "paid" || schedule.status === "waived") {
      throw new ScheduleError("This milestone is already settled.", "SCHEDULE_SETTLED", 409);
    }

    if (!input.enabled) {
      const open = await client.query(
        `SELECT 1 FROM payments
          WHERE schedule_id = $1 AND status IN ('pending', 'review')
          LIMIT 1`,
        [schedule.id],
      );
      if (open.rowCount) {
        throw new ScheduleError(
          "This milestone has an open payment. Let it finish before closing the stage.",
          "PAYMENT_IN_PROGRESS",
          409,
        );
      }
    }

    const updated = await client.query(
      `UPDATE payment_schedules
          SET enabled_at = CASE WHEN $2 THEN COALESCE(enabled_at, NOW()) ELSE NULL END,
              enabled_by = CASE WHEN $2 THEN $3 ELSE NULL END,
              updated_at = NOW()
        WHERE id = $1
        RETURNING ${SCHEDULE_COLUMNS}`,
      [schedule.id, input.enabled, input.actorEmail],
    );

    await client.query(
      `INSERT INTO audit_logs (actor_email, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'schedule', $3, $4)`,
      [
        input.actorEmail,
        input.enabled ? "enable_payment_schedule" : "disable_payment_schedule",
        schedule.enquiryId,
        JSON.stringify({ scheduleId: schedule.id, label: schedule.label }),
      ],
    );

    await client.query("COMMIT");
    return mapSchedule(updated.rows[0]);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function markSchedulePaid(client: PoolClient, scheduleId: string): Promise<void> {
  await client.query(
    `UPDATE payment_schedules
        SET status = 'paid', paid_at = COALESCE(paid_at, NOW()), updated_at = NOW()
      WHERE id = $1 AND status <> 'paid'`,
    [scheduleId],
  );
}

/**
 * Reverses a milestone when the payment that settled it is fully refunded.
 *
 * The milestone becomes payable again (pending, or overdue when its due date
 * has passed). It is only reversed when no other settled payment still covers
 * it, so refunding one attempt cannot erase another valid receipt. A waived
 * milestone is terminal and is never reopened.
 *
 * Returns true when the schedule was actually reversed.
 */
export async function reverseScheduleForRefund(
  client: PoolClient,
  input: { scheduleId: string; refundedPaymentId: string },
): Promise<boolean> {
  const result = await client.query<{ id: string }>(
    `UPDATE payment_schedules s
        SET status = CASE
                       WHEN s.due_date IS NOT NULL AND s.due_date < CURRENT_DATE THEN 'overdue'
                       ELSE 'pending'
                     END,
            paid_at = NULL,
            updated_at = NOW()
      WHERE s.id = $1
        AND s.status = 'paid'
        AND NOT EXISTS (
          SELECT 1
            FROM payments p
           WHERE p.schedule_id = s.id
             AND p.status = 'paid'
             AND p.id <> $2
        )
      RETURNING s.id`,
    [input.scheduleId, input.refundedPaymentId],
  );

  return Boolean(result.rowCount);
}

/** True when every milestone on the quotation is settled (or explicitly waived). */
export async function allSchedulesSettled(
  client: PoolClient,
  enquiryId: string,
): Promise<boolean> {
  const result = await client.query(
    `SELECT COUNT(*)::int AS remaining
       FROM payment_schedules
      WHERE enquiry_id = $1
        AND status IN ('pending', 'overdue')`,
    [enquiryId],
  );
  return Number(result.rows[0]?.remaining ?? 0) === 0;
}

export class ScheduleError extends Error {
  readonly code: string;
  readonly httpStatus: number;

  constructor(message: string, code: string, httpStatus: number) {
    super(message);
    this.name = "ScheduleError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export type ReplaceSchedulesInput = {
  enquiryId: string;
  schedules: PaymentScheduleInput[];
  actorEmail: string;
};

/**
 * Replaces the milestone split for an approved quotation.
 *
 * The schedule always describes the whole contract. Money that was reconciled
 * before the split existed becomes a settled `Advance received` milestone, and
 * the new milestones must add up to what is still payable. That makes the
 * requested case — ₹25,00,000 quotation, ₹2,00,000 already received, ₹23,00,000
 * left to plan — expressible without re-billing the customer.
 *
 * Refused while a payment is open, and refused once a milestone has been
 * settled under the new split: changing a plan after money moved would break
 * the link between a receipt and the stage it paid for.
 */
export async function replaceSchedules(input: ReplaceSchedulesInput): Promise<PaymentSchedule[]> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const enquiry = await client.query(
      `SELECT e.id, e.quote_amount,
              (SELECT qv.total_paise
                 FROM quotations q
                 JOIN quotation_versions qv ON qv.id = q.current_version_id
                WHERE q.enquiry_id = e.id
                LIMIT 1) AS version_total_paise
         FROM enquiries e
        WHERE e.id = $1
        FOR UPDATE OF e`,
      [input.enquiryId],
    );
    if (enquiry.rowCount === 0) {
      throw new ScheduleError("Quotation not found.", "NOT_FOUND", 404);
    }

      const quoteAmountPaise = effectiveQuoteAmountPaise(
        enquiry.rows[0].version_total_paise,
        enquiry.rows[0].quote_amount,
      );
      if (!Number.isSafeInteger(quoteAmountPaise) || quoteAmountPaise <= 0) {
      throw new ScheduleError(
        "Approve the quotation before adding milestones.",
        "NOT_QUOTED",
        409,
      );
    }

    const open = await client.query(
      `SELECT 1
         FROM payments p
         JOIN orders o ON o.id = p.order_id
        WHERE o.enquiry_id = $1
          AND p.status IN ('pending', 'review')
        LIMIT 1`,
      [input.enquiryId],
    );
    if (open.rowCount) {
      throw new ScheduleError(
        "This quotation has an open payment. The schedule cannot be changed until it finishes.",
        "PAYMENT_IN_PROGRESS",
        409,
      );
    }

    const settledSchedule = await client.query(
      `SELECT 1 FROM payment_schedules
        WHERE enquiry_id = $1 AND status = 'paid'
        LIMIT 1`,
      [input.enquiryId],
    );
    if (settledSchedule.rowCount) {
      throw new ScheduleError(
        "A milestone on this quotation is already settled. The schedule can no longer be replanned.",
        "PAYMENT_IN_PROGRESS",
        409,
      );
    }

    // Money the shop has already reconciled, read from the ledger rather than
    // from a client-supplied figure.
    const paid = await client.query(
      `SELECT COALESCE(SUM(COALESCE(p.amount_paise, ROUND(p.amount * 100))), 0)::bigint AS paid
         FROM payments p
         JOIN orders o ON o.id = p.order_id
        WHERE o.enquiry_id = $1
          AND p.status = 'paid'`,
      [input.enquiryId],
    );
    const alreadyPaidPaise = Number(paid.rows[0]?.paid ?? 0);

    // Validate against the amount stored in the database, not the client copy,
    // so a concurrent edit cannot make the split silently inconsistent.
    const validation = validateScheduleReplacement(
      quoteAmountPaise,
      alreadyPaidPaise,
      input.schedules,
    );
    if (!validation.ok) {
      throw new ScheduleError(validation.error, "INVALID_SCHEDULE", 400);
    }
    if (
      validation.advancePaise > 0 &&
      validation.schedules.length + 1 > MAX_PAYMENT_SCHEDULES
    ) {
      throw new ScheduleError(
        `A quotation can have at most ${MAX_PAYMENT_SCHEDULES} milestones, including the advance.`,
        "INVALID_SCHEDULE",
        400,
      );
    }

    const order = await client.query(
      `SELECT id FROM orders WHERE enquiry_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [input.enquiryId],
    );
    const orderId = order.rowCount ? String(order.rows[0].id) : null;

    // Closed attempts keep their history but lose the FK link, so the old
    // schedule rows can be replaced. Open and settled payments are blocked
    // above and therefore never reach this point.
    await client.query(
      `UPDATE payments
          SET schedule_id = NULL, updated_at = NOW()
        WHERE schedule_id IN (SELECT id FROM payment_schedules WHERE enquiry_id = $1)
          AND status IN ('failed', 'refunded')`,
      [input.enquiryId],
    );

    await client.query("DELETE FROM payment_schedules WHERE enquiry_id = $1", [input.enquiryId]);

    const saved: PaymentSchedule[] = [];
    let sequence = 0;

    if (validation.advancePaise > 0) {
      sequence += 1;
      const advance = await client.query(
        `INSERT INTO payment_schedules (
           enquiry_id, order_id, sequence, milestone_key, label, amount_paise,
           status, paid_at, enabled_at, enabled_by
         )
         VALUES ($1, $2, $3, 'advance', 'Advance received', $4, 'paid', NOW(), NOW(), $5)
         RETURNING ${SCHEDULE_COLUMNS}`,
        [input.enquiryId, orderId, sequence, validation.advancePaise, input.actorEmail],
      );
      const advanceSchedule = mapSchedule(advance.rows[0]);
      saved.push(advanceSchedule);

      // Re-attach the receipts that predate the split to the advance row so the
      // ledger and the schedule tell the same story.
      await client.query(
        `UPDATE payments p
            SET schedule_id = $2, updated_at = NOW()
           FROM orders o
          WHERE o.id = p.order_id
            AND o.enquiry_id = $1
            AND p.status = 'paid'
            AND p.schedule_id IS NULL`,
        [input.enquiryId, advanceSchedule.id],
      );
    }

    for (const [index, schedule] of validation.schedules.entries()) {
      sequence += 1;
      // The next stage is open immediately; later stages need an explicit
      // administrator action once construction reaches them.
      const enableNow = index === 0;
      const result = await client.query(
        `INSERT INTO payment_schedules (
           enquiry_id, order_id, sequence, milestone_key, label, amount_paise,
           due_date, enabled_at, enabled_by
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7,
                 CASE WHEN $8 THEN NOW() ELSE NULL END,
                 CASE WHEN $8 THEN $9 ELSE NULL END)
         RETURNING ${SCHEDULE_COLUMNS}`,
        [
          input.enquiryId,
          orderId,
          sequence,
          slugifyMilestone(schedule.label, index),
          schedule.label,
          schedule.amountPaise,
          schedule.dueDate ?? null,
          enableNow,
          input.actorEmail,
        ],
      );
      saved.push(mapSchedule(result.rows[0]));
    }

    await client.query(
      `INSERT INTO audit_logs (actor_email, action, entity_type, entity_id, details)
       VALUES ($1, 'replace_payment_schedules', 'schedule', $2, $3)`,
      [
        input.actorEmail,
        input.enquiryId,
        JSON.stringify({
          totalPaise: quoteAmountPaise,
          advancePaise: validation.advancePaise,
          remainingPaise: validation.remainingPaise,
          schedules: validation.schedules,
        }),
      ],
    );

    await client.query("COMMIT");
    return saved;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/** Converts a rupee string from an admin form into validated paise. */
export function scheduleAmountToPaise(value: string | number): number {
  return rupeesToPaise(value);
}

export function scheduleAmountLabel(amountPaise: number): string {
  return paiseToRupees(amountPaise);
}
