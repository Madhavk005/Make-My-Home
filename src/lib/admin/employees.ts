import "server-only";

import { pool } from "@/lib/db";
import { AdminError } from "@/lib/admin/api";
import { writeAuditLog } from "@/lib/admin/audit";
import {
  escapeLike,
  isLikelyEmail,
  isOneOf,
  isUuid,
  parseDateOnly,
  requireString,
  type AdminPagination,
} from "@/lib/admin/core";

export const EMPLOYEE_STATUSES = ["active", "on_leave", "inactive"] as const;

export type DepartmentRow = {
  id: string;
  name: string;
  description: string | null;
  employeeCount: number;
  createdAt: string;
};

export async function listDepartments(): Promise<DepartmentRow[]> {
  const result = await pool.query<Record<string, unknown>>(
    `SELECT d.id, d.name, d.description, d.created_at,
            (SELECT COUNT(*)::int FROM employees e WHERE e.department_id = d.id) AS employee_count
       FROM departments d
      ORDER BY d.name ASC`,
  );
  return result.rows.map((row) => ({
    id: String(row.id),
    name: String(row.name),
    description: row.description ? String(row.description) : null,
    employeeCount: Number(row.employee_count ?? 0),
    createdAt: new Date(row.created_at as string).toISOString(),
  }));
}

