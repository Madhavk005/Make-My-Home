import "server-only";

import { pool } from "./db";
import {
  canAdminTransitionOrder,
  isOrderStatus,
  type OrderStatus,
} from "./order-core";

export class OrderAdminError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly httpStatus: number,
  ) {
    super(message);
  }
}

export type AdminOrderRow = {
  id: string;
  reference: string;
  status: OrderStatus;
  amount: number;
  paidPaise: number;
  refundedPaise: number;
  createdAt: string;
  updatedAt: string;
  enquiryId: string | null;
  enquiryReference: string | null;
  customerName: string | null;
  customerPhone: string | null;
  customerEmail: string | null;
  serviceName: string | null;
  projectId: string | null;
  projectCode: string | null;
  projectStatus: string | null;
};

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export async function loadAdminOrders(input: {
  status?: string | null;
  search?: string | null;
  orderId?: string | null;
  limit?: number;
} = {}): Promise<AdminOrderRow[]> {
  const status = input.status && input.status !== "all" && isOrderStatus(input.status)
    ? input.status
    : null;
  const search = input.search?.trim().slice(0, 80) || null;
  const limit = Math.min(Math.max(Math.round(input.limit ?? 100), 1), 200);

  const conditions: string[] = [];
  const params: unknown[] = [];

  if (input.orderId) {
    params.push(input.orderId);
    conditions.push(`o.id = $${params.length}`);
  }
  if (status) {
    params.push(status);
    conditions.push(`o.status = $${params.length}`);
  }
  if (search) {
    params.push(`%${escapeLike(search)}%`);
    const idx = params.length;
    conditions.push(
      `(o.reference ILIKE $${idx} ESCAPE '\\' OR e.reference ILIKE $${idx} ESCAPE '\\'
        OR e.customer_name ILIKE $${idx} ESCAPE '\\' OR e.customer_phone ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(e.customer_email, '') ILIKE $${idx} ESCAPE '\\')`,
    );
  }
  params.push(limit);

  const result = await pool.query<{
    id: string;
    reference: string;
    status: string;
    amount: string | number;
    paid_paise: string | number;
    refunded_paise: string | number;
    created_at: string | Date;
    updated_at: string | Date;
    enquiry_id: string | null;
    enquiry_reference: string | null;
    customer_name: string | null;
    customer_phone: string | null;
    customer_email: string | null;
    service_name: string | null;
    project_id: string | null;
    project_code: string | null;
    project_status: string | null;
  }>(
    `SELECT o.id, o.reference, o.status, o.amount,
            (SELECT COALESCE(SUM(p.amount_paise), 0)
               FROM payments p
              WHERE p.order_id = o.id AND p.status IN ('paid', 'refunded')) AS paid_paise,
            (SELECT COALESCE(SUM(r.amount_paise), 0)
               FROM payment_refunds r
              WHERE r.order_id = o.id AND r.status = 'processed') AS refunded_paise,
            o.created_at, o.updated_at,
            e.id AS enquiry_id, e.reference AS enquiry_reference,
            e.customer_name, e.customer_phone, e.customer_email,
            e.service_name,
            pr.id AS project_id, pr.project_code, pr.status AS project_status
       FROM orders o
       LEFT JOIN enquiries e ON e.id = o.enquiry_id
       LEFT JOIN projects pr ON pr.order_id = o.id
      ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""}
      ORDER BY o.created_at DESC
      LIMIT $${params.length}`,
    params,
  );

  return result.rows.map((row) => ({
    id: row.id,
    reference: row.reference,
    status: isOrderStatus(row.status) ? row.status : "pending",
    amount: Number(row.amount),
    paidPaise: Number(row.paid_paise),
    refundedPaise: Number(row.refunded_paise),
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
    enquiryId: row.enquiry_id,
    enquiryReference: row.enquiry_reference,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    customerEmail: row.customer_email,
    serviceName: row.service_name,
    projectId: row.project_id,
    projectCode: row.project_code,
    projectStatus: row.project_status,
  }));
}

export type AdminOrderDetail = AdminOrderRow & {
  gatewayOrderId: string | null;
  payments: Array<{
    id: string;
    status: string;
    gatewayStatus: string | null;
    amountPaise: number;
    utr: string | null;
    method: string | null;
    createdAt: string;
    confirmedAt: string | null;
    confirmedBy: string | null;
    reconciliationStatus: string;
  }>;
  invoices: Array<{
    id: string;
    invoiceNumber: string;
    docType: string;
    totalPaise: number;
    paidPaise: number;
    issuedAt: string;
  }>;
  refunds: Array<{
    id: string;
    paymentId: string;
    amountPaise: number;
    status: string;
    reason: string;
    createdAt: string;
    processedAt: string | null;
  }>;
  schedules: Array<{
    id: string;
    sequence: number;
    label: string;
    amountPaise: number;
    status: string;
    dueDate: string | null;
    enabledAt: string | null;
  }>;
};

