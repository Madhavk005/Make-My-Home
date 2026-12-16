import "server-only";

import type { PoolClient } from "pg";
import { pool } from "@/lib/db";
import {
  isReconciliationStatus,
  validateReconciliation,
  validateRefundApproval,
  validateRefundRejection,
  validateRefundRequest,
  type ReconciliationStatus,
} from "@/lib/finance-core";
import { createNotification } from "@/lib/notifications";
import { paiseToRupees } from "@/lib/payment-core";
import {
  allSchedulesSettled,
  reverseScheduleForRefund,
} from "@/lib/payment-schedules";
import { cancelProjectForRefundedOrder } from "@/lib/projects";

export type InvoiceRecord = {
  id: string;
  invoiceNumber: string;
  orderId: string;
  enquiryId: string;
  paymentId: string | null;
  quotationVersionId: string | null;
  docType: "proforma" | "tax_invoice" | "receipt";
  subtotalPaise: number;
  taxPaise: number;
  discountPaise: number;
  totalPaise: number;
  paidPaise: number;
  currency: string;
  customerName: string;
  customerPhone: string | null;
  customerEmail: string | null;
  customerLocation: string | null;
  issuedAt: string;
};

/**
 * Generates a payment receipt (or tax invoice if quotation is fully settled)
 * inside an active transaction. Idempotent per `paymentId`.
 */
export async function issueInvoiceForPayment(
  client: PoolClient,
  input: { paymentId: string; docType?: "receipt" | "tax_invoice" },
): Promise<string | null> {
  const existing = await client.query<{ id: string }>(
    `SELECT id FROM invoices WHERE payment_id = $1 LIMIT 1`,
    [input.paymentId],
  );
  if (existing.rowCount) {
    return existing.rows[0].id;
  }

  const rowRes = await client.query<{
    order_id: string;
    enquiry_id: string;
    amount_paise: string | number;
    customer_name: string;
    customer_phone: string;
    customer_email: string | null;
    customer_location: string | null;
    quote_amount: string | number | null;
    current_version_id: string | null;
    subtotal_paise: string | number | null;
    tax_paise: string | number | null;
    discount_paise: string | number | null;
    total_paise: string | number | null;
  }>(
    `SELECT p.order_id, o.enquiry_id, p.amount_paise,
            e.customer_name, e.customer_phone, e.customer_email, e.customer_location,
            e.quote_amount,
            q.current_version_id,
            qv.subtotal_paise, qv.tax_paise, qv.discount_paise, qv.total_paise
       FROM payments p
       JOIN orders o ON o.id = p.order_id
       JOIN enquiries e ON e.id = o.enquiry_id
       LEFT JOIN quotations q ON q.enquiry_id = e.id
       LEFT JOIN quotation_versions qv ON qv.id = q.current_version_id
      WHERE p.id = $1
      LIMIT 1`,
    [input.paymentId],
  );

  if (!rowRes.rowCount) return null;
  const r = rowRes.rows[0];
  const paidPaise = Number(r.amount_paise);
  const totalPaise =
    r.total_paise !== null
      ? Number(r.total_paise)
      : r.quote_amount !== null
        ? Math.round(Number(r.quote_amount) * 100)
        : paidPaise;
  const subtotalPaise =
    r.subtotal_paise !== null ? Number(r.subtotal_paise) : totalPaise;
  const taxPaise = r.tax_paise !== null ? Number(r.tax_paise) : 0;
  const discountPaise = r.discount_paise !== null ? Number(r.discount_paise) : 0;

  const inserted = await client.query<{ id: string }>(
    `INSERT INTO invoices (
       order_id, enquiry_id, payment_id, quotation_version_id, doc_type,
       subtotal_paise, tax_paise, discount_paise, total_paise, paid_paise,
       customer_name, customer_phone, customer_email, customer_location
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     ON CONFLICT (payment_id) WHERE payment_id IS NOT NULL DO NOTHING
     RETURNING id`,
    [
      r.order_id,
      r.enquiry_id,
      input.paymentId,
      r.current_version_id,
      input.docType ?? "receipt",
      subtotalPaise,
      taxPaise,
      discountPaise,
      totalPaise,
      paidPaise,
      r.customer_name,
      r.customer_phone,
      r.customer_email,
      r.customer_location,
    ],
  );

  if (inserted.rowCount) {
    return inserted.rows[0].id;
  }

  // Another transaction issued the receipt between our first lookup and the
  // insert. The unique index made one of the two inserts lose; return the row
  // that won so both callers see the same document.
  const raced = await client.query<{ id: string }>(
    `SELECT id FROM invoices WHERE payment_id = $1 LIMIT 1`,
    [input.paymentId],
  );
  return raced.rows[0]?.id ?? null;
}

