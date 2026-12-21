import "server-only";

import { AdminError } from "@/lib/admin/errors";
import type { PermissionKey } from "@/lib/rbac-core";

export type FinanceActor = {
  email: string;
  permissions: ReadonlySet<PermissionKey>;
  isSuperAdmin: boolean;
};

export function assertFinancePermission(actor: FinanceActor, permission: PermissionKey): void {
  if (!actor.email) {
    throw new AdminError("An authenticated admin account is required.", 401, "UNAUTHORIZED");
  }
  if (!actor.isSuperAdmin && !actor.permissions.has(permission)) {
    throw new AdminError(
      "You do not have permission to perform this financial operation.",
      403,
      "FORBIDDEN",
    );
  }
}

export function financeActorFromContext(context: {
  session: { user: { email?: string | null } };
  permissions: ReadonlySet<PermissionKey>;
  isSuperAdmin: boolean;
}): FinanceActor {
  return {
    email: context.session.user.email ?? "",
    permissions: context.permissions,
    isSuperAdmin: context.isSuperAdmin,
  };
}
