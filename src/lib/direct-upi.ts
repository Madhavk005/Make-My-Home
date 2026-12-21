import "server-only";

import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { pool } from "./db";
import { generateUpiQrDataUrl } from "./direct-upi-qr";
import {
  assertFinancePermission,
  type FinanceActor,
} from "./admin/finance-actor";
import {
  buildAttemptReference,
  buildDirectUpiAttemptView,
  buildDirectUpiDescription,
  buildDirectUpiIntent,
  directUpiLogicalStateLabel,
  DIRECT_UPI_CURRENCY,
  DIRECT_UPI_METHOD,
  DIRECT_UPI_PROVIDER,
  mapDirectUpiLogicalState,
  normalizeUtr,
  todayIsoInIndia,
  validateDirectUpiAmountPaise,
  validateDirectUpiConfig,
  validateDirectUpiEvidence,
  validateDirectUpiSettlementMatch,
  type DirectUpiAttemptRecord,
  type DirectUpiAttemptView,
  type DirectUpiConfig,
  type DirectUpiEvidence,
  type DirectUpiLogicalState,
} from "./direct-upi-core";
import { paiseToRupees } from "./payment-core";
import {
  ensureDefaultSchedule,
  findPayableSchedule,
  type PaymentSchedule,
} from "./payment-schedules";
import {
  ensureQuotePaymentOrder,
  finalizeVerifiedSettlement,
  isUuid,
  notifyPaymentSettled,
  QuotePaymentError,
  type QuoteRecord,
  type SettlementResult,
} from "./quote-payments";

export class DirectUpiError extends Error {
  readonly code: string;
  readonly httpStatus: number;

  constructor(message: string, code: string, httpStatus: number) {
    super(message);
    this.name = "DirectUpiError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

function isPaymentsEnabled(): boolean {
  return (process.env.PAYMENTS_ENABLED ?? "true").trim().toLowerCase() !== "false";
}

/** Reads and validates the public merchant identifiers from the server env. */
export function getDirectUpiConfig():
  | { ok: true; config: DirectUpiConfig }
  | { ok: false; code: string; error: string } {
  return validateDirectUpiConfig({
    vpa: process.env.NEXT_PUBLIC_UPI_VPA,
    payeeName: process.env.NEXT_PUBLIC_UPI_PAYEE_NAME,
  });
}

/** Safe public merchant identifiers for the checkout UI, or null if invalid. */
export function getPublicDirectUpiConfig(): DirectUpiConfig | null {
  if (!isPaymentsEnabled()) return null;
  const result = getDirectUpiConfig();
  return result.ok ? result.config : null;
}

/** True when the direct-UPI checkout may be offered to a customer. */
export function isDirectUpiAvailable(): boolean {
  return isPaymentsEnabled() && getDirectUpiConfig().ok;
}

function assertDirectUpiConfig(): DirectUpiConfig {
  if (!isPaymentsEnabled()) {
    throw new DirectUpiError(
      "Online payment is not available right now.",
      "PAYMENTS_DISABLED",
      503,
    );
  }
  const result = getDirectUpiConfig();
  if (!result.ok) {
    throw new DirectUpiError(
      "Direct UPI payment is not configured yet. Please contact the shop.",
      result.code,
      503,
    );
  }
  return result.config;
}

/** Generates a PNG data URL for the desktop QR fallback from the server URI. */
export { generateUpiQrDataUrl };

function iso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

const ATTEMPT_SELECT_COLUMNS = `
  p.id, p.order_id, p.provider, p.provider_payment_id, p.provider_order_id,
  p.amount, p.amount_paise, p.currency, p.status, p.method, p.utr,
  p.checkout_url, p.gateway_status, p.failure_reason, p.upi_vpa,
  p.upi_payee_name, p.cancelled_at, p.clarification_requested_at,
  p.clarification_note, p.utr_submitted_at, p.schedule_id, p.created_at,
  p.updated_at, p.confirmed_at, p.confirmed_by,
  EXISTS (
    SELECT 1 FROM payment_refunds r
     WHERE r.payment_id = p.id AND r.status IN ('requested', 'approved')
  ) AS has_pending_refund
`;

function attemptFromRow(row: Record<string, unknown>): DirectUpiAttemptView {
  const record: DirectUpiAttemptRecord = {
    paymentId: String(row.id),
    orderId: row.order_id ? String(row.order_id) : null,
    scheduleId: row.schedule_id ? String(row.schedule_id) : null,
    paymentReference: row.provider_order_id ? String(row.provider_order_id) : null,
    providerPaymentId: row.provider_payment_id ? String(row.provider_payment_id) : null,
    amountPaise: Number(row.amount_paise),
    rawStatus: String(row.status),
    hasPendingRefund: Boolean(row.has_pending_refund),
    cancelledAt: iso(row.cancelled_at),
    utr: row.utr ? String(row.utr) : null,
    upiUri: row.checkout_url ? String(row.checkout_url) : null,
    upiVpa: row.upi_vpa ? String(row.upi_vpa) : null,
    payeeName: row.upi_payee_name ? String(row.upi_payee_name) : null,
    gatewayStatus: row.gateway_status ? String(row.gateway_status) : null,
    failureReason: row.failure_reason ? String(row.failure_reason) : null,
    clarificationRequestedAt: iso(row.clarification_requested_at),
    clarificationNote: row.clarification_note ? String(row.clarification_note) : null,
    createdAt: iso(row.created_at) ?? new Date(0).toISOString(),
    utrSubmittedAt: iso(row.utr_submitted_at),
    confirmedAt: iso(row.confirmed_at),
  };
  return buildDirectUpiAttemptView(record);
}

function pgErrorCode(error: unknown): string | null {
  if (error && typeof error === "object" && "code" in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" ? code : null;
  }
  return null;
}

function pgConstraint(error: unknown): string | null {
  if (error && typeof error === "object" && "constraint" in error) {
    const constraint = (error as { constraint?: unknown }).constraint;
    return typeof constraint === "string" ? constraint : null;
  }
  return null;
}

async function appendPaymentAudit(
  client: PoolClient,
  input: {
    actorEmail: string;
    action: string;
    paymentId: string;
    details: Record<string, unknown>;
  },
): Promise<void> {
  await client.query(
    `INSERT INTO audit_logs (actor_email, action, entity_type, entity_id, details)
     VALUES ($1, $2, 'payment', $3, $4::jsonb)`,
    [input.actorEmail, input.action, input.paymentId, JSON.stringify(input.details)],
  );
}

function resolveRequestedSchedule(
  quote: QuoteRecord,
  scheduleId: string | null | undefined,
): PaymentSchedule | null {
  return (
    (scheduleId
      ? quote.schedules.find((item) => item.id === scheduleId) ?? null
      : quote.nextSchedule) ?? null
  );
}

/**
 * Starts (or resumes) a direct SBI UPI Intent attempt for one payable
 * milestone of an approved quotation.
 *
 * The amount is always derived from the persisted payment schedule, never the
 * request body. A new attempt gets a fresh unique reference and URI; an open
 * pending attempt for the same milestone/config is resumed idempotently.
 */
export async function startDirectUpiPayment(input: {
  quote: QuoteRecord;
  scheduleId?: string | null;
}): Promise<DirectUpiAttemptView> {
  const config = assertDirectUpiConfig();
  const { quote } = input;

  if (!quote.checkoutEligible) {
    throw new DirectUpiError(
      quote.checkoutBlockReason || "This quotation must be approved before payment.",
      "QUOTATION_NOT_ELIGIBLE",
      409,
    );
  }

  if (quote.status === "converted" || quote.outstandingPaise <= 0) {
    throw new DirectUpiError("This quotation is already paid.", "ALREADY_PAID", 409);
  }

  let schedule = resolveRequestedSchedule(quote, input.scheduleId);
  if (!schedule && !input.scheduleId) {
    schedule = await findPayableSchedule({ enquiryId: quote.id });
  }
  if (!schedule) {
    const waiting = quote.schedules.some(
      (item) =>
        (item.status === "pending" || item.status === "overdue") && item.enabledAt === null,
    );
    throw new DirectUpiError(
      waiting
        ? "The next construction stage is not open for payment yet. The shop will enable it when the work reaches that stage."
        : "This payment milestone is not available.",
      waiting ? "SCHEDULE_NOT_ENABLED" : "SCHEDULE_NOT_PAYABLE",
      409,
    );
  }

  if (schedule.status === "paid" || schedule.status === "waived") {
    throw new DirectUpiError("This milestone has already been settled.", "SCHEDULE_SETTLED", 409);
  }
  if (schedule.enabledAt === null) {
    throw new DirectUpiError(
      "This construction stage is not open for payment yet. The shop will enable it when the work reaches that stage.",
      "SCHEDULE_NOT_ENABLED",
      409,
    );
  }

  const amountCheck = validateDirectUpiAmountPaise(schedule.amountPaise);
  if (!amountCheck.ok) {
    throw new DirectUpiError(
      "This milestone does not have a valid payable amount.",
      "INVALID_SCHEDULE_AMOUNT",
      409,
    );
  }

  const orderId = await ensureQuotePaymentOrder(quote);
  await ensureDefaultSchedule({
    enquiryId: quote.id,
    amountPaise: quote.quoteAmountPaise,
    orderId,
  });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      `direct_upi_start:${quote.id}:${schedule.id}`,
    ]);