export async function createDepartment(input: Record<string, unknown>, actorEmail: string) {
  const name = requireString(input.name, { field: "Department name", min: 2, max: 120 });
  if (!name.ok) throw new AdminError(name.error, 400);
  const description = typeof input.description === "string" && input.description.trim()
    ? input.description.trim().slice(0, 1000)
    : null;
  try {
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO departments (name, description) VALUES ($1, $2) RETURNING id`,
      [name.value, description],
    );
    await writeAuditLog({
      actorEmail,
      action: "create_department",
      entityType: "department",
      entityId: inserted.rows[0].id,
      details: { name: name.value },
    });
    return { id: inserted.rows[0].id };
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new AdminError("A department with this name already exists.", 409, "DUPLICATE_DEPARTMENT");
    }
    throw error;
  }
}

export async function updateDepartment(
  departmentId: string,
  input: Record<string, unknown>,
  actorEmail: string,
) {
  const name = requireString(input.name, { field: "Department name", min: 2, max: 120 });
  if (!name.ok) throw new AdminError(name.error, 400);
  const description = typeof input.description === "string" && input.description.trim()
    ? input.description.trim().slice(0, 1000)
    : null;
  const result = await pool.query(
    `UPDATE departments SET name = $2, description = $3 WHERE id = $1 RETURNING id`,
    [departmentId, name.value, description],
  );
  if (!result.rowCount) throw new AdminError("Department not found.", 404, "NOT_FOUND");
  await writeAuditLog({
    actorEmail,
    action: "update_department",
    entityType: "department",
    entityId: departmentId,
    details: { name: name.value },
  });
  return { id: departmentId };
}

export async function deleteDepartment(departmentId: string, actorEmail: string) {
  const used = await pool.query(
    `SELECT COUNT(*)::int AS count FROM employees WHERE department_id = $1`,
    [departmentId],
  );
  if (Number(used.rows[0]?.count ?? 0) > 0) {
    throw new AdminError("Move employees out of this department before deleting it.", 409);
  }
  const result = await pool.query(`DELETE FROM departments WHERE id = $1`, [departmentId]);
  if (!result.rowCount) throw new AdminError("Department not found.", 404, "NOT_FOUND");
  await writeAuditLog({
    actorEmail,
    action: "delete_department",
    entityType: "department",
    entityId: departmentId,
  });
  return { id: departmentId };
}

export type EmployeeRow = {
  id: string;
  employeeCode: string;
  userId: string | null;
  name: string;
  email: string | null;
  phone: string | null;
  departmentId: string | null;
  departmentName: string | null;
  designation: string | null;
  status: string;
  joinedAt: string | null;
  reportsTo: string | null;
  notes: string | null;
  createdAt: string;
  projectCount: number;
  userRoles: string[];
};

export async function listEmployees(input: {
  search?: string | null;
  status?: string | null;
  departmentId?: string | null;
  pagination: AdminPagination;
}): Promise<{ items: EmployeeRow[]; total: number }> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (input.search) {
    params.push(`%${escapeLike(input.search)}%`);
    const idx = params.length;
    conditions.push(
      `(e.name ILIKE $${idx} ESCAPE '\\' OR e.employee_code ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(e.email, '') ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(e.phone, '') ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(e.designation, '') ILIKE $${idx} ESCAPE '\\')`,
    );
  }
  if (input.status) {
    params.push(input.status);
    conditions.push(`e.status = $${params.length}`);
  }
  if (input.departmentId && isUuid(input.departmentId)) {
    params.push(input.departmentId);
    conditions.push(`e.department_id = $${params.length}`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const countParams = [...params];
  const dataParams = [...params, input.pagination.pageSize, input.pagination.offset];
  const [rows, count] = await Promise.all([
    pool.query<Record<string, unknown>>(
      `SELECT e.id, e.employee_code, e.user_id, e.name, e.email, e.phone,
              e.department_id, d.name AS department_name, e.designation, e.status,
              e.joined_at, e.reports_to, e.notes, e.created_at,
              (SELECT COUNT(*)::int FROM project_members pm WHERE pm.employee_id = e.id) AS project_count,
              COALESCE((
                SELECT array_agg(r.key ORDER BY r.key)
                  FROM user_roles ur JOIN roles r ON r.id = ur.role_id
                 WHERE ur.user_id = e.user_id
              ), ARRAY[]::text[]) AS user_roles
         FROM employees e
         LEFT JOIN departments d ON d.id = e.department_id
         ${where}
         ORDER BY e.created_at DESC
         LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams,
    ),
    pool.query<{ total: string | number }>(
      `SELECT COUNT(*)::bigint AS total FROM employees e ${where}`,
      countParams,
    ),
  ]);
  return {
    total: Number(count.rows[0]?.total ?? 0),
    items: rows.rows.map((row) => ({
      id: String(row.id),
      employeeCode: String(row.employee_code),
      userId: row.user_id ? String(row.user_id) : null,
      name: String(row.name),
      email: row.email ? String(row.email) : null,
      phone: row.phone ? String(row.phone) : null,
      departmentId: row.department_id ? String(row.department_id) : null,
      departmentName: row.department_name ? String(row.department_name) : null,
      designation: row.designation ? String(row.designation) : null,
      status: String(row.status ?? "active"),
      joinedAt: row.joined_at ? String(row.joined_at).slice(0, 10) : null,
      reportsTo: row.reports_to ? String(row.reports_to) : null,
      notes: row.notes ? String(row.notes) : null,
      createdAt: new Date(row.created_at as string).toISOString(),
      projectCount: Number(row.project_count ?? 0),
      userRoles: Array.isArray(row.user_roles) ? (row.user_roles as string[]) : [],
    })),
  };
}

