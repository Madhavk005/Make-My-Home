import "server-only";

import { pool } from "@/lib/db";
import { AdminError } from "@/lib/admin/api";
import { writeAuditLog } from "@/lib/admin/audit";
import {
  escapeLike,
  isOneOf,
  isUuid,
  parseDateOnly,
  percentLabel,
  requireInteger,
  requireString,
  type AdminPagination,
} from "@/lib/admin/core";
import { isProjectStatus, updateProjectStatus, type ProjectStatus } from "@/lib/projects";

export const MILESTONE_STATUSES = ["pending", "in_progress", "completed", "delayed"] as const;
export const TASK_STATUSES = ["todo", "in_progress", "blocked", "done", "cancelled"] as const;
export const TASK_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export const EXPENSE_CATEGORIES = [
  "material",
  "labour",
  "equipment",
  "transport",
  "subcontractor",
  "overhead",
  "other",
] as const;

export type AdminProjectListRow = {
  id: string;
  projectCode: string;
  title: string;
  status: string;
  orderId: string;
  orderReference: string | null;
  customerId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  startDate: string | null;
  estimatedEndDate: string | null;
  actualEndDate: string | null;
  assignedManagerEmail: string | null;
  budgetPaise: number;
  spentPaise: number;
  progressPercent: number;
  milestoneCount: number;
  completedMilestones: number;
  openTasks: number;
  delayed: boolean;
  updatedAt: string;
};