    const lockedSchedule = await client.query<{
      id: string;
      status: string;
      enabled_at: string | Date | null;
      amount_paise: string | number;
      currency: string;
    }>(
      `SELECT id, status, enabled_at, amount_paise, currency
         FROM payment_schedules
        WHERE id = $1 AND enquiry_id = $2
        FOR UPDATE`,
      [schedule.id, quote.id],
    );
    const currentSchedule = lockedSchedule.rows[0];
    if (!currentSchedule) {
      throw new DirectUpiError(
        "This payment milestone is not available.",
        "SCHEDULE_NOT_PAYABLE",
        409,
      );
    }
    if (
      (currentSchedule.status !== "pending" && currentSchedule.status !== "overdue") ||
      currentSchedule.enabled_at === null
    ) {
      throw new DirectUpiError(
        currentSchedule.status === "paid" || currentSchedule.status === "waived"
          ? "This milestone has already been settled."
          : "This construction stage is not open for payment yet.",
        currentSchedule.status === "paid" || currentSchedule.status === "waived"
          ? "SCHEDULE_SETTLED"
          : "SCHEDULE_NOT_ENABLED",
        409,
      );
    }
    const lockedAmountPaise = Number(currentSchedule.amount_paise);
    if (
      currentSchedule.currency !== DIRECT_UPI_CURRENCY ||
      lockedAmountPaise !== schedule.amountPaise ||
      !Number.isSafeInteger(lockedAmountPaise) ||
      lockedAmountPaise <= 0
    ) {
      throw new DirectUpiError(
        "This milestone changed while starting payment. Please reload and try again.",
        "SCHEDULE_CHANGED",
        409,
      );
    }

    const open = await client.query<Record<string, unknown>>(
      `SELECT ${ATTEMPT_SELECT_COLUMNS}
         FROM payments p
        WHERE p.schedule_id = $1
          AND p.status IN ('pending', 'review')
        ORDER BY p.created_at DESC
        FOR UPDATE OF p`,
      [schedule.id],
    );

    for (const row of open.rows) {
      if (row.status === "review") {
        throw new DirectUpiError(
          row.provider === DIRECT_UPI_PROVIDER
            ? "A payment reference has already been submitted for this milestone. The shop is verifying it."
            : "A payment for this milestone is already awaiting verification.",
          "PAYMENT_AWAITING_VERIFICATION",
          409,
        );
      }

      if (
        row.status === "pending" &&
        row.provider === DIRECT_UPI_PROVIDER &&
        row.upi_vpa === config.vpa &&
        row.upi_payee_name === config.payeeName &&
        Number(row.amount_paise) === lockedAmountPaise &&
        row.currency === DIRECT_UPI_CURRENCY &&
        !row.utr &&
        typeof row.checkout_url === "string" &&
        row.checkout_url.startsWith("upi://pay?") &&
        typeof row.provider_order_id === "string"
      ) {
        // Idempotent resume: same attempt, same reference/URI.
        const resumed = attemptFromRow(row);
        await client.query("COMMIT");
        return resumed;
      }

      // A pending attempt with a changed merchant snapshot or another provider
      // is superseded so no two open attempts exist for this milestone.
      await client.query(
        `UPDATE payments
            SET status = 'failed',
                gateway_status = 'SUPERSEDED',
                failure_reason = $2,
                updated_at = NOW()
          WHERE id = $1 AND status = 'pending'`,
        [row.id, "Superseded by a new direct UPI payment attempt"],
      );
    }

