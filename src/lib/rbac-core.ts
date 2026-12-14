/**
 * Pure RBAC constants and permission-checking helpers.
 * No `server-only` or DB dependencies so they can be unit-tested directly.
 */

export type RoleKey =
  | "super_admin"
  | "admin"
  | "operations_manager"
  | "sales_manager"
  | "finance_manager"
  | "content_manager"
  | "customer";

export type PermissionKey =
  | "dashboard:view"
  | "enquiries:read"
  | "enquiries:write"
  | "quotations:read"
  | "quotations:write"
  | "payments:read"
  | "payments:verify"
  | "payments:refund"
  | "orders:read"
  | "orders:write"
  | "categories:write"
  | "cms:write"
  | "reports:view"
  | "reports:export"
  | "settings:manage"
  | "users:manage"
  | "roles:manage"
  | "audit:view";

export const INTERNAL_ADMIN_ROLES: RoleKey[] = [
  "super_admin",
  "admin",
  "operations_manager",
  "sales_manager",
  "finance_manager",
  "content_manager",
];

export const ALL_PERMISSIONS: PermissionKey[] = [
  "dashboard:view",
  "enquiries:read",
  "enquiries:write",
  "quotations:read",
  "quotations:write",
  "payments:read",
  "payments:verify",
  "payments:refund",
  "orders:read",
  "orders:write",
  "categories:write",
  "cms:write",
  "reports:view",
  "reports:export",
  "settings:manage",
  "users:manage",
  "roles:manage",
  "audit:view",
];

export const ROLE_PERMISSION_DEFAULTS: Record<RoleKey, PermissionKey[]> = {
  super_admin: ALL_PERMISSIONS,
  admin: [
    "dashboard:view",
    "enquiries:read",
    "enquiries:write",
    "quotations:read",
    "quotations:write",
    "payments:read",
    "orders:read",
    "orders:write",
    "categories:write",
    "cms:write",
    "reports:view",
    "reports:export",
  ],
  operations_manager: [
    "dashboard:view",
    "enquiries:read",
    "enquiries:write",
    "quotations:read",
    "orders:read",
    "orders:write",
    "reports:view",
  ],
  sales_manager: [
    "dashboard:view",
    "enquiries:read",
    "enquiries:write",
    "quotations:read",
    "quotations:write",
    "orders:read",
    "reports:view",
  ],
  finance_manager: [
    "dashboard:view",
    "quotations:read",
    "payments:read",
    "payments:verify",
    "payments:refund",
    "orders:read",
    "reports:view",
    "reports:export",
  ],
  content_manager: ["dashboard:view", "categories:write", "cms:write"],
  customer: [],
};

export const ROLE_LABELS: Record<RoleKey, string> = {
  super_admin: "Super Administrator",
  admin: "Administrator",
  operations_manager: "Operations Manager",
  sales_manager: "Sales & Quotation Manager",
  finance_manager: "Finance & Payment Manager",
  content_manager: "Content Manager",
  customer: "Customer",
};

export function isInternalRole(role: string): role is RoleKey {
  return INTERNAL_ADMIN_ROLES.includes(role as RoleKey);
}

export function resolveEffectivePermissions(input: {
  dbRoles: string[];
  dbPermissions: string[];
  isEnvMainAdmin: boolean;
  isEnvAdmin: boolean;
}): {
  roles: string[];
  permissions: Set<PermissionKey>;
  isAdmin: boolean;
  isSuperAdmin: boolean;
} {
  const roles = new Set<string>(input.dbRoles);
  const permissions = new Set<PermissionKey>(input.dbPermissions as PermissionKey[]);

  if (input.isEnvMainAdmin) {
    roles.add("super_admin");
    for (const perm of ALL_PERMISSIONS) permissions.add(perm);
  } else if (input.isEnvAdmin) {
    roles.add("admin");
    for (const perm of ROLE_PERMISSION_DEFAULTS.admin) permissions.add(perm);
  }

  for (const role of roles) {
    if (role in ROLE_PERMISSION_DEFAULTS && input.dbPermissions.length === 0) {
      for (const perm of ROLE_PERMISSION_DEFAULTS[role as RoleKey]) {
        permissions.add(perm);
      }
    }
  }

  const isSuperAdmin = roles.has("super_admin");
  const isAdmin = isSuperAdmin || Array.from(roles).some((role) => isInternalRole(role));

  return {
    roles: Array.from(roles),
    permissions,
    isAdmin,
    isSuperAdmin,
  };
}

export function resolvePublicSignUpSetting(input: {
  envValue?: string | null;
  dbOverride?: boolean | null;
  dbUpdatedBy?: string | null;
}): boolean {
  const envRaw = input.envValue?.trim().toLowerCase();
  if (typeof input.dbOverride === "boolean" && input.dbUpdatedBy) {
    return input.dbOverride;
  }
  if (envRaw === "true") return true;
  if (envRaw === "false") return false;
  if (typeof input.dbOverride === "boolean") {
    return input.dbOverride;
  }
  return false;
}
