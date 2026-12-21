import "server-only";

import { pool } from "@/lib/db";
import { AdminError } from "@/lib/admin/api";
import { writeAuditLog } from "@/lib/admin/audit";
import {
  ALL_PERMISSIONS,
  ROLE_LABELS,
  isInternalRole,
  type PermissionKey,
} from "@/lib/rbac-core";
import {
  escapeLike,
  isUuid,
  type AdminPagination,
} from "@/lib/admin/core";

export type AdminUserRow = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  createdAt: string;
  roles: Array<{ key: string; name: string }>;
  isInternal: boolean;
  isBlocked: boolean;
};

export async function listUsers(input: {
  search?: string | null;
  role?: string | null;
  pagination: AdminPagination;
}): Promise<{ items: AdminUserRow[]; total: number }> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (input.search) {
    params.push(`%${escapeLike(input.search)}%`);
    const idx = params.length;
    conditions.push(
      `(u.name ILIKE $${idx} ESCAPE '\\' OR u.email ILIKE $${idx} ESCAPE '\\')`,
    );
  }
  if (input.role && isInternalRole(input.role)) {
    params.push(input.role);
    conditions.push(
      `EXISTS (
         SELECT 1 FROM user_roles ur2 JOIN roles r2 ON r2.id = ur2.role_id
          WHERE ur2.user_id = u.id AND r2.key = $${params.length}
       )`,
    );
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const countParams = [...params];
  const dataParams = [...params, input.pagination.pageSize, input.pagination.offset];
  const [rows, count] = await Promise.all([
    pool.query<Record<string, unknown>>(
      `SELECT u.id, u.name, u.email, u."emailVerified", u."createdAt", u."banned",
              COALESCE((
                SELECT json_agg(json_build_object('key', r.key, 'name', r.name) ORDER BY r.key)
                  FROM user_roles ur JOIN roles r ON r.id = ur.role_id
                 WHERE ur.user_id = u.id
              ), '[]'::json) AS roles
         FROM "user" u
         ${where}
         ORDER BY u."createdAt" DESC
         LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams,
    ),
    pool.query<{ total: string | number }>(
      `SELECT COUNT(*)::bigint AS total FROM "user" u ${where}`,
      countParams,
    ),
  ]);
  return {
    total: Number(count.rows[0]?.total ?? 0),
    items: rows.rows.map((row) => {
      const roles = Array.isArray(row.roles)
        ? (row.roles as Array<{ key: string; name: string }>)
        : [];
      return {
        id: String(row.id),
        name: String(row.name ?? ""),
        email: String(row.email ?? ""),
        emailVerified: Boolean(row.emailVerified),
        createdAt: new Date(row.createdAt as string).toISOString(),
        roles,
        isInternal: roles.some((role) => isInternalRole(role.key)),
        isBlocked: Boolean(row.banned),
      };
    }),
  };
}

export type RoleRow = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  userCount: number;
  permissions: string[];
};

export async function listRoles(): Promise<RoleRow[]> {
  const result = await pool.query<Record<string, unknown>>(
    `SELECT r.id, r.key, r.name, r.description, r.is_system,
            (SELECT COUNT(*)::int FROM user_roles ur WHERE ur.role_id = r.id) AS user_count,
            COALESCE((
              SELECT array_agg(p.key ORDER BY p.key)
                FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id
               WHERE rp.role_id = r.id
            ), ARRAY[]::text[]) AS permissions
       FROM roles r
      ORDER BY
        CASE r.key WHEN 'super_admin' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,
        r.name ASC`,
  );
  return result.rows.map((row) => ({
    id: String(row.id),
    key: String(row.key),
    name: String(row.name),
    description: row.description ? String(row.description) : null,
    isSystem: Boolean(row.is_system),
    userCount: Number(row.user_count ?? 0),
    permissions: Array.isArray(row.permissions) ? (row.permissions as string[]) : [],
  }));
}

export async function listPermissionOptions() {
  return ALL_PERMISSIONS.map((key) => ({ key, module: key.split(":")[0] }));
}

export async function assignUserRole(input: {
  userId: string;
  roleKey: unknown;
  actorEmail: string;
  actorIsSuperAdmin: boolean;
}) {
  if (!isUuid(input.userId)) throw new AdminError("User not found.", 404, "NOT_FOUND");
  if (typeof input.roleKey !== "string" || !(input.roleKey in ROLE_LABELS)) {
    throw new AdminError("Invalid role.", 400);
  }
  const roleKey = input.roleKey;
  // Only super admins can grant super_admin or admin roles; prevent privilege escalation.
  if (!input.actorIsSuperAdmin && (roleKey === "super_admin" || roleKey === "admin" || roleKey === "finance_manager")) {
    throw new AdminError("Only a super admin can grant this role.", 403, "FORBIDDEN");
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const user = await client.query<{ email: string | null }>(
      `SELECT email FROM "user" WHERE id = $1 FOR UPDATE`,
      [input.userId],
    );
    if (!user.rowCount) throw new AdminError("User not found.", 404, "NOT_FOUND");
    const role = await client.query<{ id: string; name: string }>(
      `SELECT id, name FROM roles WHERE key = $1 LIMIT 1`,
      [roleKey],
    );
    if (!role.rowCount) throw new AdminError("Role not found.", 404, "NOT_FOUND");
    await client.query(
      `INSERT INTO user_roles (user_id, role_id, assigned_by)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id, role_id) DO NOTHING`,
      [input.userId, role.rows[0].id, input.actorEmail],
    );
    await writeAuditLog(
      {
        actorEmail: input.actorEmail,
        action: "assign_role",
        entityType: "user",
        entityId: input.userId,
        details: { role: roleKey, email: user.rows[0].email },
      },
      client,
    );
    await client.query("COMMIT");
    return { userId: input.userId, role: roleKey };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function removeUserRole(input: {
  userId: string;
  roleKey: string;
  actorEmail: string;
  actorIsSuperAdmin: boolean;
}) {
  if (!isUuid(input.userId)) throw new AdminError("User not found.", 404, "NOT_FOUND");
  if (!(input.roleKey in ROLE_LABELS)) throw new AdminError("Invalid role.", 400);
  if (!input.actorIsSuperAdmin && (input.roleKey === "super_admin" || input.roleKey === "admin" || input.roleKey === "finance_manager")) {
    throw new AdminError("Only a super admin can revoke this role.", 403, "FORBIDDEN");
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (input.roleKey === "super_admin") {
      const count = await client.query<{ count: string | number }>(
        `SELECT COUNT(*)::int AS count
           FROM user_roles ur JOIN roles r ON r.id = ur.role_id
          WHERE r.key = 'super_admin'`,
      );
      const target = await client.query(
        `SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
          WHERE ur.user_id = $1 AND r.key = 'super_admin'`,
        [input.userId],
      );
      if (target.rowCount && Number(count.rows[0]?.count ?? 0) <= 1) {
        throw new AdminError("Cannot remove the last super admin.", 409, "LAST_SUPER_ADMIN");
      }
    }
    const deleted = await client.query(
      `DELETE FROM user_roles ur
        USING roles r
        WHERE ur.role_id = r.id AND ur.user_id = $1 AND r.key = $2`,
      [input.userId, input.roleKey],
    );
    if (!deleted.rowCount) throw new AdminError("Role assignment not found.", 404, "NOT_FOUND");
    await writeAuditLog(
      {
        actorEmail: input.actorEmail,
        action: "remove_role",
        entityType: "user",
        entityId: input.userId,
        details: { role: input.roleKey },
      },
      client,
    );
    await client.query("COMMIT");
    return { userId: input.userId, role: input.roleKey };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function updateRolePermissions(input: {
  roleId: string;
  permissions: unknown;
  actorEmail: string;
}) {
  if (!isUuid(input.roleId)) throw new AdminError("Role not found.", 404, "NOT_FOUND");
  if (!Array.isArray(input.permissions)) {
    throw new AdminError("Permissions must be a list.", 400);
  }
  const requested = Array.from(
    new Set(
      input.permissions.filter(
        (key): key is PermissionKey =>
          typeof key === "string" && (ALL_PERMISSIONS as string[]).includes(key),
      ),
    ),
  );
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const role = await client.query<{ key: string; name: string }>(
      `SELECT key, name FROM roles WHERE id = $1 FOR UPDATE`,
      [input.roleId],
    );
    if (!role.rowCount) throw new AdminError("Role not found.", 404, "NOT_FOUND");
    if (role.rows[0].key === "super_admin") {
      throw new AdminError("Super Admin always has all permissions.", 409, "SYSTEM_ROLE");
    }
    await client.query(`DELETE FROM role_permissions WHERE role_id = $1`, [input.roleId]);
    if (requested.length > 0) {
      await client.query(
        `INSERT INTO role_permissions (role_id, permission_id)
         SELECT $1, p.id FROM permissions p WHERE p.key = ANY($2::text[])
         ON CONFLICT DO NOTHING`,
        [input.roleId, requested],
      );
    }
    await writeAuditLog(
      {
        actorEmail: input.actorEmail,
        action: "update_role_permissions",
        entityType: "role",
        entityId: input.roleId,
        details: { role: role.rows[0].key, permissions: requested },
      },
      client,
    );
    await client.query("COMMIT");
    return { roleId: input.roleId, permissions: requested };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function listStaffDirectory() {
  const result = await pool.query<{ email: string; name: string | null; roles: string[] }>(
    `SELECT u.email, u.name,
            COALESCE(array_agg(DISTINCT r.key) FILTER (WHERE r.key IS NOT NULL), ARRAY[]::text[]) AS roles
       FROM "user" u
       JOIN user_roles ur ON ur.user_id = u.id
       JOIN roles r ON r.id = ur.role_id
      WHERE u.email IS NOT NULL AND r.key <> 'customer'
      GROUP BY u.id, u.email, u.name
      ORDER BY u.name ASC NULLS LAST
      LIMIT 200`,
  );
  return result.rows.map((row) => ({
    email: row.email,
    name: row.name ?? row.email,
    roles: row.roles,
  }));
}