    const attemptId = randomUUID();
    const providerPaymentId = `dupi_${attemptId}`;
    const reference = buildAttemptReference(quote.reference, attemptId);
    const intent = buildDirectUpiIntent({
      vpa: config.vpa,
      payeeName: config.payeeName,
      amountPaise: lockedAmountPaise,
      reference,
      description: buildDirectUpiDescription(quote.reference),
    });
    if (!intent.ok) {
      throw new DirectUpiError(
        intent.code === "INVALID_UPI_VPA" || intent.code === "INVALID_UPI_PAYEE_NAME"
          ? "Direct UPI payment is not configured correctly. Please contact the shop."
          : intent.error,
        intent.code === "INVALID_UPI_VPA" || intent.code === "INVALID_UPI_PAYEE_NAME"
          ? "UPI_NOT_CONFIGURED"
          : intent.code,
        intent.code === "INVALID_UPI_VPA" || intent.code === "INVALID_UPI_PAYEE_NAME"
          ? 503
          : 400,
      );
    }

    const inserted = await client.query<Record<string, unknown>>(
      `INSERT INTO payments (
         order_id, schedule_id, provider, provider_payment_id, provider_order_id,
         amount, amount_paise, currency, status, method, checkout_url,
         gateway_status, upi_vpa, upi_payee_name
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'INR', 'pending', $8, $9, 'AWAITING_PAYMENT', $10, $11)
       RETURNING *, false AS has_pending_refund`,
      [
        orderId,
        schedule.id,
        DIRECT_UPI_PROVIDER,
        providerPaymentId,
        reference,
        paiseToRupees(lockedAmountPaise),
        lockedAmountPaise,
        DIRECT_UPI_METHOD,
        intent.uri,
        config.vpa,
        config.payeeName,
      ],
    );
    const row = inserted.rows[0];

    await appendPaymentAudit(client, {
      actorEmail: "customer:quote-checkout",
      action: "start_direct_upi_payment",
      paymentId: String(row.id),
      details: {
        orderId,
        enquiryId: quote.id,
        scheduleId: schedule.id,
        amountPaise: lockedAmountPaise,
        paymentReference: reference,
        payeeName: config.payeeName,
        upiVpa: config.vpa,
        provider: DIRECT_UPI_PROVIDER,
      },
    });

    await client.query("COMMIT");
    return attemptFromRow(row);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    if (error instanceof DirectUpiError) throw error;
    if (error instanceof QuotePaymentError) throw error;
    if (pgErrorCode(error) === "23505") {
      const constraint = pgConstraint(error);
      if (constraint === "idx_payments_one_open_per_schedule") {
        throw new DirectUpiError(
          "Another payment attempt is already open for this milestone. Please reload the page.",
          "PAYMENT_IN_PROGRESS",
          409,
        );
      }
      throw new DirectUpiError(
        "Could not create a unique payment attempt. Please try again.",
        "PAYMENT_ATTEMPT_CONFLICT",
        409,
      );
    }
    throw error;
  } finally {
    client.release();
  }
}

async function loadPaymentForToken(
  client: PoolClient,
  token: string,
  paymentId: string,
): Promise<Record<string, unknown> | null> {
  const result = await client.query<Record<string, unknown>>(
    `SELECT ${ATTEMPT_SELECT_COLUMNS}, e.id AS enquiry_id
       FROM payments p
       JOIN orders o ON o.id = p.order_id
       JOIN enquiries e ON e.id = o.enquiry_id
      WHERE p.id = $1 AND e.quote_token = $2
      FOR UPDATE OF p`,
    [paymentId, token],
  );
  return result.rows[0] ?? null;
}

async function findDuplicateUtr(
  client: PoolClient,
  utr: string,
  excludePaymentId: string | null,
): Promise<boolean> {
  // Any payment row (any provider) that still carries this UTR consumes it.
  const paymentDup = await client.query(
    `SELECT 1 FROM payments
      WHERE UPPER(BTRIM(utr)) = $1
        AND ($2::uuid IS NULL OR id <> $2::uuid)
      LIMIT 1`,
    [utr, excludePaymentId],
  );
  if (paymentDup.rowCount) return true;
  // A previously submitted (including resubmitted/overwritten) UTR remains
  // consumed according to the immutable audit trail.
  const auditDup = await client.query(
    `SELECT 1 FROM audit_logs
      WHERE entity_type = 'payment'
        AND action = 'submit_direct_upi_utr'
        AND (
          UPPER(BTRIM(details->>'utr')) = $1
          OR UPPER(BTRIM(details->>'previousUtr')) = $1
        )
        AND ($2::text IS NULL OR entity_id <> $2::text)
      LIMIT 1`,
    [utr, excludePaymentId],
  );
  if (auditDup.rowCount) return true;
  const creditDup = await client.query(
    `SELECT 1 FROM direct_upi_bank_credits
      WHERE UPPER(BTRIM(utr)) = $1
      LIMIT 1`,
    [utr],
  );
  return Boolean(creditDup.rowCount);
}

async function findDuplicateBankReference(
  client: PoolClient,
  reference: string,
): Promise<boolean> {
  const result = await client.query(
    `SELECT 1 FROM direct_upi_bank_credits
      WHERE UPPER(BTRIM(sbi_transaction_reference)) = $1
      LIMIT 1`,
    [reference],
  );
  return Boolean(result.rowCount);
}

/**
 * Records the customer's UPI reference (UTR/RRN) after they return from their
 * UPI app. This only moves the attempt to `review` (logical
 * PENDING_VERIFICATION); it never marks the payment paid.
 */