export async function listProjectsAdmin(input: {
  search?: string | null;
  status?: string | null;
  pagination: AdminPagination;
}): Promise<{ items: AdminProjectListRow[]; total: number }> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (input.search) {
    params.push(`%${escapeLike(input.search)}%`);
    const idx = params.length;
    conditions.push(
      `(p.project_code ILIKE $${idx} ESCAPE '\\' OR p.title ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(o.reference, '') ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(c.name, '') ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(c.phone, '') ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(p.assigned_manager_email, '') ILIKE $${idx} ESCAPE '\\')`,
    );
  }
  if (input.status) {
    params.push(input.status);
    conditions.push(`p.status = $${params.length}`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const countParams = [...params];
  const dataParams = [...params, input.pagination.pageSize, input.pagination.offset];

  const [rows, count] = await Promise.all([
    pool.query<Record<string, unknown>>(
      `SELECT p.id, p.project_code, p.title, p.status, p.order_id,
              o.reference AS order_reference, p.customer_id, c.name AS customer_name,
              c.phone AS customer_phone, p.start_date, p.estimated_end_date,
              p.actual_end_date, p.assigned_manager_email, p.budget_paise,
              p.progress_percent, p.updated_at,
              (SELECT COALESCE(SUM(x.amount_paise), 0)::bigint FROM project_expenses x
                WHERE x.project_id = p.id) AS spent_paise,
              (SELECT COUNT(*)::int FROM project_milestones m WHERE m.project_id = p.id) AS milestone_count,
              (SELECT COUNT(*)::int FROM project_milestones m
                WHERE m.project_id = p.id AND m.status = 'completed') AS completed_milestones,
              (SELECT COUNT(*)::int FROM project_tasks t
                WHERE t.project_id = p.id AND t.status NOT IN ('done','cancelled')) AS open_tasks
         FROM projects p
         LEFT JOIN orders o ON o.id = p.order_id
         LEFT JOIN customers c ON c.id = p.customer_id
         ${where}
         ORDER BY p.updated_at DESC
         LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams,
    ),
    pool.query<{ total: string | number }>(
      `SELECT COUNT(*)::bigint AS total
         FROM projects p
         LEFT JOIN orders o ON o.id = p.order_id
         LEFT JOIN customers c ON c.id = p.customer_id
         ${where}`,
      countParams,
    ),
  ]);

  const today = new Date().toISOString().slice(0, 10);
  return {
    total: Number(count.rows[0]?.total ?? 0),
    items: rows.rows.map((row) => {
      const estimatedEnd = row.estimated_end_date
        ? String(row.estimated_end_date).slice(0, 10)
        : null;
      const status = String(row.status);
      return {
        id: String(row.id),
        projectCode: String(row.project_code),
        title: String(row.title),
        status,
        orderId: String(row.order_id),
        orderReference: row.order_reference ? String(row.order_reference) : null,
        customerId: row.customer_id ? String(row.customer_id) : null,
        customerName: row.customer_name ? String(row.customer_name) : null,
        customerPhone: row.customer_phone ? String(row.customer_phone) : null,
        startDate: row.start_date ? String(row.start_date).slice(0, 10) : null,
        estimatedEndDate: estimatedEnd,
        actualEndDate: row.actual_end_date ? String(row.actual_end_date).slice(0, 10) : null,
        assignedManagerEmail: row.assigned_manager_email
          ? String(row.assigned_manager_email)
          : null,
        budgetPaise: Number(row.budget_paise ?? 0),
        spentPaise: Number(row.spent_paise ?? 0),
        progressPercent: Number(row.progress_percent ?? 0),
        milestoneCount: Number(row.milestone_count ?? 0),
        completedMilestones: Number(row.completed_milestones ?? 0),
        openTasks: Number(row.open_tasks ?? 0),
        delayed: Boolean(
          estimatedEnd &&
            estimatedEnd < today &&
            status !== "completed" &&
            status !== "cancelled",
        ),
        updatedAt: new Date(row.updated_at as string).toISOString(),
      };
    }),
  };
}

export async function getProjectDetail(projectId: string) {
  const projectRes = await pool.query<Record<string, unknown>>(
    `SELECT p.*, o.reference AS order_reference, o.amount AS order_amount, o.status AS order_status,
            e.reference AS enquiry_reference, e.service_name,
            c.name AS customer_name, c.phone AS customer_phone, c.email AS customer_email,
            c.id AS customer_id
       FROM projects p
       JOIN orders o ON o.id = p.order_id
       LEFT JOIN enquiries e ON e.id = p.enquiry_id
       LEFT JOIN customers c ON c.id = COALESCE(p.customer_id, o.customer_id)
      WHERE p.id = $1
      LIMIT 1`,
    [projectId],
  );
  if (!projectRes.rowCount) return null;
  const p = projectRes.rows[0];

  const [milestones, tasks, expenses, updates, members, documents, history] =
    await Promise.all([
      pool.query<Record<string, unknown>>(
        `SELECT id, title, description, due_date, status, progress_percent,
                sort_order, completed_at, created_at
           FROM project_milestones WHERE project_id = $1
          ORDER BY sort_order ASC, created_at ASC`,
        [projectId],
      ),
      pool.query<Record<string, unknown>>(
        `SELECT t.id, t.milestone_id, t.title, t.description, t.assigned_employee_id,
                e.name AS assignee_name, t.due_date, t.priority, t.status,
                t.completed_at, t.created_at, m.title AS milestone_title
           FROM project_tasks t
           LEFT JOIN employees e ON e.id = t.assigned_employee_id
           LEFT JOIN project_milestones m ON m.id = t.milestone_id
          WHERE t.project_id = $1
          ORDER BY
            CASE t.status WHEN 'in_progress' THEN 0 WHEN 'todo' THEN 1 WHEN 'blocked' THEN 2 ELSE 3 END,
            t.due_date NULLS LAST, t.created_at DESC`,
        [projectId],
      ),
      pool.query<Record<string, unknown>>(
        `SELECT x.id, x.category, x.description, x.amount_paise, x.incurred_on,
                x.vendor_id, v.name AS vendor_name, x.recorded_by, x.created_at
           FROM project_expenses x
           LEFT JOIN vendors v ON v.id = x.vendor_id
          WHERE x.project_id = $1
          ORDER BY x.incurred_on DESC, x.created_at DESC`,
        [projectId],
      ),
      pool.query<Record<string, unknown>>(
        `SELECT id, title, body, progress_percent, visible_to_customer, created_by, created_at
           FROM project_updates WHERE project_id = $1
          ORDER BY created_at DESC`,
        [projectId],
      ),
      pool.query<Record<string, unknown>>(
        `SELECT pm.id, pm.employee_id, pm.role_on_project, pm.assigned_at,
                e.name AS employee_name, e.employee_code, e.designation
           FROM project_members pm
           JOIN employees e ON e.id = pm.employee_id
          WHERE pm.project_id = $1
          ORDER BY pm.assigned_at ASC`,
        [projectId],
      ),
      pool.query<Record<string, unknown>>(
        `SELECT id, entity_type, document_type, title, file_name, mime_type, size_bytes,
                notes, uploaded_by, created_at
           FROM admin_documents
          WHERE entity_type = 'project' AND entity_id = $1
          ORDER BY created_at DESC`,
        [projectId],
      ),
      pool.query<Record<string, unknown>>(
        `SELECT id, from_status, to_status, note, changed_by, created_at
           FROM project_status_history WHERE project_id = $1
          ORDER BY created_at DESC LIMIT 100`,
        [projectId],
      ),
    ]);

  const toIso = (value: unknown) =>
    value ? new Date(value as string).toISOString() : null;
  const spentPaise = expenses.rows.reduce((sum, row) => sum + Number(row.amount_paise), 0);
  const estimatedEnd = p.estimated_end_date
    ? String(p.estimated_end_date).slice(0, 10)
    : null;
  const status = String(p.status);

  return {
    project: {
      id: String(p.id),
      projectCode: String(p.project_code),
      title: String(p.title),
      status,
      orderId: String(p.order_id),
      orderReference: p.order_reference ? String(p.order_reference) : null,
      orderAmount: p.order_amount !== null && p.order_amount !== undefined ? Number(p.order_amount) : null,
      orderStatus: p.order_status ? String(p.order_status) : null,
      enquiryId: p.enquiry_id ? String(p.enquiry_id) : null,
      enquiryReference: p.enquiry_reference ? String(p.enquiry_reference) : null,
      serviceName: p.service_name ? String(p.service_name) : null,
      customerId: p.customer_id ? String(p.customer_id) : null,
      customerName: p.customer_name ? String(p.customer_name) : null,
      customerPhone: p.customer_phone ? String(p.customer_phone) : null,
      customerEmail: p.customer_email ? String(p.customer_email) : null,
      startDate: p.start_date ? String(p.start_date).slice(0, 10) : null,
      estimatedEndDate: estimatedEnd,
      actualEndDate: p.actual_end_date ? String(p.actual_end_date).slice(0, 10) : null,
      assignedManagerEmail: p.assigned_manager_email ? String(p.assigned_manager_email) : null,
      budgetPaise: Number(p.budget_paise ?? 0),
      spentPaise,
      progressPercent: Number(p.progress_percent ?? 0),
      notes: p.notes ? String(p.notes) : null,
      createdAt: new Date(p.created_at as string).toISOString(),
      updatedAt: new Date(p.updated_at as string).toISOString(),
      delayed: Boolean(
        estimatedEnd &&
          estimatedEnd < new Date().toISOString().slice(0, 10) &&
          status !== "completed" &&
          status !== "cancelled",
      ),
    },
    milestones: milestones.rows.map((row) => ({
      id: String(row.id),
      title: String(row.title),
      description: row.description ? String(row.description) : null,
      dueDate: row.due_date ? String(row.due_date).slice(0, 10) : null,
      status: String(row.status),
      progressPercent: Number(row.progress_percent ?? 0),
      sortOrder: Number(row.sort_order ?? 0),
      completedAt: toIso(row.completed_at),
      createdAt: new Date(row.created_at as string).toISOString(),
    })),
    tasks: tasks.rows.map((row) => ({
      id: String(row.id),
      milestoneId: row.milestone_id ? String(row.milestone_id) : null,
      milestoneTitle: row.milestone_title ? String(row.milestone_title) : null,
      title: String(row.title),
      description: row.description ? String(row.description) : null,
      assignedEmployeeId: row.assigned_employee_id ? String(row.assigned_employee_id) : null,
      assigneeName: row.assignee_name ? String(row.assignee_name) : null,
      dueDate: row.due_date ? String(row.due_date).slice(0, 10) : null,
      priority: String(row.priority ?? "normal"),
      status: String(row.status ?? "todo"),
      completedAt: toIso(row.completed_at),
      createdAt: new Date(row.created_at as string).toISOString(),
    })),
    expenses: expenses.rows.map((row) => ({
      id: String(row.id),
      category: String(row.category),
      description: String(row.description),
      amountPaise: Number(row.amount_paise),
      incurredOn: row.incurred_on ? String(row.incurred_on).slice(0, 10) : null,
      vendorId: row.vendor_id ? String(row.vendor_id) : null,
      vendorName: row.vendor_name ? String(row.vendor_name) : null,
      recordedBy: row.recorded_by ? String(row.recorded_by) : null,
      createdAt: new Date(row.created_at as string).toISOString(),
    })),
    updates: updates.rows.map((row) => ({
      id: String(row.id),
      title: String(row.title),
      body: String(row.body),
      progressPercent: Number(row.progress_percent ?? 0),
      visibleToCustomer: Boolean(row.visible_to_customer),
      createdBy: row.created_by ? String(row.created_by) : null,
      createdAt: new Date(row.created_at as string).toISOString(),
    })),
    members: members.rows.map((row) => ({
      id: String(row.id),
      employeeId: String(row.employee_id),
      employeeName: String(row.employee_name),
      employeeCode: String(row.employee_code),
      designation: row.designation ? String(row.designation) : null,
      roleOnProject: String(row.role_on_project),
      assignedAt: new Date(row.assigned_at as string).toISOString(),
    })),
    documents: documents.rows.map((row) => ({
      id: String(row.id),
      documentType: String(row.document_type),
      title: String(row.title),
      fileName: String(row.file_name),
      mimeType: String(row.mime_type),
      sizeBytes: Number(row.size_bytes),
      notes: row.notes ? String(row.notes) : null,
      uploadedBy: row.uploaded_by ? String(row.uploaded_by) : null,
      createdAt: new Date(row.created_at as string).toISOString(),
    })),
    history: history.rows.map((row) => ({
      id: String(row.id),
      fromStatus: row.from_status ? String(row.from_status) : null,
      toStatus: String(row.to_status),
      note: row.note ? String(row.note) : null,
      changedBy: row.changed_by ? String(row.changed_by) : null,
      createdAt: new Date(row.created_at as string).toISOString(),
    })),
  };
}

export async function updateProjectAdmin(
  projectId: string,
  input: Record<string, unknown>,
  actorEmail: string,
) {
  const current = await pool.query<{ id: string; status: string }>(
    `SELECT id, status FROM projects WHERE id = $1 LIMIT 1`,
    [projectId],
  );
  if (!current.rowCount) throw new AdminError("Project not found.", 404, "NOT_FOUND");

  const sets: string[] = [];
  const params: unknown[] = [projectId];
  const changes: Record<string, unknown> = {};

  if (input.title !== undefined) {
    const title = requireString(input.title, { field: "Project title", min: 2, max: 200 });
    if (!title.ok) throw new AdminError(title.error, 400);
    params.push(title.value);
    sets.push(`title = $${params.length}`);
    changes.title = title.value;
  }
  if (input.budgetPaise !== undefined) {
    const budget = requireInteger(input.budgetPaise, { field: "Budget", min: 0 });
    if (!budget.ok) throw new AdminError(budget.error, 400);
    params.push(budget.value);
    sets.push(`budget_paise = $${params.length}`);
    changes.budgetPaise = budget.value;
  }
  if (input.progressPercent !== undefined) {
    const progress = requireInteger(input.progressPercent, { field: "Progress", min: 0, max: 100 });
    if (!progress.ok) throw new AdminError(progress.error, 400);
    params.push(progress.value);
    sets.push(`progress_percent = $${params.length}`);
    changes.progressPercent = progress.value;
  }
  if (input.startDate !== undefined) {
    const value = parseDateOnly(input.startDate);
    params.push(value);
    sets.push(`start_date = $${params.length}`);
    changes.startDate = value;
  }
  if (input.estimatedEndDate !== undefined) {
    const value = parseDateOnly(input.estimatedEndDate);
    params.push(value);
    sets.push(`estimated_end_date = $${params.length}`);
    changes.estimatedEndDate = value;
  }
  if (input.assignedManagerEmail !== undefined) {
    const value = typeof input.assignedManagerEmail === "string" && input.assignedManagerEmail.trim()
      ? input.assignedManagerEmail.trim().toLowerCase().slice(0, 200)
      : null;
    params.push(value);
    sets.push(`assigned_manager_email = $${params.length}`);
    changes.assignedManagerEmail = value;
  }
  if (input.notes !== undefined) {
    const value = typeof input.notes === "string" && input.notes.trim()
      ? input.notes.trim().slice(0, 8000)
      : null;
    params.push(value);
    sets.push(`notes = $${params.length}`);
    changes.notes = value;
  }
  if (sets.length > 0) {
    sets.push("updated_at = NOW()");
    await pool.query(`UPDATE projects SET ${sets.join(", ")} WHERE id = $1`, params);
    await writeAuditLog({
      actorEmail,
      action: "update_project",
      entityType: "project",
      entityId: projectId,
      details: changes,
    });
  }
  if (input.status !== undefined && input.status !== current.rows[0].status) {
    if (!isProjectStatus(input.status)) throw new AdminError("Invalid project status.", 400);
    await updateProjectStatus({
      projectId,
      toStatus: input.status as ProjectStatus,
      actorEmail,
    });
  }
  return { id: projectId };
}

async function assertProject(projectId: string) {
  const result = await pool.query(`SELECT 1 FROM projects WHERE id = $1 LIMIT 1`, [projectId]);
  if (!result.rowCount) throw new AdminError("Project not found.", 404, "NOT_FOUND");
}

export async function listMilestones(projectId: string) {
  const result = await pool.query<Record<string, unknown>>(
    `SELECT id, title, description, due_date, status, progress_percent, sort_order, created_at
       FROM project_milestones WHERE project_id = $1 ORDER BY sort_order ASC, created_at ASC`,
    [projectId],
  );
  return {
    items: result.rows.map((row) => ({
      id: String(row.id),
      title: String(row.title),
      description: row.description ? String(row.description) : null,
      dueDate: row.due_date ? String(row.due_date).slice(0, 10) : null,
      status: String(row.status),
      progressPercent: Number(row.progress_percent ?? 0),
      sortOrder: Number(row.sort_order ?? 0),
      createdAt: new Date(row.created_at as string).toISOString(),
    })),
  };
}

export async function createMilestone(
  projectId: string,
  input: Record<string, unknown>,
  actorEmail: string,
) {
  await assertProject(projectId);
  const title = requireString(input.title, { field: "Milestone title", min: 2, max: 180 });
  if (!title.ok) throw new AdminError(title.error, 400);
  const status = isOneOf(input.status, MILESTONE_STATUSES) ? input.status : "pending";
  const progress = requireInteger(input.progressPercent ?? (status === "completed" ? 100 : 0), {
    field: "Progress",
    min: 0,
    max: 100,
  });
  if (!progress.ok) throw new AdminError(progress.error, 400);
  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO project_milestones (
       project_id, title, description, due_date, status, progress_percent, sort_order,
       completed_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $5 = 'completed' THEN NOW() ELSE NULL END)
     RETURNING id`,
    [
      projectId,
      title.value,
      typeof input.description === "string" && input.description.trim()
        ? input.description.trim().slice(0, 2000)
        : null,
      parseDateOnly(input.dueDate),
      status,
      progress.value,
      Number.isInteger(Number(input.sortOrder)) ? Number(input.sortOrder) : 0,
    ],
  );
  await writeAuditLog({
    actorEmail,
    action: "create_project_milestone",
    entityType: "project",
    entityId: projectId,
    details: { milestoneId: inserted.rows[0].id, title: title.value },
  });
  return { id: inserted.rows[0].id };
}

export async function updateMilestone(
  projectId: string,
  milestoneId: string,
  input: Record<string, unknown>,
  actorEmail: string,
) {
  const sets: string[] = [];
  const params: unknown[] = [milestoneId, projectId];
  if (input.title !== undefined) {
    const title = requireString(input.title, { field: "Milestone title", min: 2, max: 180 });
    if (!title.ok) throw new AdminError(title.error, 400);
    params.push(title.value);
    sets.push(`title = $${params.length}`);
  }
  if (input.description !== undefined) {
    params.push(typeof input.description === "string" && input.description.trim()
      ? input.description.trim().slice(0, 2000)
      : null);
    sets.push(`description = $${params.length}`);
  }
  if (input.dueDate !== undefined) {
    params.push(parseDateOnly(input.dueDate));
    sets.push(`due_date = $${params.length}`);
  }
  if (input.status !== undefined) {
    if (!isOneOf(input.status, MILESTONE_STATUSES)) throw new AdminError("Invalid milestone status.", 400);
    params.push(input.status);
    sets.push(`status = $${params.length}`);
    sets.push(`completed_at = CASE WHEN $${params.length} = 'completed' THEN COALESCE(completed_at, NOW()) ELSE NULL END`);
  }
  if (input.progressPercent !== undefined) {
    const progress = requireInteger(input.progressPercent, { field: "Progress", min: 0, max: 100 });
    if (!progress.ok) throw new AdminError(progress.error, 400);
    params.push(progress.value);
    sets.push(`progress_percent = $${params.length}`);
  }
  if (input.sortOrder !== undefined) {
    params.push(Number(input.sortOrder) || 0);
    sets.push(`sort_order = $${params.length}`);
  }
  if (sets.length === 0) return { id: milestoneId };
  sets.push("updated_at = NOW()");
  const result = await pool.query(
    `UPDATE project_milestones SET ${sets.join(", ")} WHERE id = $1 AND project_id = $2`,
    params,
  );
  if (!result.rowCount) throw new AdminError("Milestone not found.", 404, "NOT_FOUND");
  await writeAuditLog({
    actorEmail,
    action: "update_project_milestone",
    entityType: "project",
    entityId: projectId,
    details: { milestoneId, fields: Object.keys(input) },
  });
  return { id: milestoneId };
}

export async function deleteMilestone(projectId: string, milestoneId: string, actorEmail: string) {
  const result = await pool.query(
    `DELETE FROM project_milestones WHERE id = $1 AND project_id = $2`,
    [milestoneId, projectId],
  );
  if (!result.rowCount) throw new AdminError("Milestone not found.", 404, "NOT_FOUND");
  await writeAuditLog({
    actorEmail,
    action: "delete_project_milestone",
    entityType: "project",
    entityId: projectId,
    details: { milestoneId },
  });
  return { id: milestoneId };
}

export async function listTasks(projectId: string) {
  const result = await pool.query<Record<string, unknown>>(
    `SELECT t.id, t.milestone_id, m.title AS milestone_title, t.title, t.description,
            t.assigned_employee_id, e.name AS assignee_name, t.due_date, t.priority,
            t.status, t.created_at
       FROM project_tasks t
       LEFT JOIN employees e ON e.id = t.assigned_employee_id
       LEFT JOIN project_milestones m ON m.id = t.milestone_id
      WHERE t.project_id = $1
      ORDER BY t.due_date NULLS LAST, t.created_at DESC`,
    [projectId],
  );
  return {
    items: result.rows.map((row) => ({
      id: String(row.id),
      milestoneId: row.milestone_id ? String(row.milestone_id) : null,
      milestoneTitle: row.milestone_title ? String(row.milestone_title) : null,
      title: String(row.title),
      description: row.description ? String(row.description) : null,
      assignedEmployeeId: row.assigned_employee_id ? String(row.assigned_employee_id) : null,
      assigneeName: row.assignee_name ? String(row.assignee_name) : null,
      dueDate: row.due_date ? String(row.due_date).slice(0, 10) : null,
      priority: String(row.priority ?? "normal"),
      status: String(row.status ?? "todo"),
      createdAt: new Date(row.created_at as string).toISOString(),
    })),
  };
}

export async function createTask(
  projectId: string,
  input: Record<string, unknown>,
  actorEmail: string,
) {
  await assertProject(projectId);
  const title = requireString(input.title, { field: "Task title", min: 2, max: 200 });
  if (!title.ok) throw new AdminError(title.error, 400);
  const milestoneId = isUuid(input.milestoneId) ? input.milestoneId : null;
  const employeeId = isUuid(input.assignedEmployeeId) ? input.assignedEmployeeId : null;
  const priority = isOneOf(input.priority, TASK_PRIORITIES) ? input.priority : "normal";
  const status = isOneOf(input.status, TASK_STATUSES) ? input.status : "todo";
  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO project_tasks (
       project_id, milestone_id, title, description, assigned_employee_id, due_date,
       priority, status, completed_at, created_by
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
             CASE WHEN $8 = 'done' THEN NOW() ELSE NULL END, $9)
     RETURNING id`,
    [
      projectId,
      milestoneId,
      title.value,
      typeof input.description === "string" && input.description.trim()
        ? input.description.trim().slice(0, 4000)
        : null,
      employeeId,
      parseDateOnly(input.dueDate),
      priority,
      status,
      actorEmail,
    ],
  );
  await writeAuditLog({
    actorEmail,
    action: "create_project_task",
    entityType: "project",
    entityId: projectId,
    details: { taskId: inserted.rows[0].id, title: title.value },
  });
  return { id: inserted.rows[0].id };
}

export async function updateTask(
  projectId: string,
  taskId: string,
  input: Record<string, unknown>,
  actorEmail: string,
) {
  const sets: string[] = [];
  const params: unknown[] = [taskId, projectId];
  if (input.title !== undefined) {
    const title = requireString(input.title, { field: "Task title", min: 2, max: 200 });
    if (!title.ok) throw new AdminError(title.error, 400);
    params.push(title.value);
    sets.push(`title = $${params.length}`);
  }
  if (input.description !== undefined) {
    params.push(typeof input.description === "string" && input.description.trim()
      ? input.description.trim().slice(0, 4000)
      : null);
    sets.push(`description = $${params.length}`);
  }
  if (input.status !== undefined) {
    if (!isOneOf(input.status, TASK_STATUSES)) throw new AdminError("Invalid task status.", 400);
    params.push(input.status);
    sets.push(`status = $${params.length}`);
    sets.push(`completed_at = CASE WHEN $${params.length} = 'done' THEN COALESCE(completed_at, NOW()) ELSE NULL END`);
  }
  if (input.priority !== undefined) {
    if (!isOneOf(input.priority, TASK_PRIORITIES)) throw new AdminError("Invalid task priority.", 400);
    params.push(input.priority);
    sets.push(`priority = $${params.length}`);
  }
  if (input.dueDate !== undefined) {
    params.push(parseDateOnly(input.dueDate));
    sets.push(`due_date = $${params.length}`);
  }
  if (input.assignedEmployeeId !== undefined) {
    params.push(isUuid(input.assignedEmployeeId) ? input.assignedEmployeeId : null);
    sets.push(`assigned_employee_id = $${params.length}`);
  }
  if (input.milestoneId !== undefined) {
    params.push(isUuid(input.milestoneId) ? input.milestoneId : null);
    sets.push(`milestone_id = $${params.length}`);
  }
  if (sets.length === 0) return { id: taskId };
  sets.push("updated_at = NOW()");
  const result = await pool.query(
    `UPDATE project_tasks SET ${sets.join(", ")} WHERE id = $1 AND project_id = $2`,
    params,
  );
  if (!result.rowCount) throw new AdminError("Task not found.", 404, "NOT_FOUND");
  await writeAuditLog({
    actorEmail,
    action: "update_project_task",
    entityType: "project",
    entityId: projectId,
    details: { taskId, fields: Object.keys(input) },
  });
  return { id: taskId };
}

export async function deleteTask(projectId: string, taskId: string, actorEmail: string) {
  const result = await pool.query(
    `DELETE FROM project_tasks WHERE id = $1 AND project_id = $2`,
    [taskId, projectId],
  );
  if (!result.rowCount) throw new AdminError("Task not found.", 404, "NOT_FOUND");
  await writeAuditLog({
    actorEmail,
    action: "delete_project_task",
    entityType: "project",
    entityId: projectId,
    details: { taskId },
  });
  return { id: taskId };
}

export async function listExpenses(projectId: string) {
  const result = await pool.query<Record<string, unknown>>(
    `SELECT x.id, x.category, x.description, x.amount_paise, x.incurred_on,
            x.vendor_id, v.name AS vendor_name, x.created_at
       FROM project_expenses x
       LEFT JOIN vendors v ON v.id = x.vendor_id
      WHERE x.project_id = $1
      ORDER BY x.incurred_on DESC, x.created_at DESC`,
    [projectId],
  );
  return {
    items: result.rows.map((row) => ({
      id: String(row.id),
      category: String(row.category),
      description: String(row.description),
      amountPaise: Number(row.amount_paise),
      incurredOn: row.incurred_on ? String(row.incurred_on).slice(0, 10) : null,
      vendorId: row.vendor_id ? String(row.vendor_id) : null,
      vendorName: row.vendor_name ? String(row.vendor_name) : null,
      createdAt: new Date(row.created_at as string).toISOString(),
    })),
  };
}

export async function createExpense(
  projectId: string,
  input: Record<string, unknown>,
  actorEmail: string,
) {
  await assertProject(projectId);
  const description = requireString(input.description, { field: "Description", min: 2, max: 500 });
  if (!description.ok) throw new AdminError(description.error, 400);
  const amount = requireInteger(input.amountPaise, { field: "Amount", min: 1 });
  if (!amount.ok) throw new AdminError(amount.error, 400);
  const category = isOneOf(input.category, EXPENSE_CATEGORIES) ? input.category : "other";
  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO project_expenses (
       project_id, category, description, amount_paise, incurred_on, vendor_id, recorded_by
     )
     VALUES ($1, $2, $3, $4, COALESCE($5::date, CURRENT_DATE), $6, $7)
     RETURNING id`,
    [
      projectId,
      category,
      description.value,
      amount.value,
      parseDateOnly(input.incurredOn),
      isUuid(input.vendorId) ? input.vendorId : null,
      actorEmail,
    ],
  );
  await writeAuditLog({
    actorEmail,
    action: "create_project_expense",
    entityType: "project",
    entityId: projectId,
    details: { expenseId: inserted.rows[0].id, amountPaise: amount.value, category },
  });
  return { id: inserted.rows[0].id };
}

export async function deleteExpense(projectId: string, expenseId: string, actorEmail: string) {
  const result = await pool.query(
    `DELETE FROM project_expenses WHERE id = $1 AND project_id = $2`,
    [expenseId, projectId],
  );
  if (!result.rowCount) throw new AdminError("Expense not found.", 404, "NOT_FOUND");
  await writeAuditLog({
    actorEmail,
    action: "delete_project_expense",
    entityType: "project",
    entityId: projectId,
    details: { expenseId },
  });
  return { id: expenseId };
}

export async function listProjectUpdates(projectId: string) {
  const result = await pool.query<Record<string, unknown>>(
    `SELECT id, title, body, progress_percent, visible_to_customer, created_by, created_at
       FROM project_updates WHERE project_id = $1 ORDER BY created_at DESC`,
    [projectId],
  );
  return {
    items: result.rows.map((row) => ({
      id: String(row.id),
      title: String(row.title),
      body: String(row.body),
      progressPercent: Number(row.progress_percent ?? 0),
      visibleToCustomer: Boolean(row.visible_to_customer),
      createdBy: row.created_by ? String(row.created_by) : null,
      createdAt: new Date(row.created_at as string).toISOString(),
    })),
  };
}

export async function createProjectUpdate(
  projectId: string,
  input: Record<string, unknown>,
  actorEmail: string,
) {
  await assertProject(projectId);
  const title = requireString(input.title, { field: "Update title", min: 2, max: 180 });
  if (!title.ok) throw new AdminError(title.error, 400);
  const body = requireString(input.body, { field: "Update details", min: 2, max: 8000 });
  if (!body.ok) throw new AdminError(body.error, 400);
  const progress = requireInteger(input.progressPercent ?? 0, { field: "Progress", min: 0, max: 100 });
  if (!progress.ok) throw new AdminError(progress.error, 400);
  const visible = input.visibleToCustomer !== false;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO project_updates (
         project_id, title, body, progress_percent, visible_to_customer, created_by
       )
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id`,
      [projectId, title.value, body.value, progress.value, visible, actorEmail],
    );
    await client.query(
      `UPDATE projects
          SET progress_percent = GREATEST(progress_percent, $2), updated_at = NOW()
        WHERE id = $1`,
      [projectId, progress.value],
    );
    await writeAuditLog(
      {
        actorEmail,
        action: "create_project_update",
        entityType: "project",
        entityId: projectId,
        details: { updateId: inserted.rows[0].id, progressPercent: progress.value, visible },
      },
      client,
    );
    await client.query("COMMIT");
    return { id: inserted.rows[0].id };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function deleteProjectUpdate(
  projectId: string,
  updateId: string,
  actorEmail: string,
) {
  const result = await pool.query(
    `DELETE FROM project_updates WHERE id = $1 AND project_id = $2`,
    [updateId, projectId],
  );
  if (!result.rowCount) throw new AdminError("Project update not found.", 404, "NOT_FOUND");
  await writeAuditLog({
    actorEmail,
    action: "delete_project_update",
    entityType: "project",
    entityId: projectId,
    details: { updateId },
  });
  return { id: updateId };
}

export function percentText(bps: number) {
  return `${percentLabel(bps)}%`;
}
