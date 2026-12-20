import "server-only";

import type { PoolClient } from "pg";
import { pool } from "./db";
import {
  effectiveQuoteAmountPaise,
  gatewayOrderIdForAttempt,
  localStatusForEvent,
  localStatusForGatewayStatus,
  matchesPaymentAttempt,
  matchesRequestedCharge,
  paiseToRupees,
  rupeesToPaise,
  type LocalPaymentStatus,
} from "./payment-core";
import {
  allSchedulesSettled,
  ensureDefaultSchedule,
  findPayableSchedule,
  loadScheduleSummary,
  markSchedulePaid,
  type PaymentSchedule,
} from "./payment-schedules";
import {
  getPaymentProvider,
  isPaymentCheckoutAvailable,
} from "./payments/provider";
import { issueInvoiceForPayment } from "./finance";
import { createNotification } from "./notifications";
import { ensureProjectForOrder } from "./projects";
import { isQuotationCheckoutEligible } from "./quotation-core";
import { getQuotationByEnquiryId, type QuotationRecord } from "./quotations";
import {
  buildDirectUpiAttemptView,
  DIRECT_UPI_PROVIDER,
  mapDirectUpiLogicalState,
  type DirectUpiAttemptView,
  type DirectUpiLogicalState,
} from "./direct-upi-core";
import type { YoupiWebhookPayload } from "./youpi";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isQuoteToken(value: string): boolean {
  return UUID_PATTERN.test(value);
}

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

export type QuotePaymentSummary = {
  id: string;
  provider: string | null;
  providerPaymentId: string | null;
  amount: number;
  amountPaise: number;
  status: LocalPaymentStatus;
  logicalState: DirectUpiLogicalState;
  method: string | null;
  utr: string | null;
  checkoutUrl: string | null;
  scheduleId: string | null;
  scheduleLabel: string | null;
  paymentReference: string | null;
  gatewayStatus: string | null;
  failureReason: string | null;
  cancelledAt: string | null;
  clarificationRequestedAt: string | null;
  clarificationNote: string | null;
  utrSubmittedAt: string | null;
  createdAt: string;
  confirmedAt: string | null;
  /** Full direct-UPI lifecycle details when provider = direct_upi. */
  directUpi: DirectUpiAttemptView | null;
};

export type QuoteRecord = {
  id: string;
  reference: string;
  userId: string | null;
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  customerEmail: string | null;
  status: string;
  quoteAmount: number | null;
  quoteAmountPaise: number;
  quoteReply: string | null;
  quoteApprovedAt: string | null;
  quotation: QuotationRecord | null;
  checkoutEligible: boolean;
  checkoutBlockReason: string | null;
  payment: QuotePaymentSummary | null;
  schedules: PaymentSchedule[];
  paidPaise: number;
  outstandingPaise: number;
  nextSchedule: PaymentSchedule | null;
};

/** Loads a sent/approved quotation (or a paid one) by its capability token. */
export async function loadQuoteByToken(token: string): Promise<QuoteRecord | null> {
  if (!isQuoteToken(token)) return null;

  const result = await pool.query(
    `SELECT id, reference, user_id, customer_id, customer_name, customer_phone, customer_email,
            status, quote_amount, quote_reply, quote_approved_at
       FROM enquiries
      WHERE quote_token = $1
        AND status IN ('quotation_sent', 'quotation_in_preparation', 'quoted', 'converted')
      LIMIT 1`,
    [token],
  );

  if (result.rowCount === 0) return null;
  const row = result.rows[0];

  const quotation = await getQuotationByEnquiryId(String(row.id)).catch(() => null);
  const quoteAmountPaise = effectiveQuoteAmountPaise(
    quotation?.currentVersion?.totalPaise ?? null,
    row.quote_amount === null ? null : Number(row.quote_amount),
  );
  const quoteAmount = quoteAmountPaise > 0 ? quoteAmountPaise / 100 : null;

  const eligibility = isQuotationCheckoutEligible({
    hasStructuredQuotation: Boolean(quotation),
    quotationStatus: quotation?.status ?? null,
    customerDecision: quotation?.customerDecision ?? null,
    validUntil: quotation?.validUntil ?? null,
    legacyQuoteApprovedAt: row.quote_approved_at
      ? new Date(row.quote_approved_at).toISOString()
      : null,
    legacyEnquiryStatus: row.status,
  });

  // Existing quotations are backfilled with one full-payment schedule on first
  // read, so the old single-payment flow keeps working without a data fix.
  if (quoteAmountPaise > 0) {
    await ensureDefaultSchedule({ enquiryId: String(row.id), amountPaise: quoteAmountPaise });
  }

  const summary = await loadScheduleSummary(String(row.id), quoteAmountPaise);

  return {
    id: row.id,
    reference: row.reference,
    userId: row.user_id ?? null,
    customerId: row.customer_id ?? null,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    customerEmail: row.customer_email ?? null,
    status: row.status,
    quoteAmount,
    quoteAmountPaise,
    quoteReply: row.quote_reply ?? null,
    quoteApprovedAt: row.quote_approved_at
      ? new Date(row.quote_approved_at).toISOString()
      : null,
    quotation,
    checkoutEligible: eligibility.eligible,
    checkoutBlockReason: eligibility.reason ?? null,
    payment: await loadLatestPayment(row.id),
    schedules: summary.schedules,
    paidPaise: summary.paidPaise,
    outstandingPaise: summary.outstandingPaise,
    nextSchedule: summary.nextSchedule,
  };
}

