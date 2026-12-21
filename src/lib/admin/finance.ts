import "server-only";

import { pool } from "@/lib/db";
import { escapeLike, type AdminPagination } from "@/lib/admin/core";

export type QuotationAdminRow = {
  id: string;
  quotationNumber: string;
  enquiryId: string;
  enquiryReference: string;
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  serviceName: string | null;
  status: string;
  customerDecision: string | null;
  validUntil: string | null;
  versionNumber: number;
  totalPaise: number;
  createdAt: string;
  updatedAt: string;
};

export async function listQuotationsAdmin(input: {
  search?: string | null;
  status?: string | null;
  pagination: AdminPagination;
}): Promise<{ items: QuotationAdminRow[]; total: number }> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (input.search) {
    params.push(`%${escapeLike(input.search)}%`);
    const idx = params.length;
    conditions.push(
      `(q.quotation_number ILIKE $${idx} ESCAPE '\\' OR e.reference ILIKE $${idx} ESCAPE '\\'
        OR e.customer_name ILIKE $${idx} ESCAPE '\\'
        OR e.customer_phone ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(e.service_name, '') ILIKE $${idx} ESCAPE '\\')`,
    );
  }
  if (input.status) {
    params.push(input.status);
    conditions.push(`q.status = $${params.length}`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const countParams = [...params];
  const dataParams = [...params, input.pagination.pageSize, input.pagination.offset];
  const [rows, count] = await Promise.all([
    pool.query<Record<string, unknown>>(
      `SELECT q.id, q.quotation_number, q.enquiry_id, e.reference AS enquiry_reference,
              e.customer_id, e.customer_name, e.customer_phone, e.service_name,
              q.status, q.customer_decision, q.valid_until, q.created_at, q.updated_at,
              COALESCE(qv.version_number, 0) AS version_number,
              COALESCE(qv.total_paise, 0) AS total_paise
         FROM quotations q
         JOIN enquiries e ON e.id = q.enquiry_id
         LEFT JOIN quotation_versions qv ON qv.id = q.current_version_id
         ${where}
         ORDER BY q.updated_at DESC
         LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams,
    ),
    pool.query<{ total: string | number }>(
      `SELECT COUNT(*)::bigint AS total
         FROM quotations q JOIN enquiries e ON e.id = q.enquiry_id ${where}`,
      countParams,
    ),
  ]);
  return {
    total: Number(count.rows[0]?.total ?? 0),
    items: rows.rows.map((row) => ({
      id: String(row.id),
      quotationNumber: String(row.quotation_number),
      enquiryId: String(row.enquiry_id),
      enquiryReference: String(row.enquiry_reference),
      customerId: row.customer_id ? String(row.customer_id) : null,
      customerName: String(row.customer_name),
      customerPhone: String(row.customer_phone),
      serviceName: row.service_name ? String(row.service_name) : null,
      status: String(row.status),
      customerDecision: row.customer_decision ? String(row.customer_decision) : null,
      validUntil: row.valid_until ? String(row.valid_until).slice(0, 10) : null,
      versionNumber: Number(row.version_number ?? 0),
      totalPaise: Number(row.total_paise ?? 0),
      createdAt: new Date(row.created_at as string).toISOString(),
      updatedAt: new Date(row.updated_at as string).toISOString(),
    })),
  };
}

export type InvoiceAdminRow = {
  id: string;
  invoiceNumber: string;
  orderId: string;
  orderReference: string;
  enquiryReference: string;
  paymentId: string | null;
  docType: string;
  subtotalPaise: number;
  taxPaise: number;
  discountPaise: number;
  totalPaise: number;
  paidPaise: number;
  customerName: string;
  customerPhone: string | null;
  issuedAt: string;
};

export async function listInvoicesAdmin(input: {
  search?: string | null;
  docType?: string | null;
  pagination: AdminPagination;
}): Promise<{ items: InvoiceAdminRow[]; total: number }> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (input.search) {
    params.push(`%${escapeLike(input.search)}%`);
    const idx = params.length;
    conditions.push(
      `(i.invoice_number ILIKE $${idx} ESCAPE '\\' OR o.reference ILIKE $${idx} ESCAPE '\\'
        OR e.reference ILIKE $${idx} ESCAPE '\\'
        OR i.customer_name ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(i.customer_phone, '') ILIKE $${idx} ESCAPE '\\')`,
    );
  }
  if (input.docType) {
    params.push(input.docType);
    conditions.push(`i.doc_type = $${params.length}`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const countParams = [...params];
  const dataParams = [...params, input.pagination.pageSize, input.pagination.offset];
  const [rows, count] = await Promise.all([
    pool.query<Record<string, unknown>>(
      `SELECT i.*, o.reference AS order_reference, e.reference AS enquiry_reference
         FROM invoices i
         JOIN orders o ON o.id = i.order_id
         JOIN enquiries e ON e.id = i.enquiry_id
         ${where}
         ORDER BY i.issued_at DESC
         LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams,
    ),
    pool.query<{ total: string | number }>(
      `SELECT COUNT(*)::bigint AS total
         FROM invoices i JOIN orders o ON o.id = i.order_id
         JOIN enquiries e ON e.id = i.enquiry_id ${where}`,
      countParams,
    ),
  ]);
  return {
    total: Number(count.rows[0]?.total ?? 0),
    items: rows.rows.map((row) => ({
      id: String(row.id),
      invoiceNumber: String(row.invoice_number),
      orderId: String(row.order_id),
      orderReference: String(row.order_reference),
      enquiryReference: String(row.enquiry_reference),
      paymentId: row.payment_id ? String(row.payment_id) : null,
      docType: String(row.doc_type),
      subtotalPaise: Number(row.subtotal_paise ?? 0),
      taxPaise: Number(row.tax_paise ?? 0),
      discountPaise: Number(row.discount_paise ?? 0),
      totalPaise: Number(row.total_paise ?? 0),
      paidPaise: Number(row.paid_paise ?? 0),
      customerName: String(row.customer_name),
      customerPhone: row.customer_phone ? String(row.customer_phone) : null,
      issuedAt: new Date(row.issued_at as string).toISOString(),
    })),
  };
}

export type RefundAdminRow = {
  id: string;
  paymentId: string;
  orderId: string;
  orderReference: string;
  amountPaise: number;
  reason: string;
  status: string;
  requestedBy: string | null;
  processedBy: string | null;
  processedAt: string | null;
  createdAt: string;
};

export async function listRefundsAdmin(input: {
  search?: string | null;
  status?: string | null;
  pagination: AdminPagination;
}): Promise<{ items: RefundAdminRow[]; total: number }> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (input.search) {
    params.push(`%${escapeLike(input.search)}%`);
    const idx = params.length;
    conditions.push(
      `(r.reason ILIKE $${idx} ESCAPE '\\' OR o.reference ILIKE $${idx} ESCAPE '\\')`,
    );
  }
  if (input.status) {
    params.push(input.status);
    conditions.push(`r.status = $${params.length}`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const countParams = [...params];
  const dataParams = [...params, input.pagination.pageSize, input.pagination.offset];
  const [rows, count] = await Promise.all([
    pool.query<Record<string, unknown>>(
      `SELECT r.id, r.payment_id, r.order_id, o.reference AS order_reference,
              r.amount_paise, r.reason, r.status, r.requested_by, r.processed_by,
              r.processed_at, r.created_at
         FROM payment_refunds r
         JOIN orders o ON o.id = r.order_id
         ${where}
         ORDER BY r.created_at DESC
         LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams,
    ),
    pool.query<{ total: string | number }>(
      `SELECT COUNT(*)::bigint AS total
         FROM payment_refunds r JOIN orders o ON o.id = r.order_id ${where}`,
      countParams,
    ),
  ]);
  return {
    total: Number(count.rows[0]?.total ?? 0),
    items: rows.rows.map((row) => ({
      id: String(row.id),
      paymentId: String(row.payment_id),
      orderId: String(row.order_id),
      orderReference: String(row.order_reference),
      amountPaise: Number(row.amount_paise),
      reason: String(row.reason),
      status: String(row.status),
      requestedBy: row.requested_by ? String(row.requested_by) : null,
      processedBy: row.processed_by ? String(row.processed_by) : null,
      processedAt: row.processed_at
        ? new Date(row.processed_at as string).toISOString()
        : null,
      createdAt: new Date(row.created_at as string).toISOString(),
    })),
  };
}

export async function getFinanceSummary() {
  const row = (
    await pool.query(
      `SELECT
         (SELECT COALESCE(SUM(amount_paise), 0)::bigint FROM payments WHERE status = 'paid') AS collected_paise,
         (SELECT COALESCE(SUM(amount_paise), 0)::bigint FROM payment_refunds WHERE status = 'processed') AS refunded_paise,
         (SELECT COUNT(*)::int FROM payments WHERE status = 'review') AS review_payments,
         (SELECT COUNT(*)::int FROM payment_refunds WHERE status = 'requested') AS pending_refunds,
         (SELECT COUNT(*)::int FROM invoices) AS invoice_count,
         (SELECT COUNT(*)::int FROM quotations WHERE status IN ('sent','viewed')) AS awaiting_decision,
         (SELECT COUNT(*)::int FROM quotations WHERE status = 'approved') AS approved_quotations`,
    )
  ).rows[0];
  return {
    collectedPaise: Number(row?.collected_paise ?? 0),
    refundedPaise: Number(row?.refunded_paise ?? 0),
    reviewPayments: Number(row?.review_payments ?? 0),
    pendingRefunds: Number(row?.pending_refunds ?? 0),
    invoiceCount: Number(row?.invoice_count ?? 0),
    awaitingDecision: Number(row?.awaiting_decision ?? 0),
    approvedQuotations: Number(row?.approved_quotations ?? 0),
  };
}