export async function submitDirectUpiReference(input: {
  token: string;
  paymentId: string;
  utr: string;
}): Promise<DirectUpiAttemptView> {
  if (!isUuid(input.token) || !isUuid(input.paymentId)) {
    throw new DirectUpiError("Payment not found.", "NOT_FOUND", 404);
  }
  const normalized = normalizeUtr(input.utr ?? "");
  if (!normalized.ok) {
    throw new DirectUpiError(normalized.error, normalized.code, 400);
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const row = await loadPaymentForToken(client, input.token, input.paymentId);
    if (!row) {
      throw new DirectUpiError("Payment not found.", "NOT_FOUND", 404);
    }
    if (row.provider !== DIRECT_UPI_PROVIDER) {
      throw new DirectUpiError(
        "This payment is not a direct UPI attempt.",
        "NOT_DIRECT_UPI",
        409,
      );
    }

    const status = String(row.status);
    const clarificationRequested = row.clarification_requested_at !== null;
    if (status === "paid" || status === "refunded") {
      throw new DirectUpiError(
        "This payment is already settled and cannot be changed.",
        "ALREADY_PAID",
        409,
      );
    }
    if (status === "failed") {
      throw new DirectUpiError(
        "This payment attempt is closed. Start a new UPI payment to try again.",
        "PAYMENT_CLOSED",
        409,
      );
    }
    if (status === "review" && !clarificationRequested) {
      throw new DirectUpiError(
        "A UPI reference has already been submitted for this payment. The shop is verifying it.",
        "UTR_ALREADY_SUBMITTED",
        409,
      );
    }
    if (status !== "pending" && status !== "review") {
      throw new DirectUpiError(
        "This payment cannot accept a UPI reference.",
        "PAYMENT_CLOSED",
        409,
      );
    }

    if (await findDuplicateUtr(client, normalized.utr, String(row.id))) {
      throw new DirectUpiError(
        "This UPI reference has already been submitted for another payment.",
        "DUPLICATE_UTR",
        409,
      );
    }

    const updated = await client.query<Record<string, unknown>>(
      `UPDATE payments
          SET utr = $2,
              status = 'review',
              gateway_status = 'AWAITING_VERIFICATION',
              utr_submitted_at = NOW(),
              clarification_requested_at = NULL,
              clarification_note = NULL,
              failure_reason = NULL,
              updated_at = NOW()
        WHERE id = $1
        RETURNING *`,
      [row.id, normalized.utr],
    );

    await appendPaymentAudit(client, {
      actorEmail: "customer:quote-checkout",
      action: "submit_direct_upi_utr",
      paymentId: String(row.id),
      details: {
        utr: normalized.utr,
        previousUtr: row.utr ? String(row.utr) : null,
        paymentReference: row.provider_order_id ?? null,
        amountPaise: Number(row.amount_paise),
        scheduleId: row.schedule_id ?? null,
        resubmission: status === "review",
        previousClarificationNote: clarificationRequested
          ? row.clarification_note ?? null
          : null,
      },
    });

    await client.query("COMMIT");
    return attemptFromRow({ ...updated.rows[0], has_pending_refund: false });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    if (error instanceof DirectUpiError) throw error;
    if (pgErrorCode(error) === "23505") {
      const constraint = pgConstraint(error);
      if (constraint === "idx_payments_direct_upi_utr_unique") {
        throw new DirectUpiError(
          "This UPI reference has already been submitted for another payment.",
          "DUPLICATE_UTR",
          409,
        );
      }
      throw new DirectUpiError(
        "Could not save this UPI reference. Please try again.",
        "UTR_SAVE_CONFLICT",
        409,
      );
    }
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Cancels a pending direct-UPI attempt before a UTR is submitted. Once a UTR
 * has been submitted the payment must be verified/rejected/refunded through
 * the evidence workflow so money movement is never lost.
 */
export async function cancelDirectUpiPayment(input: {
  token: string;
  paymentId: string;
}): Promise<DirectUpiAttemptView> {
  if (!isUuid(input.token) || !isUuid(input.paymentId)) {
    throw new DirectUpiError("Payment not found.", "NOT_FOUND", 404);
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const row = await loadPaymentForToken(client, input.token, input.paymentId);
    if (!row) {
      throw new DirectUpiError("Payment not found.", "NOT_FOUND", 404);
    }
    if (row.provider !== DIRECT_UPI_PROVIDER) {
      throw new DirectUpiError(
        "This payment is not a direct UPI attempt.",
        "NOT_DIRECT_UPI",
        409,
      );
    }

    const status = String(row.status);
    if (status === "failed" && row.cancelled_at !== null) {
      const alreadyCancelled = attemptFromRow(row);
      await client.query("COMMIT");
      return alreadyCancelled;
    }
    if (status === "paid" || status === "refunded") {
      throw new DirectUpiError(
        "This payment is already settled and cannot be cancelled.",
        "ALREADY_PAID",
        409,
      );
    }
    if (status === "review") {
      throw new DirectUpiError(
        "A UPI reference has already been submitted. The shop will verify it; contact the shop if you need help.",
        "PAYMENT_REFERENCE_SUBMITTED",
        409,
      );
    }
    if (status === "failed") {
      throw new DirectUpiError(
        "This payment attempt is already closed.",
        "PAYMENT_CLOSED",
        409,
      );
    }
    if (status !== "pending") {
      throw new DirectUpiError(
        "This payment cannot be cancelled.",
        "PAYMENT_CLOSED",
        409,
      );
    }

    const updated = await client.query<Record<string, unknown>>(
      `UPDATE payments
          SET status = 'failed',
              cancelled_at = NOW(),
              gateway_status = 'CANCELLED',
              failure_reason = 'Cancelled by customer',
              updated_at = NOW()
        WHERE id = $1 AND status = 'pending'
        RETURNING *`,
      [row.id],
    );
    if (!updated.rowCount) {
      throw new DirectUpiError(
        "This payment changed while cancelling. Please reload.",
        "PAYMENT_CHANGED",
        409,
      );
    }

    await appendPaymentAudit(client, {
      actorEmail: "customer:quote-checkout",
      action: "cancel_direct_upi_payment",
      paymentId: String(row.id),
      details: {
        paymentReference: row.provider_order_id ?? null,
        amountPaise: Number(row.amount_paise),
        scheduleId: row.schedule_id ?? null,
        previousStatus: status,
      },
    });

    await client.query("COMMIT");
    return attemptFromRow({ ...updated.rows[0], has_pending_refund: false });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    if (error instanceof DirectUpiError) throw error;
    if (error instanceof QuotePaymentError) throw error;
    throw error;
  } finally {
    client.release();
  }
}

export type DirectUpiCreditRecord = {
  id: string;
  paymentId: string;
  orderId: string;
  expectedAmountPaise: number;
  creditedAmountPaise: number;
  currency: "INR";
  utr: string;
  bankTransactionReference: string;
  transactionDate: string;
  statementReference: string;
  evidenceType: string;
  notes: string | null;
  verifiedBy: string;
  verifiedAt: string;
};

export type DirectUpiVerificationResult = {
  status: "paid";
  idempotent: boolean;
  paymentId: string;
  creditId: string;
  settlement: SettlementResult | null;
};

function dateOnly(value: unknown): string {
  if (value instanceof Date) {
    // `pg` parses DATE columns as local midnight; use local calendar getters so
    // positive UTC offsets (e.g. IST) never shift the stored transaction date.
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const day = String(value.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
  return String(value ?? "").slice(0, 10);
}

function creditMatchesEvidence(
  credit: Record<string, unknown>,
  evidence: DirectUpiEvidence,
): boolean {
  return (
    String(credit.utr ?? "").toUpperCase() === evidence.utr &&
    Number(credit.credited_amount_paise) === evidence.creditedAmountPaise &&
    String(credit.sbi_transaction_reference ?? "").toUpperCase() ===
      evidence.bankTransactionReference &&
    dateOnly(credit.transaction_date) === evidence.transactionDate &&
    String(credit.statement_reference ?? "") === evidence.statementReference &&
    String(credit.evidence_type ?? "") === evidence.evidenceType
  );
}

/**
 * Verifies that the actual SBI bank credit matches the payment attempt and
 * settles it atomically.
 *
 * Required evidence: matching UTR, exact credited amount, INR currency, SBI
 * bank transaction reference, transaction date and statement/bank evidence.
 * One payment gets at most one immutable credit row; UTR and bank reference are
 * globally unique. Repeating the exact same request is idempotent and never
 * issues a second receipt/project/notification. A browser or customer UTR can
 * never call this path.
 */
export async function verifyDirectUpiPayment(input: {
  paymentId: string;
  actor: FinanceActor;
  utr: string;
  creditedAmountPaise: number;
  bankTransactionReference: string;
  transactionDate: string;
  statementReference: string;
  evidenceType?: string | null;
  notes?: string | null;
  todayIso?: string;
}): Promise<DirectUpiVerificationResult> {
  assertFinancePermission(input.actor, "payments:verify");
  if (!input.actor.email) {
    throw new DirectUpiError("An authenticated admin email is required.", "UNAUTHORIZED", 401);
  }
  if (!isUuid(input.paymentId)) {
    throw new DirectUpiError("Payment not found.", "NOT_FOUND", 404);
  }

  const evidenceCheck = validateDirectUpiEvidence({
    utr: input.utr,
    creditedAmountPaise: input.creditedAmountPaise,
    bankTransactionReference: input.bankTransactionReference,
    transactionDate: input.transactionDate,
    statementReference: input.statementReference,
    evidenceType: input.evidenceType,
    notes: input.notes,
    todayIso: input.todayIso ?? todayIsoInIndia(),
  });
  if (!evidenceCheck.ok) {
    throw new DirectUpiError(evidenceCheck.error, evidenceCheck.code, 400);
  }
  const evidence = evidenceCheck.evidence;

  let settlement: SettlementResult | null = null;
  let creditId = "";
  let idempotent = false;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const found = await client.query<Record<string, unknown>>(
      `SELECT ${ATTEMPT_SELECT_COLUMNS}, o.enquiry_id
         FROM payments p
         JOIN orders o ON o.id = p.order_id
        WHERE p.id = $1
        FOR UPDATE OF p`,
      [input.paymentId],
    );
    const payment = found.rows[0];
    if (!payment) {
      throw new DirectUpiError("Payment not found.", "NOT_FOUND", 404);
    }
    if (payment.provider !== DIRECT_UPI_PROVIDER) {
      throw new DirectUpiError(
        "This endpoint verifies only direct UPI payments.",
        "NOT_DIRECT_UPI",
        409,
      );
    }

    const creditResult = await client.query<Record<string, unknown>>(
      `SELECT * FROM direct_upi_bank_credits WHERE payment_id = $1 LIMIT 1`,
      [input.paymentId],
    );
    const existingCredit = creditResult.rows[0] ?? null;
    const currentStatus = String(payment.status);

    if (existingCredit) {
      if (currentStatus === "paid" && creditMatchesEvidence(existingCredit, evidence)) {
        await client.query("COMMIT");
        idempotent = true;
        creditId = String(existingCredit.id);
        return {
          status: "paid",
          idempotent: true,
          paymentId: input.paymentId,
          creditId,
          settlement: null,
        };
      }
      throw new DirectUpiError(
        currentStatus === "refunded"
          ? "This payment has already been refunded."
          : "This payment has already been verified with different bank-credit evidence.",
        currentStatus === "refunded" ? "ALREADY_REFUNDED" : "ALREADY_PAID",
        409,
      );
    }

    if (currentStatus === "paid") {
      throw new DirectUpiError(
        "This payment is already confirmed.",
        "ALREADY_PAID",
        409,
      );
    }
    if (currentStatus === "refunded") {
      throw new DirectUpiError(
        "This payment has already been refunded.",
        "ALREADY_REFUNDED",
        409,
      );
    }
    if (currentStatus === "failed") {
      throw new DirectUpiError(
        payment.cancelled_at
          ? "This payment attempt was cancelled and cannot be verified."
          : "This payment attempt was rejected and cannot be verified.",
        "PAYMENT_CLOSED",
        409,
      );
    }
    if (currentStatus === "pending") {
      throw new DirectUpiError(
        "The customer has not submitted a UPI reference for this payment yet.",
        "UTR_NOT_SUBMITTED",
        409,
      );
    }
    if (currentStatus !== "review") {
      throw new DirectUpiError(
        "This payment is not awaiting verification.",
        "NOT_AWAITING_REVIEW",
        409,
      );
    }

    const expectedAmountPaise = Number(payment.amount_paise);
    const amountCheck = validateDirectUpiAmountPaise(expectedAmountPaise);
    if (!amountCheck.ok) {
      throw new DirectUpiError(
        "The stored payment amount is invalid and cannot be verified.",
        "INVALID_AMOUNT",
        409,
      );
    }

    const match = validateDirectUpiSettlementMatch({
      expectedAmountPaise,
      currency: String(payment.currency),
      submittedUtr: payment.utr ? String(payment.utr) : null,
      evidence,
    });
    if (!match.ok) {
      throw new DirectUpiError(match.error, match.code, 409);
    }

    const scheduleId = payment.schedule_id ? String(payment.schedule_id) : null;
    if (scheduleId) {
      const scheduleResult = await client.query<{
        id: string;
        status: string;
        amount_paise: string | number;
        currency: string;
      }>(
        `SELECT id, status, amount_paise, currency
           FROM payment_schedules
          WHERE id = $1
          FOR UPDATE`,
        [scheduleId],
      );
      const schedule = scheduleResult.rows[0];
      if (!schedule) {
        throw new DirectUpiError(
          "The milestone for this payment no longer exists.",
          "SCHEDULE_NOT_FOUND",
          409,
        );
      }
      if (schedule.status !== "pending" && schedule.status !== "overdue") {
        throw new DirectUpiError(
          "This milestone is already settled or unavailable.",
          "SCHEDULE_ALREADY_SETTLED",
          409,
        );
      }
      if (
        Number(schedule.amount_paise) !== expectedAmountPaise ||
        schedule.currency !== DIRECT_UPI_CURRENCY
      ) {
        throw new DirectUpiError(
          "The stored milestone amount or currency does not match this payment attempt.",
          "SCHEDULE_MISMATCH",
          409,
        );
      }
      const otherPaid = await client.query(
        `SELECT 1 FROM payments
          WHERE schedule_id = $1 AND status = 'paid' AND id <> $2
          LIMIT 1`,
        [scheduleId, input.paymentId],
      );
      if (otherPaid.rowCount) {
        throw new DirectUpiError(
          "This milestone has already been settled by another verified payment.",
          "SCHEDULE_ALREADY_SETTLED",
          409,
        );
      }
    }

    if (await findDuplicateUtr(client, evidence.utr, input.paymentId)) {
      throw new DirectUpiError(
        "This UTR has already been used for another payment or bank credit.",
        "DUPLICATE_UTR",
        409,
      );
    }
    if (await findDuplicateBankReference(client, evidence.bankTransactionReference)) {
      throw new DirectUpiError(
        "This SBI bank transaction reference has already been used for another payment.",
        "DUPLICATE_BANK_REFERENCE",
        409,
      );
    }

    const insertedCredit = await client.query<{ id: string }>(
      `INSERT INTO direct_upi_bank_credits (
         payment_id, order_id, expected_amount_paise, credited_amount_paise,
         currency, utr, sbi_transaction_reference, transaction_date,
         statement_reference, evidence_type, notes, verified_by
       )
       VALUES ($1, $2, $3, $4, 'INR', $5, $6, $7::date, $8, $9, $10, $11)
       RETURNING id`,
      [
        input.paymentId,
        payment.order_id,
        expectedAmountPaise,
        evidence.creditedAmountPaise,
        evidence.utr,
        evidence.bankTransactionReference,
        evidence.transactionDate,
        evidence.statementReference,
        evidence.evidenceType,
        evidence.notes,
        input.actor.email,
      ],
    );
    creditId = String(insertedCredit.rows[0].id);

    const updated = await client.query(
      `UPDATE payments
          SET status = 'paid',
              confirmed_by = $2,
              confirmed_at = NOW(),
              gateway_status = 'VERIFIED',
              failure_reason = NULL,
              clarification_requested_at = NULL,
              clarification_note = NULL,
              updated_at = NOW()
        WHERE id = $1 AND status = 'review'`,
      [input.paymentId, input.actor.email],
    );
    if (!updated.rowCount) {
      throw new DirectUpiError(
        "This payment changed while verifying. Please reload.",
        "PAYMENT_CHANGED",
        409,
      );
    }

    settlement = await finalizeVerifiedSettlement(
      client,
      input.paymentId,
      input.actor.email,
    );

    await appendPaymentAudit(client, {
      actorEmail: input.actor.email,
      action: "verify_direct_upi_payment",
      paymentId: input.paymentId,
      details: {
        creditId,
        orderId: payment.order_id,
        scheduleId,
        enquiryId: payment.enquiry_id,
        paymentReference: payment.provider_order_id ?? null,
        expectedAmountPaise,
        creditedAmountPaise: evidence.creditedAmountPaise,
        currency: DIRECT_UPI_CURRENCY,
        utr: evidence.utr,
        sbiTransactionReference: evidence.bankTransactionReference,
        transactionDate: evidence.transactionDate,
        statementReference: evidence.statementReference,
        evidenceType: evidence.evidenceType,
        notes: evidence.notes,
        invoiceId: settlement.invoiceId,
        projectId: settlement.projectId,
        fullySettled: settlement.fullySettled,
      },
    });

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    if (error instanceof DirectUpiError) throw error;
    if (error instanceof QuotePaymentError) throw error;
    if (pgErrorCode(error) === "23505") {
      const constraint = pgConstraint(error);
      if (
        constraint === "direct_upi_bank_credits_payment_id_key" ||
        constraint === "idx_direct_upi_bank_credits_payment"
      ) {
        throw new DirectUpiError(
          "This payment already has a bank-credit verification record.",
          "ALREADY_PAID",
          409,
        );
      }
      if (
        constraint === "idx_direct_upi_bank_credits_utr" ||
        constraint === "idx_payments_direct_upi_utr_unique"
      ) {
        throw new DirectUpiError(
          "This UTR has already been used for another payment or bank credit.",
          "DUPLICATE_UTR",
          409,
        );
      }
      if (constraint === "idx_direct_upi_bank_credits_bank_reference") {
        throw new DirectUpiError(
          "This SBI bank transaction reference has already been used for another payment.",
          "DUPLICATE_BANK_REFERENCE",
          409,
        );
      }
      throw new DirectUpiError(
        "Could not record this verification. Please reload and try again.",
        "VERIFICATION_CONFLICT",
        409,
      );
    }
    if (pgErrorCode(error) === "23514") {
      const constraint = pgConstraint(error);
      if (constraint === "direct_upi_bank_credits_exact_amount_chk") {
        throw new DirectUpiError(
          "The credited amount must equal the expected milestone amount exactly.",
          "AMOUNT_MISMATCH",
          409,
        );
      }
      throw new DirectUpiError(
        "The verification evidence does not satisfy the payment contract.",
        "INVALID_VERIFICATION_EVIDENCE",
        409,
      );
    }
    throw error;
  } finally {
    client.release();
  }

  if (!idempotent && settlement) {
    notifyPaymentSettled(settlement);
  }

  return {
    status: "paid",
    idempotent,
    paymentId: input.paymentId,
    creditId,
    settlement,
  };
}

/** Rejects a direct-UPI claim after checking the bank account. UTR stays consumed. */
export async function rejectDirectUpiPayment(input: {
  paymentId: string;
  actor: FinanceActor;
  reason: string;
}): Promise<DirectUpiAttemptView> {
  assertFinancePermission(input.actor, "payments:verify");
  if (!input.actor.email) {
    throw new DirectUpiError("An authenticated admin email is required.", "UNAUTHORIZED", 401);
  }
  if (!isUuid(input.paymentId)) {
    throw new DirectUpiError("Payment not found.", "NOT_FOUND", 404);
  }
  const reason = (input.reason ?? "").trim();
  if (
    reason.length < 3 ||
    reason.length > 500 ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(reason)
  ) {
    throw new DirectUpiError(
      "A rejection reason of 3-500 characters is required.",
      "REJECTION_REASON_REQUIRED",
      400,
    );
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const found = await client.query<Record<string, unknown>>(
      `SELECT ${ATTEMPT_SELECT_COLUMNS}, o.enquiry_id
         FROM payments p
         JOIN orders o ON o.id = p.order_id
        WHERE p.id = $1
        FOR UPDATE OF p`,
      [input.paymentId],
    );
    const payment = found.rows[0];
    if (!payment) {
      throw new DirectUpiError("Payment not found.", "NOT_FOUND", 404);
    }
    if (payment.provider !== DIRECT_UPI_PROVIDER) {
      throw new DirectUpiError(
        "This endpoint handles only direct UPI payments.",
        "NOT_DIRECT_UPI",
        409,
      );
    }
    const status = String(payment.status);
    if (status === "paid" || status === "refunded") {
      throw new DirectUpiError(
        "This payment is already settled and cannot be rejected.",
        "ALREADY_PAID",
        409,
      );
    }
    if (status === "failed") {
      throw new DirectUpiError(
        "This payment attempt is already closed.",
        "PAYMENT_CLOSED",
        409,
      );
    }
    if (status !== "review" && status !== "pending") {
      throw new DirectUpiError(
        "This payment is not awaiting review.",
        "NOT_AWAITING_REVIEW",
        409,
      );
    }

    const updated = await client.query<Record<string, unknown>>(
      `UPDATE payments
          SET status = 'failed',
              failure_reason = $2,
              gateway_status = 'REJECTED',
              confirmed_by = $3,
              clarification_requested_at = NULL,
              clarification_note = NULL,
              updated_at = NOW()
        WHERE id = $1
        RETURNING *`,
      [input.paymentId, reason, input.actor.email],
    );

    await appendPaymentAudit(client, {
      actorEmail: input.actor.email,
      action: "reject_direct_upi_payment",
      paymentId: input.paymentId,
      details: {
        reason,
        previousStatus: status,
        utr: payment.utr ?? null,
        paymentReference: payment.provider_order_id ?? null,
        amountPaise: Number(payment.amount_paise),
        scheduleId: payment.schedule_id ?? null,
        orderId: payment.order_id,
        enquiryId: payment.enquiry_id,
      },
    });

    await client.query("COMMIT");
    return attemptFromRow({ ...updated.rows[0], has_pending_refund: false });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    if (error instanceof DirectUpiError) throw error;
    throw error;
  } finally {
    client.release();
  }
}

/** Requests clarification on a submitted UTR without changing its pending status. */
export async function requestDirectUpiClarification(input: {
  paymentId: string;
  actor: FinanceActor;
  note: string;
}): Promise<DirectUpiAttemptView> {
  assertFinancePermission(input.actor, "payments:verify");
  if (!input.actor.email) {
    throw new DirectUpiError("An authenticated admin email is required.", "UNAUTHORIZED", 401);
  }
  if (!isUuid(input.paymentId)) {
    throw new DirectUpiError("Payment not found.", "NOT_FOUND", 404);
  }
  const note = (input.note ?? "").trim();
  if (
    note.length < 3 ||
    note.length > 500 ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(note)
  ) {
    throw new DirectUpiError(
      "A clarification note of 3-500 characters is required.",
      "CLARIFICATION_NOTE_REQUIRED",
      400,
    );
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const found = await client.query<Record<string, unknown>>(
      `SELECT ${ATTEMPT_SELECT_COLUMNS}, o.enquiry_id
         FROM payments p
         JOIN orders o ON o.id = p.order_id
        WHERE p.id = $1
        FOR UPDATE OF p`,
      [input.paymentId],
    );
    const payment = found.rows[0];
    if (!payment) {
      throw new DirectUpiError("Payment not found.", "NOT_FOUND", 404);
    }
    if (payment.provider !== DIRECT_UPI_PROVIDER) {
      throw new DirectUpiError(
        "This endpoint handles only direct UPI payments.",
        "NOT_DIRECT_UPI",
        409,
      );
    }
    const status = String(payment.status);
    if (status !== "review") {
      throw new DirectUpiError(
        "Only a payment with a submitted UPI reference can be sent for clarification.",
        "NOT_AWAITING_REVIEW",
        409,
      );
    }

    const updated = await client.query<Record<string, unknown>>(
      `UPDATE payments
          SET gateway_status = 'CLARIFICATION_REQUESTED',
              clarification_requested_at = NOW(),
              clarification_note = $2,
              updated_at = NOW()
        WHERE id = $1
        RETURNING *`,
      [input.paymentId, note],
    );

    await appendPaymentAudit(client, {
      actorEmail: input.actor.email,
      action: "request_direct_upi_clarification",
      paymentId: input.paymentId,
      details: {
        note,
        utr: payment.utr ?? null,
        paymentReference: payment.provider_order_id ?? null,
        amountPaise: Number(payment.amount_paise),
        scheduleId: payment.schedule_id ?? null,
        orderId: payment.order_id,
        enquiryId: payment.enquiry_id,
      },
    });

    await client.query("COMMIT");
    return attemptFromRow({ ...updated.rows[0], has_pending_refund: false });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    if (error instanceof DirectUpiError) throw error;
    throw error;
  } finally {
    client.release();
  }
}

export type DirectUpiQueueCredit = {
  id: string;
  creditedAmountPaise: number;
  utr: string;
  bankTransactionReference: string;
  transactionDate: string;
  statementReference: string;
  evidenceType: string;
  notes: string | null;
  verifiedBy: string;
  verifiedAt: string;
};

export type DirectUpiQueueItem = DirectUpiAttemptView & {
  orderId: string;
  enquiryId: string;
  reference: string;
  customerName: string;
  customerPhone: string;
  scheduleId: string | null;
  scheduleLabel: string | null;
  scheduleSequence: number | null;
  confirmedBy: string | null;
  updatedAt: string;
  credit: DirectUpiQueueCredit | null;
};

export type DirectUpiQueueFilter =
  | "all"
  | "awaiting_verification"
  | "pending"
  | "paid"
  | "rejected"
  | "cancelled"
  | "refunded";

const QUEUE_SELECT = `
  ${ATTEMPT_SELECT_COLUMNS},
  e.id AS enquiry_id,
  e.reference AS enquiry_reference,
  e.customer_name,
  e.customer_phone,
  s.label AS schedule_label,
  s.sequence AS schedule_sequence,
  c.id AS credit_id,
  c.credited_amount_paise AS credit_credited_amount_paise,
  c.utr AS credit_utr,
  c.sbi_transaction_reference AS credit_bank_reference,
  c.transaction_date AS credit_transaction_date,
  c.statement_reference AS credit_statement_reference,
  c.evidence_type AS credit_evidence_type,
  c.notes AS credit_notes,
  c.verified_by AS credit_verified_by,
  c.verified_at AS credit_verified_at
`;

function queueItemFromRow(row: Record<string, unknown>): DirectUpiQueueItem {
  const attempt = attemptFromRow(row);
  const hasCredit = Boolean(row.credit_id);
  const credit: DirectUpiQueueCredit | null = hasCredit
    ? {
        id: String(row.credit_id),
        creditedAmountPaise: Number(row.credit_credited_amount_paise),
        utr: String(row.credit_utr ?? ""),
        bankTransactionReference: String(row.credit_bank_reference ?? ""),
        transactionDate: dateOnly(row.credit_transaction_date),
        statementReference: String(row.credit_statement_reference ?? ""),
        evidenceType: String(row.credit_evidence_type ?? ""),
        notes: row.credit_notes ? String(row.credit_notes) : null,
        verifiedBy: String(row.credit_verified_by ?? ""),
        verifiedAt: iso(row.credit_verified_at) ?? new Date(0).toISOString(),
      }
    : null;

  return {
    ...attempt,
    orderId: row.order_id ? String(row.order_id) : "",
    enquiryId: row.enquiry_id ? String(row.enquiry_id) : "",
    reference: row.enquiry_reference ? String(row.enquiry_reference) : "",
    customerName: row.customer_name ? String(row.customer_name) : "",
    customerPhone: row.customer_phone ? String(row.customer_phone) : "",
    scheduleId: row.schedule_id ? String(row.schedule_id) : null,
    scheduleLabel: row.schedule_label ? String(row.schedule_label) : null,
    scheduleSequence:
      row.schedule_sequence === null || row.schedule_sequence === undefined
        ? null
        : Number(row.schedule_sequence),
    confirmedBy: row.confirmed_by ? String(row.confirmed_by) : null,
    updatedAt: iso(row.updated_at) ?? new Date(0).toISOString(),
    credit,
  };
}

function queueFilterSql(filter: DirectUpiQueueFilter): string {
  switch (filter) {
    case "awaiting_verification":
      return `AND p.status = 'review'`;
    case "pending":
      return `AND p.status = 'pending'`;
    case "paid":
      return `AND p.status = 'paid'`;
    case "rejected":
      return `AND p.status = 'failed' AND p.cancelled_at IS NULL`;
    case "cancelled":
      return `AND p.status = 'failed' AND p.cancelled_at IS NOT NULL`;
    case "refunded":
      return `AND p.status = 'refunded'`;
    case "all":
    default:
      return "";
  }
}

export async function loadDirectUpiQueue(input: {
  status?: DirectUpiQueueFilter;
  limit?: number;
} = {}): Promise<DirectUpiQueueItem[]> {
  const filter = input.status ?? "awaiting_verification";
  const limit = Math.min(Math.max(Math.trunc(input.limit ?? 100), 1), 200);
  const result = await pool.query<Record<string, unknown>>(
    `SELECT ${QUEUE_SELECT}
       FROM payments p
       JOIN orders o ON o.id = p.order_id
       JOIN enquiries e ON e.id = o.enquiry_id
       LEFT JOIN payment_schedules s ON s.id = p.schedule_id
       LEFT JOIN direct_upi_bank_credits c ON c.payment_id = p.id
      WHERE p.provider = 'direct_upi'
        ${queueFilterSql(filter)}
      ORDER BY (p.status = 'review') DESC,
               COALESCE(p.utr_submitted_at, p.created_at) DESC
      LIMIT $1`,
    [limit],
  );
  return result.rows.map(queueItemFromRow);
}

export type DirectUpiAuditEntry = {
  id: string;
  actorEmail: string;
  action: string;
  details: Record<string, unknown>;
  createdAt: string;
};

export async function loadDirectUpiHistory(paymentId: string): Promise<{
  payment: DirectUpiQueueItem;
  credit: DirectUpiQueueCredit | null;
  audit: DirectUpiAuditEntry[];
}> {
  if (!isUuid(paymentId)) {
    throw new DirectUpiError("Payment not found.", "NOT_FOUND", 404);
  }
  const result = await pool.query<Record<string, unknown>>(
    `SELECT ${QUEUE_SELECT}
       FROM payments p
       JOIN orders o ON o.id = p.order_id
       JOIN enquiries e ON e.id = o.enquiry_id
       LEFT JOIN payment_schedules s ON s.id = p.schedule_id
       LEFT JOIN direct_upi_bank_credits c ON c.payment_id = p.id
      WHERE p.provider = 'direct_upi' AND p.id = $1
      LIMIT 1`,
    [paymentId],
  );
  if (!result.rowCount) {
    throw new DirectUpiError("Direct UPI payment not found.", "NOT_FOUND", 404);
  }
  const payment = queueItemFromRow(result.rows[0]);

  const auditResult = await pool.query<{
    id: string;
    actor_email: string | null;
    action: string;
    details: Record<string, unknown> | null;
    created_at: Date | string;
  }>(
    `SELECT id, actor_email, action, details, created_at
       FROM audit_logs
      WHERE entity_type = 'payment' AND entity_id = $1
      ORDER BY created_at ASC, id ASC`,
    [paymentId],
  );

  return {
    payment,
    credit: payment.credit,
    audit: auditResult.rows.map((row) => ({
      id: String(row.id),
      actorEmail: row.actor_email ?? "system",
      action: String(row.action),
      details:
        row.details && typeof row.details === "object"
          ? (row.details as Record<string, unknown>)
          : {},
      createdAt: iso(row.created_at) ?? new Date(0).toISOString(),
    })),
  };
}

export {
  directUpiLogicalStateLabel,
  mapDirectUpiLogicalState,
  type DirectUpiLogicalState,
};