export async function reconcilePayment(input: {
  paymentId: string;
  reconciliationStatus: ReconciliationStatus;
  bankReference?: string | null;
  notes?: string | null;
  actorEmail: string;
}): Promise<void> {
  if (!isReconciliationStatus(input.reconciliationStatus)) {
    throw new Error("Invalid reconciliation status.");
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const current = await client.query<{ bank_reference: string | null }>(
      `SELECT bank_reference FROM payments WHERE id = $1 FOR UPDATE`,
      [input.paymentId],
    );
    if (!current.rowCount) {
      throw new Error("Payment not found.");
    }

    const validation = validateReconciliation({
      reconciliationStatus: input.reconciliationStatus,
      bankReference: input.bankReference,
      existingBankReference: current.rows[0].bank_reference,
    });
    if (!validation.ok) {
      throw new Error(validation.error);
    }

    await client.query(
      `UPDATE payments
          SET reconciliation_status = $2,
              bank_reference = COALESCE(NULLIF($3, ''), bank_reference),
              reconciliation_notes = COALESCE($4, reconciliation_notes),
              reconciled_by = CASE WHEN $2 = 'unreconciled' THEN NULL ELSE $5 END,
              reconciled_at = CASE WHEN $2 = 'unreconciled' THEN NULL ELSE NOW() END,
              updated_at = NOW()
        WHERE id = $1`,
      [
        input.paymentId,
        input.reconciliationStatus,
        input.bankReference?.trim() ?? null,
        input.notes?.trim() ?? null,
        input.actorEmail,
      ],
    );

    await client.query(
      `INSERT INTO audit_logs (actor_email, action, entity_type, entity_id, details)
       VALUES ($1, 'reconcile_payment', 'payment', $2, $3::jsonb)`,
      [
        input.actorEmail,
        input.paymentId,
        JSON.stringify({
          reconciliationStatus: input.reconciliationStatus,
          bankReference: input.bankReference ?? null,
          notes: input.notes ?? null,
        }),
      ],
    );

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export class RefundError extends Error {
  readonly httpStatus: number;
  constructor(message: string, httpStatus: number) {
    super(message);
    this.httpStatus = httpStatus;
  }
}

export async function requestPaymentRefund(input: {
  paymentId: string;
  amountPaise: number;
  reason: string;
  actorEmail: string;
}): Promise<{ refundId: string }> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const pRes = await client.query<{
      id: string;
      order_id: string;
      status: string;
      amount_paise: string | number;
    }>(
      `SELECT p.id, p.order_id, p.status, p.amount_paise
         FROM payments p
        WHERE p.id = $1
        FOR UPDATE`,
      [input.paymentId],
    );

    if (!pRes.rowCount) {
      throw new RefundError("Payment not found.", 404);
    }

    const payment = pRes.rows[0];

    const pending = await client.query(
      `SELECT 1 FROM payment_refunds
        WHERE payment_id = $1 AND status IN ('requested', 'approved')
        LIMIT 1`,
      [payment.id],
    );
    if (pending.rowCount) {
      throw new RefundError("A refund request is already awaiting review.", 409);
    }

    const refundedRes = await client.query<{ total: string | number }>(
      `SELECT COALESCE(SUM(amount_paise), 0)::bigint AS total
         FROM payment_refunds
        WHERE payment_id = $1
          AND status IN ('requested', 'approved', 'processed')`,
      [payment.id],
    );
    const alreadyRefundedPaise = Number(refundedRes.rows[0]?.total ?? 0);

    const validation = validateRefundRequest({
      paymentStatus: payment.status,
      paidPaise: Number(payment.amount_paise),
      alreadyRefundedPaise,
      requestedPaise: input.amountPaise,
      reason: input.reason,
    });

    if (!validation.ok) {
      throw new RefundError(validation.error, 400);
    }

    const inserted = await client.query<{ id: string }>(
      `INSERT INTO payment_refunds (
         payment_id, order_id, amount_paise, reason, status,
         requested_by
       )
       VALUES ($1, $2, $3, $4, 'requested', $5)
       RETURNING id`,
      [
        payment.id,
        payment.order_id,
        input.amountPaise,
        input.reason.trim(),
        input.actorEmail,
      ],
    );

    await client.query(
      `INSERT INTO audit_logs (actor_email, action, entity_type, entity_id, details)
       VALUES ($1, 'request_refund', 'payment', $2, $3::jsonb)`,
      [
        input.actorEmail,
        payment.id,
        JSON.stringify({
          refundId: inserted.rows[0].id,
          amountPaise: input.amountPaise,
          reason: input.reason.trim(),
        }),
      ],
    );

    await client.query("COMMIT");
    return { refundId: inserted.rows[0].id };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function processPaymentRefund(input: {
  paymentId: string;
  refundId: string;
  bankReference?: string | null;
  gatewayRefundId?: string | null;
  notes?: string | null;
  actorEmail: string;
}): Promise<{ refundId: string; fullyRefunded: boolean }> {
  const client = await pool.connect();
  let notification: {
    userId: string | null;
    customerId: string | null;
    email: string | null;
    reference: string;
    amountPaise: number;
    reason: string;
  } | null = null;
  let fullyRefunded = false;

  try {
    await client.query("BEGIN");
    const paymentResult = await client.query<{
      id: string;
      order_id: string;
      schedule_id: string | null;
      enquiry_id: string;
      status: string;
      amount_paise: string | number;
      user_id: string | null;
      customer_id: string | null;
      customer_email: string | null;
      reference: string;
    }>(
      `SELECT p.id, p.order_id, p.schedule_id, o.enquiry_id, p.status, p.amount_paise,
              e.user_id, e.customer_id, e.customer_email, e.reference
         FROM payments p
         JOIN orders o ON o.id = p.order_id
         JOIN enquiries e ON e.id = o.enquiry_id
        WHERE p.id = $1
        FOR UPDATE OF p`,
      [input.paymentId],
    );
    if (!paymentResult.rowCount) throw new RefundError("Payment not found.", 404);
    const payment = paymentResult.rows[0];

    const refundResult = await client.query<{
      id: string;
      amount_paise: string | number;
      reason: string;
      requested_by: string | null;
      status: string;
    }>(
      `SELECT id, amount_paise, reason, requested_by, status
         FROM payment_refunds
        WHERE id = $1 AND payment_id = $2
        FOR UPDATE`,
      [input.refundId, payment.id],
    );
    if (!refundResult.rowCount) throw new RefundError("Refund request not found.", 404);
    const refund = refundResult.rows[0];
    if (refund.status !== "requested" && refund.status !== "approved") {
      throw new RefundError("This refund request is no longer awaiting processing.", 409);
    }

    const approval = validateRefundApproval({
      requestedBy: refund.requested_by,
      approverEmail: input.actorEmail,
      bankReference: input.bankReference,
      gatewayRefundId: input.gatewayRefundId,
    });
    if (!approval.ok) throw new RefundError(approval.error, 400);

    await client.query(
      `UPDATE payment_refunds
          SET status = 'processed',
              bank_reference = $2,
              gateway_refund_id = $3,
              notes = COALESCE($4, notes),
              processed_by = $5,
              processed_at = NOW(),
              updated_at = NOW()
        WHERE id = $1`,
      [
        refund.id,
        input.bankReference?.trim() || null,
        input.gatewayRefundId?.trim() || null,
        input.notes?.trim() || null,
        input.actorEmail,
      ],
    );

    const processedResult = await client.query<{ total: string | number }>(
      `SELECT COALESCE(SUM(amount_paise), 0)::bigint AS total
         FROM payment_refunds
        WHERE payment_id = $1 AND status = 'processed'`,
      [payment.id],
    );
    fullyRefunded = Number(processedResult.rows[0]?.total ?? 0) >= Number(payment.amount_paise);

    let scheduleReversed = false;
    let projectCancelledId: string | null = null;
    let orderStatusAfter: string | null = null;

    if (fullyRefunded) {
      await client.query(
        `UPDATE payments SET status = 'refunded', updated_at = NOW() WHERE id = $1`,
        [payment.id],
      );

      // A fully refunded milestone must stop looking paid to the customer and
      // to the settlement invariant. Only reverse it when no other settled
      // payment still covers the same milestone.
      if (payment.schedule_id) {
        scheduleReversed = await reverseScheduleForRefund(client, {
          scheduleId: payment.schedule_id,
          refundedPaymentId: payment.id,
        });
      }

      const otherPaid = await client.query(
        `SELECT 1 FROM payments
          WHERE order_id = $1 AND status = 'paid'
          LIMIT 1`,
        [payment.order_id],
      );
      const hasOtherPaidPayment = Boolean(otherPaid.rowCount);
      const settled = await allSchedulesSettled(client, payment.enquiry_id);

      if (!hasOtherPaidPayment) {
        await client.query(
          `UPDATE orders
              SET status = 'refunded', updated_at = NOW()
            WHERE id = $1 AND status <> 'refunded'`,
          [payment.order_id],
        );
        orderStatusAfter = "refunded";

        projectCancelledId = await cancelProjectForRefundedOrder(client, {
          orderId: payment.order_id,
          actorEmail: input.actorEmail,
          reason: `Payment ${payment.reference} was fully refunded.`,
        });
      } else if (settled) {
        await client.query(
          `UPDATE orders
              SET status = 'confirmed', updated_at = NOW()
            WHERE id = $1 AND status = 'refunded'`,
          [payment.order_id],
        );
        orderStatusAfter = "confirmed";
      } else {
        await client.query(
          `UPDATE orders
              SET status = 'processing', updated_at = NOW()
            WHERE id = $1 AND status IN ('confirmed', 'refunded')`,
          [payment.order_id],
        );
        orderStatusAfter = "processing";
      }

      // The quotation is no longer fully settled. Reopen it so the customer
      // can see the outstanding milestone and pay it again if the shop agrees.
      if (!settled || !hasOtherPaidPayment) {
        await client.query(
          `UPDATE enquiries
              SET status = 'quoted', updated_at = NOW()
            WHERE id = $1 AND status = 'converted'`,
          [payment.enquiry_id],
        );
      }
    }

    await client.query(
      `INSERT INTO audit_logs (actor_email, action, entity_type, entity_id, details)
       VALUES ($1, 'process_refund', 'payment', $2, $3::jsonb)`,
      [
        input.actorEmail,
        payment.id,
        JSON.stringify({
          refundId: refund.id,
          amountPaise: Number(refund.amount_paise),
          requestedBy: refund.requested_by,
          bankReference: input.bankReference?.trim() || null,
          gatewayRefundId: input.gatewayRefundId?.trim() || null,
          fullyRefunded,
          scheduleReversed,
          projectCancelledId,
          orderStatusAfter,
        }),
      ],
    );

    await client.query("COMMIT");
    notification = {
      userId: payment.user_id,
      customerId: payment.customer_id,
      email: payment.customer_email,
      reference: payment.reference,
      amountPaise: Number(refund.amount_paise),
      reason: refund.reason,
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }

  if (notification) {
    await createNotification({
      userId: notification.userId,
      customerId: notification.customerId,
      recipientEmail: notification.email,
      eventType: "payment_refunded",
      title: `Refund processed for ${notification.reference}`,
      message: `A refund of ₹${paiseToRupees(notification.amountPaise)} has been recorded (${notification.reason}).`,
      link: "/account",
    });
  }

  return { refundId: input.refundId, fullyRefunded };
}

export async function rejectPaymentRefund(input: {
  paymentId: string;
  refundId: string;
  reason: string;
  actorEmail: string;
}): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const refundResult = await client.query<{
      id: string;
      requested_by: string | null;
      status: string;
    }>(
      `SELECT id, requested_by, status
         FROM payment_refunds
        WHERE id = $1 AND payment_id = $2
        FOR UPDATE`,
      [input.refundId, input.paymentId],
    );
    if (!refundResult.rowCount) throw new RefundError("Refund request not found.", 404);
    const refund = refundResult.rows[0];
    if (refund.status !== "requested" && refund.status !== "approved") {
      throw new RefundError("This refund request is no longer awaiting review.", 409);
    }
    const rejection = validateRefundRejection({
      requestedBy: refund.requested_by,
      actorEmail: input.actorEmail,
      reason: input.reason,
    });
    if (!rejection.ok) throw new RefundError(rejection.error, 400);

    await client.query(
      `UPDATE payment_refunds
          SET status = 'rejected', notes = $2, processed_by = $3,
              processed_at = NOW(), updated_at = NOW()
        WHERE id = $1`,
      [refund.id, input.reason.trim(), input.actorEmail],
    );
    await client.query(
      `INSERT INTO audit_logs (actor_email, action, entity_type, entity_id, details)
       VALUES ($1, 'reject_refund', 'payment', $2, $3::jsonb)`,
      [input.actorEmail, input.paymentId, JSON.stringify({ refundId: refund.id, reason: input.reason.trim() })],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function loadInvoiceById(invoiceId: string) {
  const res = await pool.query(
    `SELECT i.*, o.reference AS order_reference, e.reference AS enquiry_reference,
            p.utr, p.method AS payment_method, p.confirmed_at AS payment_confirmed_at,
            q.quotation_number
       FROM invoices i
       JOIN orders o ON o.id = i.order_id
       JOIN enquiries e ON e.id = i.enquiry_id
       LEFT JOIN payments p ON p.id = i.payment_id
       LEFT JOIN quotations q ON q.enquiry_id = e.id
      WHERE i.id = $1
      LIMIT 1`,
    [invoiceId],
  );
  if (!res.rowCount) return null;
  const row = res.rows[0];
  return {
    id: String(row.id),
    invoiceNumber: String(row.invoice_number),
    orderId: String(row.order_id),
    orderReference: String(row.order_reference),
    enquiryId: String(row.enquiry_id),
    enquiryReference: String(row.enquiry_reference),
    quotationNumber: row.quotation_number ? String(row.quotation_number) : null,
    docType: String(row.doc_type),
    subtotalPaise: Number(row.subtotal_paise),
    taxPaise: Number(row.tax_paise),
    discountPaise: Number(row.discount_paise),
    totalPaise: Number(row.total_paise),
    paidPaise: Number(row.paid_paise),
    currency: String(row.currency ?? "INR"),
    customerName: String(row.customer_name),
    customerPhone: row.customer_phone ? String(row.customer_phone) : null,
    customerEmail: row.customer_email ? String(row.customer_email) : null,
    customerLocation: row.customer_location ? String(row.customer_location) : null,
    utr: row.utr ? String(row.utr) : null,
    paymentMethod: row.payment_method ? String(row.payment_method) : null,
    issuedAt: new Date(row.issued_at).toISOString(),
  };
}
