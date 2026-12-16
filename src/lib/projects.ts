import "server-only";

import type { PoolClient } from "pg";
import { pool } from "@/lib/db";
import { createNotification } from "@/lib/notifications";
import {
  PROJECT_STATUS_LABELS,
  isProjectStatus,
  type ProjectStatus,
} from "@/lib/project-core";

export {
  PROJECT_STATUSES,
  PROJECT_STATUS_LABELS,
  isProjectStatus,
  type ProjectStatus,
} from "@/lib/project-core";

/**
 * Ensures a `projects` row exists for an order once payment reaches confirmation.
 * Idempotent per `orderId`.
 */
export async function ensureProjectForOrder(
  client: PoolClient,
  input: { orderId: string; actorEmail: string },
): Promise<string | null> {
  const existing = await client.query<{ id: string; status: string }>(
    `SELECT id, status FROM projects WHERE order_id = $1 LIMIT 1`,
    [input.orderId],
  );
  if (existing.rowCount) {
    const project = existing.rows[0];
    // A fully refunded order cancels its project. If the customer later pays a
    // reopened milestone, the same project becomes active again instead of
    // silently staying cancelled.
    if (project.status === "cancelled") {
      await client.query(
        `UPDATE projects
            SET status = 'order_confirmed', updated_at = NOW()
          WHERE id = $1`,
        [project.id],
      );
      await client.query(
        `INSERT INTO project_status_history (project_id, from_status, to_status, note, changed_by)
         VALUES ($1, 'cancelled', 'order_confirmed', 'Order re-confirmed after a later verified payment.', $2)`,
        [project.id, input.actorEmail],
      );
    }
    return project.id;
  }

  const info = await client.query<{
    enquiry_id: string | null;
    customer_id: string | null;
    user_id: string | null;
    service_name: string | null;
    reference: string | null;
  }>(
    `SELECT o.enquiry_id, COALESCE(o.customer_id, e.customer_id) AS customer_id,
            e.user_id, e.service_name, e.reference
       FROM orders o
       LEFT JOIN enquiries e ON e.id = o.enquiry_id
      WHERE o.id = $1
      LIMIT 1`,
    [input.orderId],
  );

  if (!info.rowCount) return null;
  const row = info.rows[0];
  const title = row.service_name
    ? `${row.service_name}${row.reference ? ` (${row.reference})` : ""}`
    : `Home Project${row.reference ? ` (${row.reference})` : ""}`;

  const created = await client.query<{ id: string }>(
    `INSERT INTO projects (order_id, enquiry_id, customer_id, user_id, title, status)
     VALUES ($1, $2, $3, $4, $5, 'order_confirmed')
     ON CONFLICT (order_id) DO NOTHING
     RETURNING id`,
    [input.orderId, row.enquiry_id, row.customer_id, row.user_id, title],
  );

  let projectId = created.rows[0]?.id ?? null;
  if (!projectId) {
    // A concurrent confirmation won the insert. Read the committed row so the
    // caller can verify that a project really exists before committing money.
    const raced = await client.query<{ id: string }>(
      `SELECT id FROM projects WHERE order_id = $1 LIMIT 1`,
      [input.orderId],
    );
    projectId = raced.rows[0]?.id ?? null;
  }

  if (!projectId) {
    throw new Error("Could not create or find the project for this order.");
  }

  if (created.rowCount) {
    await client.query(
      `INSERT INTO project_status_history (project_id, from_status, to_status, note, changed_by)
       VALUES ($1, NULL, 'order_confirmed', 'Order confirmed upon verified payment.', $2)`,
      [projectId, input.actorEmail],
    );
  }

  return projectId;
}

/**
 * Cancels the project attached to an order whose last settled payment was fully
 * refunded. A completed project is left untouched so a post-completion refund
 * does not rewrite delivery history. Returns the cancelled project id, if any.
 */