function mapPaymentRow(row: Record<string, unknown>): QuotePaymentSummary {
  const amountPaise =
    row.amount_paise === null || row.amount_paise === undefined
      ? Math.round(Number(row.amount) * 100)
      : Number(row.amount_paise);
  const status = row.status as LocalPaymentStatus;
  const provider = row.provider ? String(row.provider) : null;
  const createdAt = new Date(row.created_at as string).toISOString();
  const cancelledAt = row.cancelled_at
    ? new Date(row.cancelled_at as string).toISOString()
    : null;
  const clarificationRequestedAt = row.clarification_requested_at
    ? new Date(row.clarification_requested_at as string).toISOString()
    : null;
  const confirmationAt = row.confirmed_at
    ? new Date(row.confirmed_at as string).toISOString()
    : null;
  const utrSubmittedAt = row.utr_submitted_at
    ? new Date(row.utr_submitted_at as string).toISOString()
    : null;
  const hasPendingRefund = Boolean(row.has_pending_refund);
  const logicalState = mapDirectUpiLogicalState({
    status,
    cancelledAt,
    hasPendingRefund,
  });
  const paymentReference = row.provider_order_id ? String(row.provider_order_id) : null;
  const upiUri = row.checkout_url ? String(row.checkout_url) : null;
  const directUpi =
    provider === DIRECT_UPI_PROVIDER
      ? buildDirectUpiAttemptView({
          paymentId: String(row.id),
          orderId: row.order_id ? String(row.order_id) : null,
          scheduleId: row.schedule_id ? String(row.schedule_id) : null,
          paymentReference,
          providerPaymentId: row.provider_payment_id
            ? String(row.provider_payment_id)
            : null,
          amountPaise,
          rawStatus: status,
          hasPendingRefund,
          cancelledAt,
          utr: row.utr ? String(row.utr) : null,
          upiUri,
          upiVpa: row.upi_vpa ? String(row.upi_vpa) : null,
          payeeName: row.upi_payee_name ? String(row.upi_payee_name) : null,
          gatewayStatus: row.gateway_status ? String(row.gateway_status) : null,
          failureReason: row.failure_reason ? String(row.failure_reason) : null,
          clarificationRequestedAt,
          clarificationNote: row.clarification_note
            ? String(row.clarification_note)
            : null,
          createdAt,
          utrSubmittedAt,
          confirmedAt: confirmationAt,
        })
      : null;

  return {
    id: String(row.id),
    provider,
    providerPaymentId: row.provider_payment_id ? String(row.provider_payment_id) : null,
    amount: Number(row.amount),
    amountPaise,
    status,
    logicalState,
    method: row.method ? String(row.method) : null,
    utr: row.utr ? String(row.utr) : null,
    checkoutUrl: upiUri,
    scheduleId: row.schedule_id ? String(row.schedule_id) : null,
    scheduleLabel: row.schedule_label ? String(row.schedule_label) : null,
    paymentReference,
    gatewayStatus: row.gateway_status ? String(row.gateway_status) : null,
    failureReason: row.failure_reason ? String(row.failure_reason) : null,
    cancelledAt,
    clarificationRequestedAt,
    clarificationNote: row.clarification_note
      ? String(row.clarification_note)
      : null,
    utrSubmittedAt,
    createdAt,
    confirmedAt: confirmationAt,
    directUpi,
  };
}

async function loadLatestPayment(enquiryId: string): Promise<QuotePaymentSummary | null> {
  const result = await pool.query(
    `SELECT p.id, p.order_id, p.provider, p.provider_payment_id, p.provider_order_id,
            p.amount, p.amount_paise, p.status, p.method, p.utr, p.checkout_url,
            p.gateway_status, p.failure_reason, p.upi_vpa, p.upi_payee_name,
            p.cancelled_at, p.clarification_requested_at, p.clarification_note,
            p.utr_submitted_at, p.schedule_id, p.created_at, p.confirmed_at,
            s.label AS schedule_label,
            EXISTS (
              SELECT 1 FROM payment_refunds r
               WHERE r.payment_id = p.id AND r.status IN ('requested', 'approved')
            ) AS has_pending_refund
       FROM payments p
       JOIN orders o ON o.id = p.order_id
       LEFT JOIN payment_schedules s ON s.id = p.schedule_id
      WHERE o.enquiry_id = $1
      ORDER BY p.created_at DESC
      LIMIT 1`,
    [enquiryId],
  );

  if (result.rowCount === 0) return null;
  return mapPaymentRow(result.rows[0]);
}

