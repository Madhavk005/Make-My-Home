import "server-only";

import type { PoolClient } from "pg";
import { pool } from "@/lib/db";
import { createNotification } from "@/lib/notifications";

export const PROJECT_STATUSES = [
  "order_confirmed",
  "planning",
  "in_progress",
  "on_hold",
  "completed",
  "cancelled",
] as const;

export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  order_confirmed: "Order Confirmed",
  planning: "Planning",
  in_progress: "In Progress",
  on_hold: "On Hold",
  completed: "Completed",
  cancelled: "Cancelled",
};

export function isProjectStatus(value: unknown): value is ProjectStatus {
  return (
    typeof value === "string" &&
    PROJECT_STATUSES.includes(value as ProjectStatus)
  );
}

/**
 * Ensures a `projects` row exists for an order once payment reaches confirmation.
 * Idempotent per `orderId`.
 */
export async function ensureProjectForOrder(
  client: PoolClient,
  input: { orderId: string; actorEmail: string },
): Promise<string | null> {
  const existing = await client.query<{ id: string }>(
    `SELECT id FROM projects WHERE order_id = $1 LIMIT 1`,
    [input.orderId],
  );
  if (existing.rowCount) {
    return existing.rows[0].id;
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

  const projectId = created.rows[0]?.id ?? null;
  if (projectId) {
    await client.query(
      `INSERT INTO project_status_history (project_id, from_status, to_status, note, changed_by)
       VALUES ($1, NULL, 'order_confirmed', 'Order confirmed upon verified payment.', $2)`,
      [projectId, input.actorEmail],
    );
  }

  return projectId;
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