export async function cancelProjectForRefundedOrder(
  client: PoolClient,
  input: { orderId: string; actorEmail: string; reason: string },
): Promise<string | null> {
  const found = await client.query<{ id: string; status: string }>(
    `SELECT id, status
       FROM projects
      WHERE order_id = $1
      FOR UPDATE`,
    [input.orderId],
  );
  if (!found.rowCount) return null;

  const project = found.rows[0];
  if (project.status === "cancelled" || project.status === "completed") {
    return null;
  }

  await client.query(
    `UPDATE projects
        SET status = 'cancelled', updated_at = NOW()
      WHERE id = $1`,
    [project.id],
  );

  await client.query(
    `INSERT INTO project_status_history (project_id, from_status, to_status, note, changed_by)
     VALUES ($1, $2, 'cancelled', $3, $4)`,
    [project.id, project.status, input.reason, input.actorEmail],
  );

  return project.id;
}

export async function updateProjectStatus(input: {
  projectId: string;
  toStatus: ProjectStatus;
  note?: string | null;
  startDate?: string | null;
  estimatedEndDate?: string | null;
  assignedManagerEmail?: string | null;
  actorEmail: string;
}): Promise<void> {
  const client = await pool.connect();
  let notify: {
    userId: string | null;
    customerId: string | null;
    email: string | null;
    title: string;
    projectCode: string;
  } | null = null;

  try {
    await client.query("BEGIN");

    const found = await client.query<{
      id: string;
      status: ProjectStatus;
      project_code: string;
      title: string;
      user_id: string | null;
      customer_id: string | null;
      customer_email: string | null;
    }>(
      `SELECT p.id, p.status, p.project_code, p.title, p.user_id, p.customer_id, e.customer_email
         FROM projects p
         LEFT JOIN enquiries e ON e.id = p.enquiry_id
        WHERE p.id = $1
        FOR UPDATE`,
      [input.projectId],
    );

    if (!found.rowCount) {
      throw new Error("Project not found.");
    }

    const project = found.rows[0];
    const fromStatus = project.status;

    await client.query(
      `UPDATE projects
          SET status = $2,
              start_date = COALESCE($3::date, start_date),
              estimated_end_date = COALESCE($4::date, estimated_end_date),
              actual_end_date = CASE WHEN $2 = 'completed' THEN COALESCE(actual_end_date, CURRENT_DATE) ELSE actual_end_date END,
              assigned_manager_email = COALESCE($5, assigned_manager_email),
              notes = COALESCE($6, notes),
              updated_at = NOW()
        WHERE id = $1`,
      [
        project.id,
        input.toStatus,
        input.startDate || null,
        input.estimatedEndDate || null,
        input.assignedManagerEmail?.trim() || null,
        input.note?.trim() || null,
      ],
    );

    if (fromStatus !== input.toStatus || input.note?.trim()) {
      await client.query(
        `INSERT INTO project_status_history (project_id, from_status, to_status, note, changed_by)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          project.id,
          fromStatus,
          input.toStatus,
          input.note?.trim() || null,
          input.actorEmail,
        ],
      );
    }

    await client.query(
      `INSERT INTO audit_logs (actor_email, action, entity_type, entity_id, details)
       VALUES ($1, 'update_project_status', 'project', $2, $3::jsonb)`,
      [
        input.actorEmail,
        project.id,
        JSON.stringify({
          projectCode: project.project_code,
          fromStatus,
          toStatus: input.toStatus,
          note: input.note ?? null,
        }),
      ],
    );

    await client.query("COMMIT");

    notify = {
      userId: project.user_id,
      customerId: project.customer_id,
      email: project.customer_email,
      title: project.title,
      projectCode: project.project_code,
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }

  if (notify) {
    await createNotification({
      userId: notify.userId,
      customerId: notify.customerId,
      recipientEmail: notify.email,
      eventType: "project_status_updated",
      title: `Project ${notify.projectCode} updated: ${PROJECT_STATUS_LABELS[input.toStatus]}`,
      message: input.note?.trim()
        ? `${notify.title} moved to ${PROJECT_STATUS_LABELS[input.toStatus]}. Note: ${input.note.trim()}`
        : `${notify.title} is now ${PROJECT_STATUS_LABELS[input.toStatus]}.`,
      link: "/account",
    });
  }
}

export type AdminProjectRow = {
  id: string;
  projectCode: string;
  title: string;
  status: ProjectStatus;
  orderId: string;
  orderReference: string | null;
  enquiryId: string | null;
  enquiryReference: string | null;
  customerName: string | null;
  customerPhone: string | null;
  customerEmail: string | null;
  startDate: string | null;
  estimatedEndDate: string | null;
  actualEndDate: string | null;
  assignedManagerEmail: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
};

function toDateOnly(value: string | Date | null): string | null {
  if (!value) return null;
  return new Date(value).toISOString().slice(0, 10);
}

export async function loadAdminProjects(input: {
  status?: string | null;
  search?: string | null;
  projectId?: string | null;
  limit?: number;
} = {}): Promise<AdminProjectRow[]> {
  const status = isProjectStatus(input.status) ? input.status : null;
  const search = input.search?.trim().slice(0, 80) || null;
  const limit = Math.min(Math.max(Math.round(input.limit ?? 100), 1), 200);
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (input.projectId) {
    params.push(input.projectId);
    conditions.push(`p.id = $${params.length}`);
  }
  if (status) {
    params.push(status);
    conditions.push(`p.status = $${params.length}`);
  }
  if (search) {
    params.push(`%${search.replace(/[\\%_]/g, (char) => `\\${char}`)}%`);
    const idx = params.length;
    conditions.push(
      `(p.project_code ILIKE $${idx} ESCAPE '\\' OR p.title ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(o.reference, '') ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(e.customer_name, '') ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(e.customer_phone, '') ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(p.assigned_manager_email, '') ILIKE $${idx} ESCAPE '\\')`,
    );
  }
  params.push(limit);

  const result = await pool.query<{
    id: string;
    project_code: string;
    title: string;
    status: string;
    order_id: string;
    order_reference: string | null;
    enquiry_id: string | null;
    enquiry_reference: string | null;
    customer_name: string | null;
    customer_phone: string | null;
    customer_email: string | null;
    start_date: string | Date | null;
    estimated_end_date: string | Date | null;
    actual_end_date: string | Date | null;
    assigned_manager_email: string | null;
    notes: string | null;
    created_at: string | Date;
    updated_at: string | Date;
  }>(
    `SELECT p.id, p.project_code, p.title, p.status, p.order_id,
            o.reference AS order_reference,
            p.enquiry_id, e.reference AS enquiry_reference,
            e.customer_name, e.customer_phone, e.customer_email,
            p.start_date, p.estimated_end_date, p.actual_end_date,
            p.assigned_manager_email, p.notes, p.created_at, p.updated_at
       FROM projects p
       LEFT JOIN orders o ON o.id = p.order_id
       LEFT JOIN enquiries e ON e.id = p.enquiry_id
      ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""}
      ORDER BY p.updated_at DESC
      LIMIT $${params.length}`,
    params,
  );

  return result.rows.map((row) => ({
    id: row.id,
    projectCode: row.project_code,
    title: row.title,
    status: isProjectStatus(row.status) ? row.status : "order_confirmed",
    orderId: row.order_id,
    orderReference: row.order_reference,
    enquiryId: row.enquiry_id,
    enquiryReference: row.enquiry_reference,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    customerEmail: row.customer_email,
    startDate: toDateOnly(row.start_date),
    estimatedEndDate: toDateOnly(row.estimated_end_date),
    actualEndDate: toDateOnly(row.actual_end_date),
    assignedManagerEmail: row.assigned_manager_email,
    notes: row.notes,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  }));
}

export type ProjectHistoryEntry = {
  id: string;
  fromStatus: string | null;
  toStatus: string;
  note: string | null;
  changedBy: string | null;
  createdAt: string;
};

export async function loadProjectHistory(projectId: string): Promise<ProjectHistoryEntry[]> {
  const result = await pool.query<{
    id: string;
    from_status: string | null;
    to_status: string;
    note: string | null;
    changed_by: string | null;
    created_at: string | Date;
  }>(
    `SELECT id, from_status, to_status, note, changed_by, created_at
       FROM project_status_history
      WHERE project_id = $1
      ORDER BY created_at DESC
      LIMIT 100`,
    [projectId],
  );

  return result.rows.map((row) => ({
    id: row.id,
    fromStatus: row.from_status,
    toStatus: row.to_status,
    note: row.note,
    changedBy: row.changed_by,
    createdAt: new Date(row.created_at).toISOString(),
  }));
}
