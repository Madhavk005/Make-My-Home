import "server-only";

import type { PoolClient } from "pg";
import { pool } from "@/lib/db";
import {
  isReconciliationStatus,
  validateRefundRequest,
  type ReconciliationStatus,
} from "@/lib/finance-core";
import { createNotification } from "@/lib/notifications";
import { paiseToRupees } from "@/lib/payment-core";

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

  return inserted.rows[0]?.id ?? null;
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
    const updated = await client.query(
      `UPDATE payments
          SET reconciliation_status = $2,
              bank_reference = COALESCE(NULLIF($3, ''), bank_reference),
              reconciliation_notes = COALESCE($4, reconciliation_notes),
              reconciled_by = $5,
              reconciled_at = NOW(),
              updated_at = NOW()
        WHERE id = $1
        RETURNING id`,
      [
        input.paymentId,
        input.reconciliationStatus,
        input.bankReference?.trim() ?? null,
        input.notes?.trim() ?? null,
        input.actorEmail,
      ],
    );
    if (!updated.rowCount) {
      throw new Error("Payment not found.");
    }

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

export async function processPaymentRefund(input: {
  paymentId: string;
  amountPaise: number;
  reason: string;
  bankReference?: string | null;
  gatewayRefundId?: string | null;
  notes?: string | null;
  actorEmail: string;
}): Promise<{ refundId: string; fullyRefunded: boolean }> {
  const client = await pool.connect();
  let notify: {
    userId: string | null;
    customerId: string | null;
    email: string | null;
    reference: string;
  } | null = null;

  try {
    await client.query("BEGIN");

    const pRes = await client.query<{
      id: string;
      order_id: string;
      status: string;
      amount_paise: string | number;
      enquiry_id: string;
      user_id: string | null;
      customer_id: string | null;
      customer_email: string | null;
      reference: string;
    }>(
      `SELECT p.id, p.order_id, p.status, p.amount_paise,
              o.enquiry_id, e.user_id, e.customer_id, e.customer_email, e.reference
         FROM payments p
         JOIN orders o ON o.id = p.order_id
         JOIN enquiries e ON e.id = o.enquiry_id
        WHERE p.id = $1
        FOR UPDATE`,
      [input.paymentId],
    );

    if (!pRes.rowCount) {
      throw new RefundError("Payment not found.", 404);
    }

    const payment = pRes.rows[0];

    const refundedRes = await client.query<{ total: string | number }>(
      `SELECT COALESCE(SUM(amount_paise), 0)::bigint AS total
         FROM payment_refunds
        WHERE payment_id = $1
          AND status IN ('approved', 'processed')`,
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
         gateway_refund_id, bank_reference, notes, requested_by, processed_by, processed_at
       )
       VALUES ($1, $2, $3, $4, 'processed', $5, $6, $7, $8, $8, NOW())
       RETURNING id`,
      [
        payment.id,
        payment.order_id,
        input.amountPaise,
        input.reason.trim(),
        input.gatewayRefundId?.trim() || null,
        input.bankReference?.trim() || null,
        input.notes?.trim() || null,
        input.actorEmail,
      ],
    );

    if (validation.fullyRefunded) {
      await client.query(
        `UPDATE payments SET status = 'refunded', updated_at = NOW() WHERE id = $1`,
        [payment.id],
      );
      await client.query(
        `UPDATE orders SET status = 'refunded', updated_at = NOW()
          WHERE id = $1
            AND NOT EXISTS (
              SELECT 1 FROM payments p2 WHERE p2.order_id = $1 AND p2.status = 'paid' AND p2.id <> $2
            )`,
        [payment.order_id, payment.id],
      );
    }

    await client.query(
      `INSERT INTO audit_logs (actor_email, action, entity_type, entity_id, details)
       VALUES ($1, 'process_refund', 'payment', $2, $3::jsonb)`,
      [
        input.actorEmail,
        payment.id,
        JSON.stringify({
          refundId: inserted.rows[0].id,
          amountPaise: input.amountPaise,
          reason: input.reason.trim(),
          fullyRefunded: validation.fullyRefunded,
        }),
      ],
    );

    await client.query("COMMIT");

    notify = {
      userId: payment.user_id,
      customerId: payment.customer_id,
      email: payment.customer_email,
      reference: payment.reference,
    };

    if (notify) {
      await createNotification({
        userId: notify.userId,
        customerId: notify.customerId,
        recipientEmail: notify.email,
        eventType: "payment_refunded",
        title: `Refund processed for ${notify.reference}`,
        message: `A refund of ₹${paiseToRupees(input.amountPaise)} has been recorded (${input.reason.trim()}).`,
        link: "/account",
      });
    }

    return {
      refundId: inserted.rows[0].id,
      fullyRefunded: validation.fullyRefunded,
    };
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