function parseEmployeeInput(input: Record<string, unknown>, partial = false) {
  const result: Record<string, unknown> = {};
  if (input.name !== undefined || !partial) {
    if (typeof input.name !== "string" || input.name.trim().length < 2 || input.name.trim().length > 160) {
      throw new AdminError("Employee name must be between 2 and 160 characters.", 400);
    }
    result.name = input.name.trim();
  }
  if (input.email !== undefined) {
    if (input.email === null || input.email === "") {
      result.email = null;
    } else if (typeof input.email !== "string" || !isLikelyEmail(input.email.trim())) {
      throw new AdminError("Enter a valid employee email.", 400);
    } else {
      result.email = input.email.trim().toLowerCase();
    }
  }
  if (input.phone !== undefined) {
    result.phone = typeof input.phone === "string" && input.phone.trim()
      ? input.phone.trim().slice(0, 20)
      : null;
  }
  if (input.departmentId !== undefined) {
    if (input.departmentId === null || input.departmentId === "") {
      result.departmentId = null;
    } else if (!isUuid(input.departmentId)) {
      throw new AdminError("Invalid department.", 400);
    } else {
      result.departmentId = input.departmentId;
    }
  }
  if (input.designation !== undefined) {
    result.designation = typeof input.designation === "string" && input.designation.trim()
      ? input.designation.trim().slice(0, 120)
      : null;
  }
  if (input.status !== undefined || !partial) {
    const status = input.status ?? "active";
    if (!isOneOf(status, EMPLOYEE_STATUSES)) throw new AdminError("Invalid employee status.", 400);
    result.status = status;
  }
  if (input.joinedAt !== undefined) result.joinedAt = parseDateOnly(input.joinedAt);
  if (input.employeeCode !== undefined) {
    result.employeeCode = typeof input.employeeCode === "string" && input.employeeCode.trim()
      ? input.employeeCode.trim().toUpperCase().slice(0, 40)
      : null;
  }
  if (input.notes !== undefined) {
    result.notes = typeof input.notes === "string" && input.notes.trim()
      ? input.notes.trim().slice(0, 4000)
      : null;
  }
  return result;
}

async function findUserByEmail(email: string | null) {
  if (!email) return null;
  const result = await pool.query<{ id: string }>(
    `SELECT id FROM "user" WHERE LOWER(email) = LOWER($1) LIMIT 1`,
    [email],
  );
  return result.rows[0]?.id ?? null;
}