/**
 * One order row per enquiry, created on the first payment attempt.
 *
 * An advisory lock serialises concurrent first attempts. The unique index on
 * `orders(enquiry_id)` is the database-level backstop.
 */
export async function ensureQuotePaymentOrder(quote: QuoteRecord): Promise<string> {
  if (quote.quoteAmountPaise <= 0) {
    throw new Error("This quotation has no approved amount.");
  }

  const amount = paiseToRupees(quote.quoteAmountPaise);
  const baseGatewayOrderId = `MMH-Q-${quote.reference}`;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [quote.id]);

    const existing = await client.query(
      `SELECT id FROM orders WHERE enquiry_id = $1 ORDER BY created_at ASC LIMIT 1`,
      [quote.id],
    );

    if (existing.rowCount) {
      const orderId = String(existing.rows[0].id);
      await client.query(
        `UPDATE orders
            SET amount = $2,
                gateway_order_id = COALESCE(gateway_order_id, $3),
                updated_at = NOW()
          WHERE id = $1`,
        [orderId, amount, baseGatewayOrderId],
      );
      await client.query("COMMIT");
      return orderId;
    }

    const inserted = await client.query(
      `INSERT INTO orders (enquiry_id, customer_id, amount, status, gateway_order_id)
       VALUES ($1, $2, $3, 'pending', $4)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [quote.id, quote.customerId, amount, baseGatewayOrderId],
    );

    if (inserted.rowCount) {
      await client.query("COMMIT");
      return String(inserted.rows[0].id);
    }

    // A concurrent request won the insert.
    const raced = await client.query(
      `SELECT id FROM orders WHERE enquiry_id = $1 ORDER BY created_at ASC LIMIT 1`,
      [quote.id],
    );
    await client.query("COMMIT");
    return String(raced.rows[0].id);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export class QuotePaymentError extends Error {
  readonly code: string;
  readonly httpStatus: number;

  constructor(message: string, code: string, httpStatus: number) {
    super(message);
    this.name = "QuotePaymentError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

/**
 * Returns the gateway `orderId` for the attempt about to be created.
 *
 * The gateway keys idempotency on this id, so resuming an open attempt must keep
 * its id. A closed (failed/rejected/expired) attempt is superseded with a new
 * suffix so the gateway opens a fresh session instead of replaying the old one.
 */
async function resolveGatewayOrderId(
  scheduleId: string,
  baseGatewayOrderId: string,
): Promise<string> {
  const attempts = await pool.query<{ status: string; provider_order_id: string }>(
    `SELECT status, provider_order_id
       FROM payments
      WHERE schedule_id = $1 AND provider_order_id IS NOT NULL
      ORDER BY created_at DESC`,
    [scheduleId],
  );

  const latest = attempts.rows[0];
  if (latest && (latest.status === "pending" || latest.status === "review")) {
    return latest.provider_order_id;
  }

  return gatewayOrderIdForAttempt(baseGatewayOrderId, attempts.rows.length + 1);
}

/**
 * Starts (or resumes) the online payment for one milestone of an approved
 * quotation.
 *
 * The amount is read from the payment schedule, never from the request body.
 * YOUPI treats `orderId` as the idempotency key, so pressing Pay twice resumes
 * the same session instead of creating a second charge.
 */
export async function startQuotePayment(input: {
  quote: QuoteRecord;
  returnUrl: string;
  scheduleId?: string | null;
}): Promise<{
  checkoutUrl: string;
  paymentId: string;
  status: LocalPaymentStatus;
  scheduleId: string;
  amountPaise: number;
}> {
  const { quote } = input;

  if (!isPaymentCheckoutAvailable()) {
    throw new QuotePaymentError(
      "Online payment is not available right now.",
      "PAYMENTS_UNAVAILABLE",
      503,
    );
  }

  if (!quote.checkoutEligible) {
    throw new QuotePaymentError(
      quote.checkoutBlockReason || "This quotation must be approved before payment.",
      "QUOTATION_NOT_ELIGIBLE",
      409,
    );
  }

  if (quote.status === "converted" || quote.outstandingPaise <= 0) {
    throw new QuotePaymentError("This quotation is already paid.", "ALREADY_PAID", 409);
  }

  const schedule =
    (input.scheduleId
      ? quote.schedules.find((item) => item.id === input.scheduleId)
      : quote.nextSchedule) ??
    (input.scheduleId
      ? null
      : await findPayableSchedule({ enquiryId: quote.id }));

  if (!schedule) {
    const waiting = quote.schedules.some(
      (item) =>
        (item.status === "pending" || item.status === "overdue") && item.enabledAt === null,
    );
    throw new QuotePaymentError(
      waiting
        ? "The next construction stage is not open for payment yet. The shop will enable it when the work reaches that stage."
        : "This payment milestone is not available.",
      waiting ? "SCHEDULE_NOT_ENABLED" : "SCHEDULE_NOT_PAYABLE",
      409,
    );
  }

  if (schedule.status === "paid" || schedule.status === "waived") {
    throw new QuotePaymentError(
      "This milestone has already been settled.",
      "SCHEDULE_SETTLED",
      409,
    );
  }

  if (schedule.enabledAt === null) {
    throw new QuotePaymentError(
      "This construction stage is not open for payment yet. The shop will enable it when the work reaches that stage.",
      "SCHEDULE_NOT_ENABLED",
      409,
    );
  }

  if (quote.payment?.status === "review" && quote.payment.scheduleId === schedule.id) {
    throw new QuotePaymentError(
      "A payment reference has already been submitted for this milestone. The shop is verifying it.",
      "PAYMENT_AWAITING_VERIFICATION",
      409,
    );
  }

  const orderId = await ensureQuotePaymentOrder(quote);
  await ensureDefaultSchedule({
    enquiryId: quote.id,
    amountPaise: quote.quoteAmountPaise,
    orderId,
  });

  const amountPaise = schedule.amountPaise;
  const amount = paiseToRupees(amountPaise);
  const baseGatewayOrderId = `MMH-Q-${quote.reference}-S${schedule.sequence}-${amountPaise}`;
  const gatewayOrderId = await resolveGatewayOrderId(schedule.id, baseGatewayOrderId);

  const provider = getPaymentProvider();
  const gateway = await provider.createPayment({
    orderId: gatewayOrderId,
    amount,
    amountPaise,
    customerName: quote.customerName,
    customerPhone: quote.customerPhone,
    customerEmail: quote.customerEmail ?? undefined,
    description: `Quotation ${quote.reference} · ${schedule.label}`,
    returnUrl: input.returnUrl,
    metadata: {
      enquiryId: quote.id,
      reference: quote.reference,
      scheduleId: schedule.id,
      milestone: schedule.milestoneKey,
    },
  });

  if (!gateway.checkoutUrl) {
    throw new QuotePaymentError(
      "The payment gateway did not return a checkout link.",
      "NO_CHECKOUT_URL",
      502,
    );
  }

  // The gateway is trusted to move money, not to redefine what we asked for.
  // Refuse to persist an attempt whose order, amount or currency differs from
  // the milestone we sent, so a misconfigured or compromised gateway cannot
  // record a charge the customer never approved.
  if (!matchesRequestedCharge(gateway, {
    orderId: gatewayOrderId,
    amountPaise,
    currency: "INR",
  })) {
    throw new QuotePaymentError(
      "The payment gateway returned a payment that does not match this milestone.",
      "GATEWAY_MISMATCH",
      502,
    );
  }

  const status = localStatusForGatewayStatus(gateway.status);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // A retry supersedes the previous open attempt for this milestone only.
    await client.query(
      `UPDATE payments
          SET status = 'failed',
              failure_reason = 'Superseded by a newer payment attempt',
              updated_at = NOW()
        WHERE schedule_id = $1
          AND status IN ('pending', 'review')
          AND (provider_payment_id IS NULL OR provider_payment_id <> $2)`,
      [schedule.id, gateway.paymentId],
    );

    await client.query(
      `INSERT INTO payments (
         order_id, schedule_id, provider, provider_payment_id, provider_order_id,
         amount, amount_paise, currency, status, method, checkout_url, gateway_status
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'INR', $8, $9, $10, $11)
       ON CONFLICT (provider_payment_id) DO UPDATE SET
         schedule_id = EXCLUDED.schedule_id,
         provider_order_id = EXCLUDED.provider_order_id,
         amount = EXCLUDED.amount,
         amount_paise = EXCLUDED.amount_paise,
         status = EXCLUDED.status,
         method = EXCLUDED.method,
         checkout_url = EXCLUDED.checkout_url,
         gateway_status = EXCLUDED.gateway_status,
         utr = CASE WHEN payments.status = 'failed' THEN NULL ELSE payments.utr END,
         failure_reason = CASE WHEN payments.status = 'failed' THEN NULL ELSE payments.failure_reason END,
         settlement_state = CASE WHEN payments.status = 'failed' THEN NULL ELSE payments.settlement_state END,
         updated_at = NOW()`,
      [
        orderId,
        schedule.id,
        provider.id,
        gateway.paymentId,
        gatewayOrderId,
        amount,
        amountPaise,
        status,
        gateway.method ?? provider.defaultMethod(),
        gateway.checkoutUrl,
        gateway.status,
      ],
    );

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  return { checkoutUrl: gateway.checkoutUrl, paymentId: gateway.paymentId, status, scheduleId: schedule.id, amountPaise };
}

/**
 * Reconciles an open payment against the gateway. Called when the customer
 * returns from checkout and while the quote page polls, so a webhook that never
 * arrived cannot leave the customer staring at "pending" forever.
 */
export async function syncOpenPayment(quote: QuoteRecord): Promise<QuotePaymentSummary | null> {
  const payment = quote.payment;
  if (!payment || !payment.providerPaymentId) return payment;
  // Direct UPI is fulfilled by a bank credit verified by an operator, not by a
  // gateway status poll. Never call a gateway for these attempts.
  if (payment.provider === DIRECT_UPI_PROVIDER) return payment;
  if (payment.status !== "pending" && payment.status !== "review") return payment;
  if (!isPaymentCheckoutAvailable()) return payment;

  const gateway = await getPaymentProvider()
    .getPayment(payment.providerPaymentId)
    .catch(() => null);
  if (!gateway) return payment;

  const expected = await pool.query<{
    provider_payment_id: string | null;
    provider_order_id: string | null;
    amount_paise: string | number;
    currency: string;
  }>(
    `SELECT provider_payment_id, provider_order_id, amount_paise, currency
       FROM payments
      WHERE id = $1
      LIMIT 1`,
    [payment.id],
  );
  const expectedRow = expected.rows[0];
  if (
    !expectedRow?.provider_payment_id ||
    !expectedRow.provider_order_id ||
    !matchesPaymentAttempt(gateway, {
      paymentId: expectedRow.provider_payment_id,
      orderId: expectedRow.provider_order_id,
      amountPaise: Number(expectedRow.amount_paise),
      currency: expectedRow.currency,
    })
  ) {
    console.error("YOUPI status response did not match the stored payment attempt:", payment.id);
    return payment;
  }

  const status = localStatusForGatewayStatus(gateway.status);

  // A webhook is authoritative once the UTR is recorded; never downgrade review.
  if (payment.status === "review" && (status === "pending" || status === "failed")) {
    return payment;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    await client.query(
      `UPDATE payments
          SET status = $2,
              gateway_status = $3,
              settlement_state = COALESCE($4, settlement_state),
              checkout_url = COALESCE($5, checkout_url),
              updated_at = NOW()
        WHERE id = $1`,
      [payment.id, status, gateway.status, gateway.settlementState ?? null, gateway.checkoutUrl ?? null],
    );

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  return { ...payment, status };
}

export type WebhookResult = {
  duplicate: boolean;
  applied: boolean;
  paymentId: string | null;
};

/**
 * Applies a verified YOUPI webhook exactly once.
 *
 * `deliveryId` is the deduplication key. YOUPI retries a delivery when the
 * response is lost, so the same payload can legitimately arrive several times.
 */
export async function applyYoupiWebhook(
  payload: YoupiWebhookPayload,
  deliveryId: string,
): Promise<WebhookResult> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const recorded = await client.query(
      `INSERT INTO payment_webhook_events (
         delivery_id, provider, event, gateway_payment_id, gateway_order_id, payload
       )
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (delivery_id) DO NOTHING
       RETURNING delivery_id`,
      [
        deliveryId,
        getPaymentProvider().id,
        payload.event,
        payload.paymentId,
        payload.orderId,
        JSON.stringify(payload),
      ],
    );

    if (recorded.rowCount === 0) {
      await client.query("ROLLBACK");
      return { duplicate: true, applied: false, paymentId: payload.paymentId };
    }

    const status = localStatusForEvent(payload.event);
    const utr = payload.utr?.trim() || null;

    const existing = await client.query(
            `SELECT p.id, p.order_id, p.provider, p.amount, p.amount_paise,
              p.currency, p.provider_order_id, o.gateway_order_id
         FROM payments p
         JOIN orders o ON o.id = p.order_id
        WHERE p.provider_payment_id = $1
        FOR UPDATE`,
      [payload.paymentId],
    );

    if (existing.rowCount === 0) {
      await client.query("COMMIT");
      return { duplicate: false, applied: false, paymentId: payload.paymentId };
    }

    const payment = existing.rows[0];

    // A signed event may only move the attempt it names, for the amount and
    // order we asked for, in the currency we asked for.
    const expectedPaise =
      payment.amount_paise === null
        ? Math.round(Number(payment.amount) * 100)
        : Number(payment.amount_paise);
    const expectedOrder = payment.provider_order_id ?? payment.gateway_order_id;
    if (
      payment.provider !== "youpi" ||
      !expectedOrder ||
      !matchesPaymentAttempt(
        {
          paymentId: payload.paymentId,
          orderId: payload.orderId,
          amountPaise: payload.amountPaise,
          currency: payload.currency,
        },
        {
          paymentId: payload.paymentId,
          orderId: expectedOrder,
          amountPaise: expectedPaise,
          currency: String(payment.currency),
        },
      )
    ) {
      await client.query("COMMIT");
      console.error("YOUPI webhook did not match the stored payment attempt:", payload.paymentId);
      return { duplicate: false, applied: false, paymentId: payload.paymentId };
    }

    const updated = await client.query(
      `UPDATE payments
          SET status = CASE WHEN status IN ('paid', 'refunded') THEN status ELSE $2 END,
              utr = COALESCE(NULLIF($3, ''), utr),
              gateway_status = $4,
              settlement_state = COALESCE($5, settlement_state),
              failure_reason = CASE
                                 WHEN status IN ('paid', 'refunded') THEN failure_reason
                                 WHEN $2 = 'failed' THEN $4
                                 ELSE failure_reason
                               END,
              raw_payload = $6,
              updated_at = NOW()
        WHERE id = $1
        RETURNING id, order_id`,
      [
        payment.id,
        status,
        utr,
        payload.event,
        payload.settlementState ?? null,
        JSON.stringify(payload),
      ],
    );

    await client.query("COMMIT");
    return {
      duplicate: false,
      applied: Boolean(updated.rowCount),
      paymentId: payload.paymentId,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export type SettlementResult = {
  invoiceId: string;
  projectId: string;
  fullySettled: boolean;
  notification: {
    userId: string | null;
    customerId: string | null;
    customerEmail: string | null;
    reference: string;
    quoteToken: string | null;
    amountPaise: number;
  };
};

/**
 * Marks the milestone settled and advances the order/enquiry only when every
 * milestone is paid.
 *
 * Everything financial happens inside the caller's transaction: the schedule,
 * order/enquiry state, receipt/invoice and project record either all commit or
 * all roll back. A failure is never swallowed, so a customer cannot be marked
 * paid without the documents and project that make that state usable. The
 * function is safe to call more than once because each step is idempotent.
 */
export async function finalizeVerifiedSettlement(
  client: PoolClient,
  paymentId: string,
  actorEmail: string,
): Promise<SettlementResult> {
  const found = await client.query<{
    order_id: string;
    schedule_id: string | null;
    enquiry_id: string;
    amount_paise: string | number;
    user_id: string | null;
    customer_id: string | null;
    customer_email: string | null;
    reference: string;
    quote_token: string | null;
  }>(
    `SELECT p.order_id, p.schedule_id, o.enquiry_id, p.amount_paise,
            e.user_id, e.customer_id, e.customer_email, e.reference, e.quote_token
       FROM payments p
       JOIN orders o ON o.id = p.order_id
       JOIN enquiries e ON e.id = o.enquiry_id
      WHERE p.id = $1`,
    [paymentId],
  );
  if (!found.rowCount) {
    throw new QuotePaymentError(
      "Payment not found while settling.",
      "PAYMENT_NOT_FOUND",
      404,
    );
  }

  const {
    order_id: orderId,
    schedule_id: scheduleId,
    enquiry_id: enquiryId,
    amount_paise: amountPaise,
    user_id: userId,
    customer_id: customerId,
    customer_email: customerEmail,
    reference,
    quote_token: quoteToken,
  } = found.rows[0];

  if (scheduleId) {
    await markSchedulePaid(client, String(scheduleId));
  }

  const settled = await allSchedulesSettled(client, String(enquiryId));

  if (settled) {
    await client.query(
      `UPDATE orders SET status = 'confirmed', updated_at = NOW()
        WHERE id = $1
          AND status <> 'confirmed'`,
      [orderId],
    );
    await client.query(
      `UPDATE enquiries SET status = 'converted', updated_at = NOW()
        WHERE id = $1 AND status IN ('quoted', 'quotation_sent')`,
      [enquiryId],
    );
  } else {
    await client.query(
      `UPDATE orders SET status = 'processing', updated_at = NOW()
        WHERE id = $1
          AND status IN ('pending', 'refunded', 'confirmed')`,
      [orderId],
    );
    await client.query(
      `UPDATE enquiries SET status = 'quoted', updated_at = NOW()
        WHERE id = $1 AND status = 'converted'`,
      [enquiryId],
    );
  }

  // Confirmation is a bank-verification decision. Reconciliation against a
  // statement is a separate control and requires its own evidence, so it is not
  // inferred here.
  const invoiceId = await issueInvoiceForPayment(client, {
    paymentId,
    docType: settled ? "tax_invoice" : "receipt",
  });
  if (!invoiceId) {
    throw new Error("Could not issue a receipt for the confirmed payment.");
  }

  const projectId = await ensureProjectForOrder(client, {
    orderId: String(orderId),
    actorEmail,
  });
  if (!projectId) {
    throw new Error("Could not create the project for the confirmed order.");
  }

  await client.query(
    `INSERT INTO audit_logs (actor_email, action, entity_type, entity_id, details)
     VALUES ($1, 'settle_payment', 'payment', $2, $3)`,
    [
      actorEmail,
      paymentId,
      JSON.stringify({
        scheduleId: scheduleId ?? null,
        enquiryId,
        invoiceId,
        projectId,
        fullySettled: settled,
      }),
    ],
  );

  return {
    invoiceId,
    projectId,
    fullySettled: settled,
    notification: {
      userId,
      customerId,
      customerEmail,
      reference,
      quoteToken,
      amountPaise: Number(amountPaise),
    },
  };
}

/** Sends the post-commit customer notification for a verified settlement. */
export function notifyPaymentSettled(result: SettlementResult): void {
  void createNotification({
    userId: result.notification.userId,
    customerId: result.notification.customerId,
    recipientEmail: result.notification.customerEmail,
    eventType: result.fullySettled ? "order_confirmed" : "payment_successful",
    title: result.fullySettled
      ? `Payment verified & order confirmed (${result.notification.reference})`
      : `Milestone payment verified (${result.notification.reference})`,
    message: `Payment of ₹${paiseToRupees(result.notification.amountPaise)} has been verified. Your receipt and project status are available in your dashboard.`,
    link: result.notification.quoteToken
      ? `/quote/${result.notification.quoteToken}`
      : "/account",
  });
}

export type AdminPayment = QuotePaymentSummary & {
  orderId: string;
  enquiryId: string;
  reference: string;
  customerName: string;
  customerPhone: string;
  scheduleSequence: number | null;
  reconciliationStatus: string;
  bankReference: string | null;
  reconciliationNotes: string | null;
  invoiceId: string | null;
  refundedPaise: number;
  pendingRefund: {
    id: string;
    amountPaise: number;
    reason: string;
    requestedBy: string | null;
  } | null;
};

export async function loadAdminPayments(filter: {
  status?: LocalPaymentStatus | "all";
  enquiryId?: string;
  limit?: number;
} = {}): Promise<AdminPayment[]> {
  const values: unknown[] = [];
  const where: string[] = [];

  if (filter.enquiryId) {
    if (!isUuid(filter.enquiryId)) return [];
    values.push(filter.enquiryId);
    where.push(`o.enquiry_id = $${values.length}`);
  }
  if (filter.status && filter.status !== "all") {
    values.push(filter.status);
    where.push(`p.status = $${values.length}`);
  }

  values.push(Math.min(filter.limit ?? 100, 200));

  const result = await pool.query(
    `SELECT p.id, p.order_id, p.provider, p.provider_payment_id, p.provider_order_id,
            p.amount, p.amount_paise, p.status, p.method, p.utr, p.checkout_url,
            p.gateway_status, p.failure_reason, p.upi_vpa, p.upi_payee_name,
            p.cancelled_at, p.clarification_requested_at, p.clarification_note,
            p.utr_submitted_at, p.schedule_id, p.created_at, p.confirmed_at,
            p.reconciliation_status, p.bank_reference, p.reconciliation_notes,
            s.label AS schedule_label, s.sequence AS schedule_sequence,
            o.enquiry_id, e.reference, e.customer_name, e.customer_phone,
            EXISTS (
              SELECT 1 FROM payment_refunds r
               WHERE r.payment_id = p.id AND r.status IN ('requested', 'approved')
            ) AS has_pending_refund,
            (SELECT i.id FROM invoices i WHERE i.payment_id = p.id LIMIT 1) AS invoice_id,
            (SELECT json_build_object(
                      'id', r.id,
                      'amountPaise', r.amount_paise,
                      'reason', r.reason,
                      'requestedBy', r.requested_by
                    )
               FROM payment_refunds r
              WHERE r.payment_id = p.id AND r.status IN ('requested', 'approved')
              ORDER BY r.created_at ASC LIMIT 1) AS pending_refund,
            COALESCE((SELECT SUM(r.amount_paise) FROM payment_refunds r WHERE r.payment_id = p.id AND r.status IN ('approved', 'processed')), 0)::bigint AS refunded_paise
       FROM payments p
       JOIN orders o ON o.id = p.order_id
       JOIN enquiries e ON e.id = o.enquiry_id
       LEFT JOIN payment_schedules s ON s.id = p.schedule_id
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY p.created_at DESC
      LIMIT $${values.length}`,
    values,
  );

  return result.rows.map((row) => ({
    ...mapPaymentRow(row),
    orderId: String(row.order_id),
    enquiryId: String(row.enquiry_id),
    reference: String(row.reference),
    customerName: String(row.customer_name),
    customerPhone: String(row.customer_phone),
    scheduleSequence:
      row.schedule_sequence === null || row.schedule_sequence === undefined
        ? null
        : Number(row.schedule_sequence),
    reconciliationStatus: String(row.reconciliation_status ?? "unreconciled"),
    bankReference: row.bank_reference ? String(row.bank_reference) : null,
    reconciliationNotes: row.reconciliation_notes
      ? String(row.reconciliation_notes)
      : null,
    invoiceId: row.invoice_id ? String(row.invoice_id) : null,
    refundedPaise: Number(row.refunded_paise ?? 0),
    pendingRefund: row.pending_refund
      ? {
          id: String(row.pending_refund.id),
          amountPaise: Number(row.pending_refund.amountPaise),
          reason: String(row.pending_refund.reason),
          requestedBy: row.pending_refund.requestedBy
            ? String(row.pending_refund.requestedBy)
            : null,
        }
      : null,
  }));
}

/**
 * Records the shop's decision after checking the receiving bank account.
 * Approving marks the milestone settled; the quotation converts only when every
 * milestone is paid.
 */
export async function confirmPayment(input: {
  paymentId: string;
  decision: "verified" | "rejected";
  actorEmail: string;
  notes?: string;
}): Promise<{ status: LocalPaymentStatus }> {
  if (!isUuid(input.paymentId)) {
    throw new QuotePaymentError("Payment not found.", "NOT_FOUND", 404);
  }

  let settlement: SettlementResult | null = null;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const found = await client.query(
      `SELECT p.id, p.order_id, p.provider, p.status, p.amount, p.utr, p.method, p.schedule_id
         FROM payments p
        WHERE p.id = $1
        FOR UPDATE`,
      [input.paymentId],
    );

    if (found.rowCount === 0) {
      await client.query("ROLLBACK");
      throw new QuotePaymentError("Payment not found.", "NOT_FOUND", 404);
    }

    const payment = found.rows[0];

    // Direct-UPI attempts must always pass through the evidence-backed
    // verification queue (UTR + actual credited amount + SBI reference +
    // statement evidence). This legacy confirmation path must never bypass it.
    if (payment.provider === DIRECT_UPI_PROVIDER) {
      await client.query("ROLLBACK");
      throw new QuotePaymentError(
        "Direct UPI payments must be verified with bank-credit evidence in the direct UPI verification queue.",
        "DIRECT_UPI_VERIFICATION_REQUIRED",
        409,
      );
    }

    if (payment.status === "paid") {
      await client.query("ROLLBACK");
      throw new QuotePaymentError("This payment is already confirmed.", "ALREADY_PAID", 409);
    }

    if (payment.status === "failed" || payment.status === "refunded") {
      await client.query("ROLLBACK");
      throw new QuotePaymentError(
        "This attempt is closed and cannot be confirmed. Ask the customer to retry.",
        "PAYMENT_CLOSED",
        409,
      );
    }

    const counterMethod = ["COD", "CASH_COUNTER", "CARD_COUNTER"].includes(
      String(payment.method ?? ""),
    );
    if (
      input.decision === "verified" &&
      payment.status !== "review" &&
      !(payment.status === "pending" && counterMethod)
    ) {
      await client.query("ROLLBACK");
      throw new QuotePaymentError(
        "Only a payment with a submitted UPI reference can be confirmed.",
        "NOT_AWAITING_REVIEW",
        409,
      );
    }

    if (input.decision === "verified") {
      await client.query(
        `UPDATE payments
            SET status = 'paid', confirmed_by = $2, confirmed_at = NOW(),
                failure_reason = NULL, updated_at = NOW()
          WHERE id = $1`,
        [payment.id, input.actorEmail],
      );
      settlement = await finalizeVerifiedSettlement(client, String(payment.id), input.actorEmail);
    } else {
      await client.query(
        `UPDATE payments
            SET status = 'failed',
                failure_reason = $2,
                confirmed_by = $3,
                updated_at = NOW()
          WHERE id = $1`,
        [payment.id, input.notes?.slice(0, 500) || "Rejected after bank review", input.actorEmail],
      );
    }

    await client.query(
      `INSERT INTO audit_logs (actor_email, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'payment', $3, $4)`,
      [
        input.actorEmail,
        input.decision === "verified" ? "confirm_payment" : "reject_payment",
        payment.id,
        JSON.stringify({
          orderId: payment.order_id,
          scheduleId: payment.schedule_id ?? null,
          amount: payment.amount,
          utr: payment.utr,
          notes: input.notes ?? null,
          invoiceId: settlement?.invoiceId ?? null,
          projectId: settlement?.projectId ?? null,
          fullySettled: settlement?.fullySettled ?? false,
        }),
      ],
    );

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  if (settlement) {
    notifyPaymentSettled(settlement);
  }

  return { status: input.decision === "verified" ? "paid" : "failed" };
}

/** Kept for callers that need the rupee representation of a schedule amount. */
export function scheduleAmountToRupees(amountPaise: number): string {
  return paiseToRupees(amountPaise);
}

export { rupeesToPaise };