export async function loadAdminOrderDetail(orderId: string): Promise<AdminOrderDetail | null> {
  const orders = await loadAdminOrders({ orderId, limit: 2 });
  const summary = orders.find((row) => row.id === orderId);
  if (!summary) return null;

  const [orderRes, paymentsRes, invoicesRes, refundsRes, schedulesRes] = await Promise.all([
    pool.query<{ gateway_order_id: string | null }>(
      `SELECT gateway_order_id FROM orders WHERE id = $1 LIMIT 1`,
      [orderId],
    ),
    pool.query<{
      id: string;
      status: string;
      gateway_status: string | null;
      amount_paise: string | number;
      utr: string | null;
      method: string | null;
      created_at: string | Date;
      confirmed_at: string | Date | null;
      confirmed_by: string | null;
      reconciliation_status: string;
    }>(
      `SELECT id, status, gateway_status, amount_paise, utr, method,
              created_at, confirmed_at, confirmed_by, reconciliation_status
         FROM payments
        WHERE order_id = $1
        ORDER BY created_at DESC`,
      [orderId],
    ),
    pool.query<{
      id: string;
      invoice_number: string;
      doc_type: string;
      total_paise: string | number;
      paid_paise: string | number;
      issued_at: string | Date;
    }>(
      `SELECT id, invoice_number, doc_type, total_paise, paid_paise, issued_at
         FROM invoices
        WHERE order_id = $1
        ORDER BY issued_at DESC`,
      [orderId],
    ),
    pool.query<{
      id: string;
      payment_id: string;
      amount_paise: string | number;
      status: string;
      reason: string;
      created_at: string | Date;
      processed_at: string | Date | null;
    }>(
      `SELECT id, payment_id, amount_paise, status, reason, created_at, processed_at
         FROM payment_refunds
        WHERE order_id = $1
        ORDER BY created_at DESC`,
      [orderId],
    ),
    pool.query<{
      id: string;
      sequence: number;
      label: string;
      amount_paise: string | number;
      status: string;
      due_date: string | Date | null;
      enabled_at: string | Date | null;
    }>(
      `SELECT id, sequence, label, amount_paise, status, due_date, enabled_at
         FROM payment_schedules
        WHERE order_id = $1 OR enquiry_id = (SELECT enquiry_id FROM orders WHERE id = $1)
        ORDER BY sequence ASC`,
      [orderId],
    ),
  ]);

  const toIso = (value: string | Date | null) =>
    value ? new Date(value).toISOString() : null;

  return {
    ...summary,
    gatewayOrderId: orderRes.rows[0]?.gateway_order_id ?? null,
    payments: paymentsRes.rows.map((row) => ({
      id: row.id,
      status: row.status,
      gatewayStatus: row.gateway_status,
      amountPaise: Number(row.amount_paise),
      utr: row.utr,
      method: row.method,
      createdAt: new Date(row.created_at).toISOString(),
      confirmedAt: toIso(row.confirmed_at),
      confirmedBy: row.confirmed_by,
      reconciliationStatus: row.reconciliation_status,
    })),
    invoices: invoicesRes.rows.map((row) => ({
      id: row.id,
      invoiceNumber: row.invoice_number,
      docType: row.doc_type,
      totalPaise: Number(row.total_paise),
      paidPaise: Number(row.paid_paise),
      issuedAt: new Date(row.issued_at).toISOString(),
    })),
    refunds: refundsRes.rows.map((row) => ({
      id: row.id,
      paymentId: row.payment_id,
      amountPaise: Number(row.amount_paise),
      status: row.status,
      reason: row.reason,
      createdAt: new Date(row.created_at).toISOString(),
      processedAt: toIso(row.processed_at),
    })),
    schedules: schedulesRes.rows.map((row) => ({
      id: row.id,
      sequence: Number(row.sequence),
      label: row.label,
      amountPaise: Number(row.amount_paise),
      status: row.status,
      dueDate: row.due_date ? new Date(row.due_date).toISOString().slice(0, 10) : null,
      enabledAt: toIso(row.enabled_at),
    })),
  };
}

export async function updateOrderStatus(input: {
  orderId: string;
  toStatus: string;
  note?: string | null;
  actorEmail: string;
}): Promise<{ status: OrderStatus }> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const found = await client.query<{
      id: string;
      status: string;
      reference: string;
      enquiry_id: string | null;
      paid_paise: string | number;
    }>(
      `SELECT o.id, o.status, o.reference, o.enquiry_id,
              (SELECT COALESCE(SUM(p.amount_paise), 0)
                 FROM payments p
                WHERE p.order_id = o.id AND p.status IN ('paid', 'refunded')) AS paid_paise
         FROM orders o
        WHERE o.id = $1
        FOR UPDATE OF o`,
      [input.orderId],
    );
    if (!found.rowCount) {
      throw new OrderAdminError("Order not found.", "ORDER_NOT_FOUND", 404);
    }
    const order = found.rows[0];
    const decision = canAdminTransitionOrder({
      from: order.status,
      to: input.toStatus,
      paidPaise: Number(order.paid_paise),
    });
    if (!decision.allowed) {
      throw new OrderAdminError(decision.reason, "ORDER_STATUS_NOT_ALLOWED", 409);
    }

    await client.query(
      `UPDATE orders SET status = $2, updated_at = NOW() WHERE id = $1`,
      [order.id, input.toStatus],
    );

    await client.query(
      `INSERT INTO audit_logs (actor_email, action, entity_type, entity_id, details)
       VALUES ($1, 'update_order_status', 'order', $2, $3::jsonb)`,
      [
        input.actorEmail,
        order.id,
        JSON.stringify({
          reference: order.reference,
          fromStatus: order.status,
          toStatus: input.toStatus,
          note: input.note?.trim() || null,
        }),
      ],
    );

    await client.query("COMMIT");
    return { status: input.toStatus as OrderStatus };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