export async function createEmployee(input: Record<string, unknown>, actorEmail: string) {
  const e = parseEmployeeInput(input);
  const userId = await findUserByEmail((e.email as string | null) ?? null);
  try {
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO employees (
         employee_code, user_id, name, email, phone, department_id, designation,
         status, joined_at, notes
       )
       VALUES (
         COALESCE($1, 'EMP-' || UPPER(SUBSTR(REPLACE(gen_random_uuid()::text, '-', ''), 1, 8))),
         $2, $3, $4, $5, $6, $7, $8, $9, $10
       )
       RETURNING id`,
      [
        e.employeeCode ?? null,
        userId,
        e.name,
        e.email ?? null,
        e.phone ?? null,
        e.departmentId ?? null,
        e.designation ?? null,
        e.status,
        e.joinedAt ?? null,
        e.notes ?? null,
      ],
    );
    await writeAuditLog({
      actorEmail,
      action: "create_employee",
      entityType: "employee",
      entityId: inserted.rows[0].id,
      details: { name: e.name, email: e.email ?? null },
    });
    return { id: inserted.rows[0].id };
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new AdminError("Employee code already exists.", 409, "DUPLICATE_EMPLOYEE_CODE");
    }
    throw error;
  }
}

export async function updateEmployee(
  employeeId: string,
  input: Record<string, unknown>,
  actorEmail: string,
) {
  const e = parseEmployeeInput(input, true);
  const userId = e.email !== undefined ? await findUserByEmail(e.email as string | null) : undefined;
  const columnMap: Record<string, string> = {
    name: "name",
    email: "email",
    phone: "phone",
    departmentId: "department_id",
    designation: "designation",
    status: "status",
    joinedAt: "joined_at",
    employeeCode: "employee_code",
    notes: "notes",
  };
  const sets: string[] = [];
  const params: unknown[] = [employeeId];
  for (const [key, value] of Object.entries(e)) {
    params.push(value);
    sets.push(`${columnMap[key]} = $${params.length}`);
  }
  if (userId !== undefined) {
    params.push(userId);
    sets.push(`user_id = $${params.length}`);
  }
  if (sets.length === 0) return { id: employeeId };
  sets.push("updated_at = NOW()");
  let result;
  try {
    result = await pool.query(
      `UPDATE employees SET ${sets.join(", ")} WHERE id = $1 RETURNING id`,
      params,
    );
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new AdminError("Employee code already exists.", 409, "DUPLICATE_EMPLOYEE_CODE");
    }
    throw error;
  }
  if (!result.rowCount) throw new AdminError("Employee not found.", 404, "NOT_FOUND");
  await writeAuditLog({
    actorEmail,
    action: "update_employee",
    entityType: "employee",
    entityId: employeeId,
    details: { changedFields: Object.keys(e) },
  });
  return { id: employeeId };
}

export async function deleteEmployee(employeeId: string, actorEmail: string) {
  const result = await pool.query(`DELETE FROM employees WHERE id = $1`, [employeeId]);
  if (!result.rowCount) throw new AdminError("Employee not found.", 404, "NOT_FOUND");
  await writeAuditLog({
    actorEmail,
    action: "delete_employee",
    entityType: "employee",
    entityId: employeeId,
  });
  return { id: employeeId };
}

export async function listEmployeeOptions(): Promise<Array<{ id: string; label: string }>> {
  const result = await pool.query<{ id: string; name: string; employee_code: string }>(
    `SELECT id, name, employee_code FROM employees WHERE status <> 'inactive' ORDER BY name ASC LIMIT 500`,
  );
  return result.rows.map((row) => ({ id: row.id, label: `${row.name} (${row.employee_code})` }));
}

export async function listProjectMembers(projectId: string) {
  const result = await pool.query<Record<string, unknown>>(
    `SELECT pm.id, pm.employee_id, pm.role_on_project, pm.assigned_at,
            e.name AS employee_name, e.employee_code, e.designation
       FROM project_members pm
       JOIN employees e ON e.id = pm.employee_id
      WHERE pm.project_id = $1
      ORDER BY pm.assigned_at ASC`,
    [projectId],
  );
  return result.rows.map((row) => ({
    id: String(row.id),
    employeeId: String(row.employee_id),
    employeeName: String(row.employee_name),
    employeeCode: String(row.employee_code),
    designation: row.designation ? String(row.designation) : null,
    roleOnProject: String(row.role_on_project),
    assignedAt: new Date(row.assigned_at as string).toISOString(),
  }));
}

export async function assignProjectMember(input: {
  projectId: string;
  employeeId: unknown;
  roleOnProject?: unknown;
  actorEmail: string;
}) {
  if (!isUuid(input.employeeId)) throw new AdminError("Choose an employee.", 400);
  const role = typeof input.roleOnProject === "string" && input.roleOnProject.trim()
    ? input.roleOnProject.trim().slice(0, 80)
    : "Team member";
  try {
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO project_members (project_id, employee_id, role_on_project)
       VALUES ($1, $2, $3)
       ON CONFLICT (project_id, employee_id)
       DO UPDATE SET role_on_project = EXCLUDED.role_on_project
       RETURNING id`,
      [input.projectId, input.employeeId, role],
    );
    await writeAuditLog({
      actorEmail: input.actorEmail,
      action: "assign_project_member",
      entityType: "project",
      entityId: input.projectId,
      details: { employeeId: input.employeeId, role },
    });
    return { id: inserted.rows[0].id };
  } catch (error) {
    if ((error as { code?: string }).code === "23503") {
      throw new AdminError("Employee or project not found.", 404);
    }
    throw error;
  }
}

export async function removeProjectMember(
  projectId: string,
  memberId: string,
  actorEmail: string,
) {
  const result = await pool.query(
    `DELETE FROM project_members WHERE id = $1 AND project_id = $2`,
    [memberId, projectId],
  );
  if (!result.rowCount) throw new AdminError("Project member not found.", 404, "NOT_FOUND");
  await writeAuditLog({
    actorEmail,
    action: "remove_project_member",
    entityType: "project",
    entityId: projectId,
    details: { memberId },
  });
  return { id: memberId };
}
