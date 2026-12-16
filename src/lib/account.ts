import "server-only";

import { pool } from "./db";
import { PROJECT_STATUS_LABELS, isProjectStatus } from "./project-core";
import type {
  AccountNotification,
  AccountOverview,
  AccountProject,
  AccountProjectHistory,
} from "./account-types";

export type {
  AccountEnquiry,
  AccountInvoice,
  AccountNotification,
  AccountOverview,
  AccountPayment,
  AccountProject,
  AccountProjectHistory,
} from "./account-types";

const OWNER_ENQUIRY_FILTER = `(
  e.user_id = $1
  OR e.customer_id IN (
    SELECT c.id FROM customers c
     WHERE c.user_id = $1 OR (c.email IS NOT NULL AND LOWER(c.email) = LOWER($2))
  )
)`;

function iso(value: string | Date | null): string | null {
  return value ? new Date(value).toISOString() : null;
}

function isoOrDateOnly(value: string | Date | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

function statusLabel(status: string): string {
  return isProjectStatus(status) ? PROJECT_STATUS_LABELS[status] : status;
}

export async function loadAccountOverview(input: {
  userId: string;
  email: string;
}): Promise<AccountOverview> {
  const email = input.email.trim().toLowerCase();
  const params = [input.userId, email];

  const enquiriesRes = await pool.query<{
    id: string;
    reference: string;
    status: string;
    enquiry_type: string;
    service_name: string | null;
    service_slug: string | null;
    property_type: string | null;
    project_area: string | null;
    expected_budget: string | null;
    expected_timeline: string | null;
    quote_amount: string | number | null;
    quote_token: string | null;
    quotation_number: string | null;
    quotation_status: string | null;
    customer_decision: string | null;
    valid_until: string | Date | null;
    created_at: string | Date;
    updated_at: string | Date;
    order_id: string | null;
    order_reference: string | null;
    order_status: string | null;
    paid_paise: string | number;
    due_paise: string | number;
    latest_invoice_id: string | null;
  }>(
    `SELECT e.id, e.reference, e.status, e.enquiry_type, e.service_name, e.service_slug,
            e.property_type, e.project_area, e.expected_budget, e.expected_timeline,
            e.quote_amount, e.quote_token::text AS quote_token,
            q.quotation_number, q.status AS quotation_status, q.customer_decision,
            q.valid_until, e.created_at, e.updated_at,
            o.id AS order_id, o.reference AS order_reference, o.status AS order_status,
            COALESCE((
              SELECT SUM(s.amount_paise) FROM payment_schedules s
               WHERE s.enquiry_id = e.id AND s.status = 'paid'
            ), 0) AS paid_paise,
            COALESCE((
              SELECT SUM(s.amount_paise) FROM payment_schedules s
               WHERE s.enquiry_id = e.id AND s.status IN ('pending', 'overdue')
            ), 0) AS due_paise,
            (SELECT i.id FROM invoices i WHERE i.enquiry_id = e.id
              ORDER BY i.issued_at DESC LIMIT 1) AS latest_invoice_id
       FROM enquiries e
       LEFT JOIN quotations q ON q.enquiry_id = e.id
       LEFT JOIN orders o ON o.enquiry_id = e.id
      WHERE ${OWNER_ENQUIRY_FILTER}
      ORDER BY e.created_at DESC
      LIMIT 100`,
    params,
  );

  const paymentsRes = await pool.query<{
    id: string;
    status: string;
    gateway_status: string | null;
    amount_paise: string | number;
    method: string | null;
    utr: string | null;
    failure_reason: string | null;
    created_at: string | Date;
    confirmed_at: string | Date | null;
    order_reference: string;
    enquiry_reference: string;
  }>(
    `SELECT p.id, p.status, p.gateway_status, p.amount_paise, p.method, p.utr,
            p.failure_reason, p.created_at, p.confirmed_at,
            o.reference AS order_reference, e.reference AS enquiry_reference
       FROM payments p
       JOIN orders o ON o.id = p.order_id
       JOIN enquiries e ON e.id = o.enquiry_id
      WHERE ${OWNER_ENQUIRY_FILTER}
      ORDER BY p.created_at DESC
      LIMIT 100`,
    params,
  );

  const invoicesRes = await pool.query<{
    id: string;
    invoice_number: string;
    doc_type: string;
    total_paise: string | number;
    paid_paise: string | number;
    issued_at: string | Date;
    enquiry_reference: string;
  }>(
    `SELECT i.id, i.invoice_number, i.doc_type, i.total_paise, i.paid_paise,
            i.issued_at, e.reference AS enquiry_reference
       FROM invoices i
       JOIN enquiries e ON e.id = i.enquiry_id
      WHERE ${OWNER_ENQUIRY_FILTER}
      ORDER BY i.issued_at DESC
      LIMIT 100`,
    params,
  );

  const projectsRes = await pool.query<{
    id: string;
    project_code: string;
    title: string;
    status: string;
    start_date: string | Date | null;
    estimated_end_date: string | Date | null;
    actual_end_date: string | Date | null;
    assigned_manager_email: string | null;
    notes: string | null;
    updated_at: string | Date;
    order_reference: string | null;
    enquiry_reference: string | null;
  }>(
    `SELECT p.id, p.project_code, p.title, p.status,
            p.start_date, p.estimated_end_date, p.actual_end_date,
            p.assigned_manager_email, p.notes, p.updated_at,
            o.reference AS order_reference, e.reference AS enquiry_reference
       FROM projects p
       LEFT JOIN orders o ON o.id = p.order_id
       LEFT JOIN enquiries e ON e.id = p.enquiry_id
      WHERE p.user_id = $1
         OR p.customer_id IN (
           SELECT c.id FROM customers c
            WHERE c.user_id = $1 OR (c.email IS NOT NULL AND LOWER(c.email) = LOWER($2))
         )
         OR p.enquiry_id IN (
           SELECT e.id FROM enquiries e WHERE ${OWNER_ENQUIRY_FILTER}
         )
      ORDER BY p.updated_at DESC
      LIMIT 50`,
    params,
  );

  const historyRes = await pool.query<{
    id: string;
    project_id: string;
    from_status: string | null;
    to_status: string;
    note: string | null;
    changed_by: string | null;
    created_at: string | Date;
  }>(
    `SELECT h.id, h.project_id, h.from_status, h.to_status, h.note, h.changed_by, h.created_at
       FROM project_status_history h
      WHERE h.project_id IN (
        SELECT p.id FROM projects p
         WHERE p.user_id = $1
            OR p.customer_id IN (
              SELECT c.id FROM customers c
               WHERE c.user_id = $1 OR (c.email IS NOT NULL AND LOWER(c.email) = LOWER($2))
            )
            OR p.enquiry_id IN (
              SELECT e.id FROM enquiries e WHERE ${OWNER_ENQUIRY_FILTER}
            )
      )
      ORDER BY h.created_at DESC
      LIMIT 300`,
    params,
  );

  const notificationsRes = await pool.query<{
    id: string;
    event_type: string;
    title: string;
    message: string;
    link: string | null;
    read_at: string | Date | null;
    created_at: string | Date;
  }>(
    `SELECT n.id, n.event_type, n.title, n.message, n.link, n.read_at, n.created_at
       FROM notifications n
      WHERE n.user_id = $1
         OR n.customer_id IN (
           SELECT c.id FROM customers c
            WHERE c.user_id = $1 OR (c.email IS NOT NULL AND LOWER(c.email) = LOWER($2))
         )
      ORDER BY n.created_at DESC
      LIMIT 50`,
    params,
  );

  const historyByProject = new Map<string, AccountProjectHistory[]>();
  for (const row of historyRes.rows) {
    const list = historyByProject.get(row.project_id) ?? [];
    list.push({
      id: row.id,
      fromStatus: row.from_status,
      toStatus: row.to_status,
      toLabel: statusLabel(row.to_status),
      note: row.note,
      changedBy: row.changed_by,
      createdAt: new Date(row.created_at).toISOString(),
    });
    historyByProject.set(row.project_id, list);
  }

  const projects: AccountProject[] = projectsRes.rows.map((row) => ({
    id: row.id,
    projectCode: row.project_code,
    title: row.title,
    status: row.status,
    statusLabel: statusLabel(row.status),
    startDate: isoOrDateOnly(row.start_date),
    estimatedEndDate: isoOrDateOnly(row.estimated_end_date),
    actualEndDate: isoOrDateOnly(row.actual_end_date),
    assignedManagerEmail: row.assigned_manager_email,
    notes: row.notes,
    orderReference: row.order_reference,
    enquiryReference: row.enquiry_reference,
    updatedAt: new Date(row.updated_at).toISOString(),
    history: historyByProject.get(row.id) ?? [],
  }));

  const notifications: AccountNotification[] = notificationsRes.rows.map((row) => ({
    id: row.id,
    eventType: row.event_type,
    title: row.title,
    message: row.message,
    link: row.link,
    readAt: iso(row.read_at),
    createdAt: new Date(row.created_at).toISOString(),
  }));

  return {
    enquiries: enquiriesRes.rows.map((row) => ({
      id: row.id,
      reference: row.reference,
      status: row.status,
      enquiryType: row.enquiry_type,
      serviceName: row.service_name,
      serviceSlug: row.service_slug,
      propertyType: row.property_type,
      projectArea: row.project_area,
      expectedBudget: row.expected_budget,
      expectedTimeline: row.expected_timeline,
      quoteAmount: row.quote_amount === null ? null : Number(row.quote_amount),
      quoteToken: row.quote_token,
      quotationNumber: row.quotation_number,
      quotationStatus: row.quotation_status,
      customerDecision: row.customer_decision,
      validUntil: isoOrDateOnly(row.valid_until),
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
      orderId: row.order_id,
      orderReference: row.order_reference,
      orderStatus: row.order_status,
      paidPaise: Number(row.paid_paise),
      duePaise: Number(row.due_paise),
      latestInvoiceId: row.latest_invoice_id,
    })),
    payments: paymentsRes.rows.map((row) => ({
      id: row.id,
      status: row.status,
      gatewayStatus: row.gateway_status,
      amountPaise: Number(row.amount_paise),
      method: row.method,
      utr: row.utr,
      failureReason: row.failure_reason,
      createdAt: new Date(row.created_at).toISOString(),
      confirmedAt: iso(row.confirmed_at),
      orderReference: row.order_reference,
      enquiryReference: row.enquiry_reference,
    })),
    invoices: invoicesRes.rows.map((row) => ({
      id: row.id,
      invoiceNumber: row.invoice_number,
      docType: row.doc_type,
      totalPaise: Number(row.total_paise),
      paidPaise: Number(row.paid_paise),
      issuedAt: new Date(row.issued_at).toISOString(),
      enquiryReference: row.enquiry_reference,
    })),
    projects,
    notifications,
    unreadCount: notifications.filter((item) => item.readAt === null).length,
  };
}

export async function markNotificationRead(input: {
  notificationId: string;
  userId: string;
  email: string;
}): Promise<boolean> {
  const result = await pool.query<{ id: string }>(
    `UPDATE notifications n
        SET read_at = COALESCE(n.read_at, NOW())
      WHERE n.id = $3
        AND (
          n.user_id = $1
          OR n.customer_id IN (
            SELECT c.id FROM customers c
             WHERE c.user_id = $1 OR (c.email IS NOT NULL AND LOWER(c.email) = LOWER($2))
          )
        )
      RETURNING n.id`,
    [input.userId, input.email.trim().toLowerCase(), input.notificationId],
  );
  return Boolean(result.rowCount);
}

export async function markAllNotificationsRead(input: {
  userId: string;
  email: string;
}): Promise<number> {
  const result = await pool.query<{ id: string }>(
    `UPDATE notifications n
        SET read_at = NOW()
      WHERE n.read_at IS NULL
        AND (
          n.user_id = $1
          OR n.customer_id IN (
            SELECT c.id FROM customers c
             WHERE c.user_id = $1 OR (c.email IS NOT NULL AND LOWER(c.email) = LOWER($2))
          )
        )
      RETURNING n.id`,
    [input.userId, input.email.trim().toLowerCase()],
  );
  return result.rowCount ?? 0;
}
