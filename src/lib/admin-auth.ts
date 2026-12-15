import "server-only";

import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { pool } from "@/lib/db";
import {
  resolveEffectivePermissions,
  type PermissionKey,
} from "@/lib/rbac-core";

/**
 * Admin access combines:
 * 1. Env allowlists (`ADMIN_EMAILS`, `MAIN_ADMIN_EMAIL`) for fail-closed bootstrap.
 * 2. Database-backed RBAC roles (`user_roles` -> `roles` -> `role_permissions`).
 *
 * An empty allowlist and no DB roles always fails closed.
 */
const adminEmails = new Set(
  (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean),
);

const mainAdminEmail = process.env.MAIN_ADMIN_EMAIL?.trim().toLowerCase() || null;

export function isAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  if (adminEmails.size === 0) return false;
  return adminEmails.has(email.trim().toLowerCase());
}

/**
 * Main-admin operations (payment changes, user access and destructive CRM actions)
 * require this explicit owner identity or a `super_admin` DB role.
 */
export function isMainAdminEmail(email: string | null | undefined): boolean {
  return Boolean(mainAdminEmail && email && mainAdminEmail === email.trim().toLowerCase());
}

export type AdminAuthContext = {
  session: NonNullable<Awaited<ReturnType<typeof auth.api.getSession>>>;
  roles: string[];
  permissions: Set<PermissionKey>;
  isSuperAdmin: boolean;
};

async function loadDbRolesAndPermissions(userId: string): Promise<{
  dbRoles: string[];
  dbPermissions: string[];
}> {
  try {
    const roleRows = await pool.query<{ key: string }>(
      `SELECT r.key
         FROM user_roles ur
         JOIN roles r ON r.id = ur.role_id
        WHERE ur.user_id = $1`,
      [userId],
    );

    const permRows = await pool.query<{ key: string }>(
      `SELECT DISTINCT p.key
         FROM user_roles ur
         JOIN role_permissions rp ON rp.role_id = ur.role_id
         JOIN permissions p ON p.id = rp.permission_id
        WHERE ur.user_id = $1`,
      [userId],
    );

    return {
      dbRoles: roleRows.rows.map((row) => row.key),
      dbPermissions: permRows.rows.map((row) => row.key),
    };
  } catch {
    return { dbRoles: [], dbPermissions: [] };
  }
}

export async function getAdminAuthContext(): Promise<{
  context: AdminAuthContext | null;
  status: 200 | 401 | 403;
}> {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session?.user?.email) {
    return { context: null, status: 401 };
  }
  if (!session.user.emailVerified) {
    return { context: null, status: 403 };
  }

  const { dbRoles, dbPermissions } = await loadDbRolesAndPermissions(session.user.id);
  const resolved = resolveEffectivePermissions({
    dbRoles,
    dbPermissions,
    isEnvMainAdmin: isMainAdminEmail(session.user.email),
    isEnvAdmin: isAdminEmail(session.user.email),
  });

  if (!resolved.isAdmin) {
    return { context: null, status: 403 };
  }

  return {
    context: {
      session,
      roles: resolved.roles,
      permissions: resolved.permissions,
      isSuperAdmin: resolved.isSuperAdmin,
    },
    status: 200,
  };
}

export async function getAdminSession() {
  const { context } = await getAdminAuthContext();
  return context?.session ?? null;
}

export async function requireAdmin() {
  const session = await getAdminSession();

  if (!session) {
    redirect("/admin/login");
  }

  return session;
}

export async function requireAdminContext() {
  const { context } = await getAdminAuthContext();
  if (!context) {
    redirect("/admin/login");
  }
  return context;
}

export async function requireAdminPermission(permission: PermissionKey) {
  const context = await requireAdminContext();
  if (!hasPermission(context, permission)) notFound();
  return context;
}

export function hasPermission(
  context: Pick<AdminAuthContext, "permissions" | "isSuperAdmin">,
  permission: PermissionKey,
): boolean {
  return context.isSuperAdmin || context.permissions.has(permission);
}

/**
 * Route-handler variant of `requireAdmin`. Returns a JSON-friendly status
 * instead of redirecting, so API clients never receive an HTML login page.
 */
export async function getAdminApiSession(): Promise<
  | { session: NonNullable<Awaited<ReturnType<typeof auth.api.getSession>>>; status: 200 }
  | { session: null; status: 401 | 403 }
> {
  const { context, status } = await getAdminAuthContext();
  if (!context) {
    return { session: null, status: status === 401 ? 401 : 403 };
  }
  return { session: context.session, status: 200 };
}

export async function requireAdminPermissionApi(permission: PermissionKey): Promise<
  | { context: AdminAuthContext; status: 200 }
  | { context: null; status: 401 | 403 }
> {
  const { context, status } = await getAdminAuthContext();
  if (!context) {
    return { context: null, status: status === 401 ? 401 : 403 };
  }
  if (!hasPermission(context, permission)) {
    return { context: null, status: 403 };
  }
  return { context, status: 200 };
}
