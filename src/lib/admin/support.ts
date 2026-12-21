import "server-only";

import { pool } from "@/lib/db";
import { AdminError } from "@/lib/admin/api";
import { writeAuditLog } from "@/lib/admin/audit";
import {
  escapeLike,
  isOneOf,
  isUuid,
  requireInteger,
  requireString,
  type AdminPagination,
} from "@/lib/admin/core";

export const TICKET_STATUSES = [
  "open",
  "in_progress",
  "waiting_customer",
  "resolved",
  "closed",
] as const;
export const TICKET_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export const TICKET_CATEGORIES = [
  "general",
  "quotation",
  "payment",
  "project",
  "quality",
  "complaint",
  "refund",
] as const;

export type TicketRow = {
  id: string;
  ticketNumber: string;
  customerId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  enquiryId: string | null;
  orderId: string | null;
  subject: string;
  description: string;
  category: string;
  priority: string;
  status: string;
  assignedTo: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  noteCount: number;
};

export async function listTickets(input: {
  search?: string | null;
  status?: string | null;
  priority?: string | null;
  category?: string | null;
  assignedTo?: string | null;
  pagination: AdminPagination;
}): Promise<{ items: TicketRow[]; total: number }> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (input.search) {
    params.push(`%${escapeLike(input.search)}%`);
    const idx = params.length;
    conditions.push(
      `(t.ticket_number ILIKE $${idx} ESCAPE '\\' OR t.subject ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(t.description, '') ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(c.name, '') ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(c.phone, '') ILIKE $${idx} ESCAPE '\\')`,
    );
  }
  if (input.status) {
    params.push(input.status);
    conditions.push(`t.status = $${params.length}`);
  }
  if (input.priority) {
    params.push(input.priority);
    conditions.push(`t.priority = $${params.length}`);
  }
  if (input.category) {
    params.push(input.category);
    conditions.push(`t.category = $${params.length}`);
  }
  if (input.assignedTo) {
    params.push(input.assignedTo);
    conditions.push(`t.assigned_to = $${params.length}`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const countParams = [...params];
  const dataParams = [...params, input.pagination.pageSize, input.pagination.offset];

  const [rows, count] = await Promise.all([
    pool.query<Record<string, unknown>>(
      `SELECT t.id, t.ticket_number, t.customer_id, c.name AS customer_name,
              c.phone AS customer_phone, t.enquiry_id, t.order_id, t.subject,
              t.description, t.category, t.priority, t.status, t.assigned_to,
              t.resolved_at, t.created_at, t.updated_at,
              (SELECT COUNT(*)::int FROM support_ticket_notes n WHERE n.ticket_id = t.id) AS note_count
         FROM support_tickets t
         LEFT JOIN customers c ON c.id = t.customer_id
         ${where}
         ORDER BY
           CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
           t.created_at DESC
         LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams,
    ),
    pool.query<{ total: string | number }>(
      `SELECT COUNT(*)::bigint AS total
         FROM support_tickets t
         LEFT JOIN customers c ON c.id = t.customer_id
         ${where}`,
      countParams,
    ),
  ]);

  return {
    total: Number(count.rows[0]?.total ?? 0),
    items: rows.rows.map((row) => ({
      id: String(row.id),
      ticketNumber: String(row.ticket_number),
      customerId: row.customer_id ? String(row.customer_id) : null,
      customerName: row.customer_name ? String(row.customer_name) : null,
      customerPhone: row.customer_phone ? String(row.customer_phone) : null,
      enquiryId: row.enquiry_id ? String(row.enquiry_id) : null,
      orderId: row.order_id ? String(row.order_id) : null,
      subject: String(row.subject),
      description: String(row.description),
      category: String(row.category),
      priority: String(row.priority),
      status: String(row.status),
      assignedTo: row.assigned_to ? String(row.assigned_to) : null,
      resolvedAt: row.resolved_at
        ? new Date(row.resolved_at as string).toISOString()
        : null,
      createdAt: new Date(row.created_at as string).toISOString(),
      updatedAt: new Date(row.updated_at as string).toISOString(),
      noteCount: Number(row.note_count ?? 0),
    })),
  };
}

export async function getTicketDetail(ticketId: string) {
  const ticketRes = await pool.query<Record<string, unknown>>(
    `SELECT t.*, c.name AS customer_name, c.phone AS customer_phone,
            c.email AS customer_email
       FROM support_tickets t
       LEFT JOIN customers c ON c.id = t.customer_id
      WHERE t.id = $1 LIMIT 1`,
    [ticketId],
  );
  if (!ticketRes.rowCount) return null;
  const t = ticketRes.rows[0];
  const notes = await pool.query<Record<string, unknown>>(
    `SELECT id, note, is_internal, created_by, created_at
       FROM support_ticket_notes WHERE ticket_id = $1
      ORDER BY created_at ASC`,
    [ticketId],
  );
  return {
    ticket: {
      id: String(t.id),
      ticketNumber: String(t.ticket_number),
      customerId: t.customer_id ? String(t.customer_id) : null,
      customerName: t.customer_name ? String(t.customer_name) : null,
      customerPhone: t.customer_phone ? String(t.customer_phone) : null,
      customerEmail: t.customer_email ? String(t.customer_email) : null,
      enquiryId: t.enquiry_id ? String(t.enquiry_id) : null,
      orderId: t.order_id ? String(t.order_id) : null,
      subject: String(t.subject),
      description: String(t.description),
      category: String(t.category),
      priority: String(t.priority),
      status: String(t.status),
      assignedTo: t.assigned_to ? String(t.assigned_to) : null,
      resolvedAt: t.resolved_at ? new Date(t.resolved_at as string).toISOString() : null,
      createdAt: new Date(t.created_at as string).toISOString(),
      updatedAt: new Date(t.updated_at as string).toISOString(),
    },
    notes: notes.rows.map((note) => ({
      id: String(note.id),
      note: String(note.note),
      isInternal: Boolean(note.is_internal),
      createdBy: note.created_by ? String(note.created_by) : null,
      createdAt: new Date(note.created_at as string).toISOString(),
    })),
  };
}

export async function createTicket(input: Record<string, unknown>, actorEmail: string) {
  const subject = requireString(input.subject, { field: "Subject", min: 3, max: 200 });
  if (!subject.ok) throw new AdminError(subject.error, 400);
  const description = requireString(input.description, {
    field: "Description",
    min: 5,
    max: 8000,
  });
  if (!description.ok) throw new AdminError(description.error, 400);
  const category = isOneOf(input.category, TICKET_CATEGORIES) ? input.category : "general";
  const priority = isOneOf(input.priority, TICKET_PRIORITIES) ? input.priority : "normal";
  const customerId = isUuid(input.customerId) ? input.customerId : null;
  const enquiryId = isUuid(input.enquiryId) ? input.enquiryId : null;
  const orderId = isUuid(input.orderId) ? input.orderId : null;

  const inserted = await pool.query<{ id: string; ticket_number: string }>(
    `INSERT INTO support_tickets (
       customer_id, enquiry_id, order_id, subject, description, category,
       priority, status, assigned_to, created_by
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'open', $8, $9)
     RETURNING id, ticket_number`,
    [
      customerId,
      enquiryId,
      orderId,
      subject.value,
      description.value,
      category,
      priority,
      typeof input.assignedTo === "string" && input.assignedTo.trim()
        ? input.assignedTo.trim().slice(0, 200)
        : null,
      actorEmail,
    ],
  );
  await writeAuditLog({
    actorEmail,
    action: "create_support_ticket",
    entityType: "support_ticket",
    entityId: inserted.rows[0].id,
    details: { ticketNumber: inserted.rows[0].ticket_number, priority },
  });
  return { id: inserted.rows[0].id, ticketNumber: inserted.rows[0].ticket_number };
}

export async function updateTicket(
  ticketId: string,
  input: Record<string, unknown>,
  actorEmail: string,
) {
  const sets: string[] = [];
  const params: unknown[] = [ticketId];
  const changes: Record<string, unknown> = {};

  if (input.status !== undefined) {
    if (!isOneOf(input.status, TICKET_STATUSES)) {
      throw new AdminError("Invalid ticket status.", 400);
    }
    params.push(input.status);
    sets.push(`status = $${params.length}`);
    changes.status = input.status;
    if (input.status === "resolved" || input.status === "closed") {
      sets.push("resolved_at = COALESCE(resolved_at, NOW())");
    }
  }
  if (input.priority !== undefined) {
    if (!isOneOf(input.priority, TICKET_PRIORITIES)) {
      throw new AdminError("Invalid ticket priority.", 400);
    }
    params.push(input.priority);
    sets.push(`priority = $${params.length}`);
    changes.priority = input.priority;
  }
  if (input.category !== undefined) {
    if (!isOneOf(input.category, TICKET_CATEGORIES)) {
      throw new AdminError("Invalid ticket category.", 400);
    }
    params.push(input.category);
    sets.push(`category = $${params.length}`);
    changes.category = input.category;
  }
  if (input.assignedTo !== undefined) {
    const value = typeof input.assignedTo === "string" && input.assignedTo.trim()
      ? input.assignedTo.trim().slice(0, 200)
      : null;
    params.push(value);
    sets.push(`assigned_to = $${params.length}`);
    changes.assignedTo = value;
  }
  if (sets.length === 0) return { id: ticketId };
  sets.push("updated_at = NOW()");
  const result = await pool.query(
    `UPDATE support_tickets SET ${sets.join(", ")} WHERE id = $1 RETURNING id`,
    params,
  );
  if (!result.rowCount) throw new AdminError("Ticket not found.", 404, "NOT_FOUND");
  await writeAuditLog({
    actorEmail,
    action: "update_support_ticket",
    entityType: "support_ticket",
    entityId: ticketId,
    details: changes,
  });
  return { id: ticketId };
}

export async function addTicketNote(input: {
  ticketId: string;
  note: string;
  isInternal?: boolean;
  actorEmail: string;
}) {
  const note = input.note.trim();
  if (!note || note.length > 4000) {
    throw new AdminError("Note must be between 1 and 4000 characters.", 400);
  }
  const exists = await pool.query(`SELECT 1 FROM support_tickets WHERE id = $1`, [
    input.ticketId,
  ]);
  if (!exists.rowCount) throw new AdminError("Ticket not found.", 404, "NOT_FOUND");
  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO support_ticket_notes (ticket_id, note, is_internal, created_by)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [input.ticketId, note, input.isInternal !== false, input.actorEmail],
  );
  await pool.query(
    `UPDATE support_tickets SET updated_at = NOW() WHERE id = $1`,
    [input.ticketId],
  );
  await writeAuditLog({
    actorEmail: input.actorEmail,
    action: "add_support_ticket_note",
    entityType: "support_ticket",
    entityId: input.ticketId,
    details: { noteId: inserted.rows[0].id },
  });
  return { id: inserted.rows[0].id };
}

export async function listFeedback(input: { pagination: AdminPagination }) {
  const [rows, count] = await Promise.all([
    pool.query<Record<string, unknown>>(
      `SELECT f.id, f.rating, f.comment, f.created_at, f.customer_id,
              c.name AS customer_name, f.ticket_id, t.ticket_number
         FROM customer_feedback f
         LEFT JOIN customers c ON c.id = f.customer_id
         LEFT JOIN support_tickets t ON t.id = f.ticket_id
        ORDER BY f.created_at DESC
        LIMIT $1 OFFSET $2`,
      [input.pagination.pageSize, input.pagination.offset],
    ),
    pool.query<{ total: string | number }>(
      `SELECT COUNT(*)::bigint AS total FROM customer_feedback`,
    ),
  ]);
  return {
    total: Number(count.rows[0]?.total ?? 0),
    items: rows.rows.map((row) => ({
      id: String(row.id),
      rating: Number(row.rating),
      comment: row.comment ? String(row.comment) : null,
      customerId: row.customer_id ? String(row.customer_id) : null,
      customerName: row.customer_name ? String(row.customer_name) : null,
      ticketId: row.ticket_id ? String(row.ticket_id) : null,
      ticketNumber: row.ticket_number ? String(row.ticket_number) : null,
      createdAt: new Date(row.created_at as string).toISOString(),
    })),
  };
}

export async function createFeedback(input: Record<string, unknown>) {
  const ratingRes = requireInteger(input.rating, { field: "Rating", min: 1, max: 5 });
  if (!ratingRes.ok) throw new AdminError(ratingRes.error, 400);
  const customerId = isUuid(input.customerId) ? input.customerId : null;
  const ticketId = isUuid(input.ticketId) ? input.ticketId : null;
  const comment = typeof input.comment === "string" && input.comment.trim()
    ? input.comment.trim().slice(0, 2000)
    : null;
  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO customer_feedback (customer_id, ticket_id, rating, comment)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [customerId, ticketId, ratingRes.value, comment],
  );
  return { id: inserted.rows[0].id };
}

export async function getSupportSummary() {
  const row = (
    await pool.query(
      `SELECT
         (SELECT COUNT(*)::int FROM support_tickets WHERE status IN ('open','in_progress')) AS open_tickets,
         (SELECT COUNT(*)::int FROM support_tickets WHERE priority IN ('high','urgent') AND status NOT IN ('resolved','closed')) AS urgent_tickets,
         (SELECT COUNT(*)::int FROM support_tickets WHERE status IN ('resolved','closed')) AS resolved_tickets,
         (SELECT COALESCE(AVG(rating), 0)::numeric(4,2) FROM customer_feedback) AS avg_rating`,
    )
  ).rows[0];
  return {
    openTickets: Number(row?.open_tickets ?? 0),
    urgentTickets: Number(row?.urgent_tickets ?? 0),
    resolvedTickets: Number(row?.resolved_tickets ?? 0),
    avgRating: Number(row?.avg_rating ?? 0),
  };
}
