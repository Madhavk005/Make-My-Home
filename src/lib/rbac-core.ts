/**
 * Pure RBAC constants and permission-checking helpers.
 * No `server-only` or DB dependencies so they can be unit-tested directly.
 */

export type RoleKey =
  | "super_admin"
  | "admin"
  | "operations_manager"
  | "sales_manager"
  | "sales_executive"
  | "finance_manager"
  | "project_manager"
  | "procurement_manager"
  | "support_executive"
  | "content_manager"
  | "viewer"
  | "customer";

export type PermissionKey =
  | "dashboard:view"
  | "customers:read"
  | "customers:write"
  | "enquiries:read"
  | "enquiries:write"
  | "quotations:read"
  | "quotations:write"
  | "payments:read"
  | "payments:verify"
  | "payments:refund"
  | "orders:read"
  | "orders:write"
  | "projects:read"
  | "projects:write"
  | "procurement:read"
  | "procurement:write"
  | "employees:read"
  | "employees:write"
  | "services:read"
  | "services:write"
  | "categories:write"
  | "cms:read"
  | "cms:write"
  | "support:read"
  | "support:write"
  | "marketing:read"
  | "marketing:write"
  | "reports:view"
  | "reports:export"
  | "bank_accounts:view"
  | "bank_accounts:add"
  | "bank_accounts:edit"
  | "bank_accounts:verify"
  | "bank_accounts:activate"
  | "bank_accounts:change_primary"
  | "settlements:view"
  | "settlements:manage"
  | "finance:export"
  | "reconciliation:resolve"
  | "settings:manage"
  | "users:manage"
  | "roles:manage"
  | "audit:view";

export const INTERNAL_ADMIN_ROLES: RoleKey[] = [
  "super_admin",
  "admin",
  "operations_manager",
  "sales_manager",
  "sales_executive",
  "finance_manager",
  "project_manager",
  "procurement_manager",
  "support_executive",
  "content_manager",
  "viewer",
];

export const ALL_PERMISSIONS: PermissionKey[] = [
  "dashboard:view",
  "customers:read",
  "customers:write",
  "enquiries:read",
  "enquiries:write",
  "quotations:read",
  "quotations:write",
  "payments:read",
  "payments:verify",
  "payments:refund",
  "orders:read",
  "orders:write",
  "projects:read",
  "projects:write",
  "procurement:read",
  "procurement:write",
  "employees:read",
  "employees:write",
  "services:read",
  "services:write",
  "categories:write",
  "cms:read",
  "cms:write",
  "support:read",
  "support:write",
  "marketing:read",
  "marketing:write",
  "reports:view",
  "reports:export",
  "bank_accounts:view",
  "bank_accounts:add",
  "bank_accounts:edit",
  "bank_accounts:verify",
  "bank_accounts:activate",
  "bank_accounts:change_primary",
  "settlements:view",
  "settlements:manage",
  "finance:export",
  "reconciliation:resolve",
  "settings:manage",
  "users:manage",
  "roles:manage",
  "audit:view",
];

const READ_ONLY_PERMISSIONS: PermissionKey[] = [
  "dashboard:view",
  "customers:read",
  "enquiries:read",
  "quotations:read",
  "payments:read",
  "orders:read",
  "projects:read",
  "procurement:read",
  "employees:read",
  "services:read",
  "cms:read",
  "support:read",
  "marketing:read",
  "reports:view",
];

export const ROLE_PERMISSION_DEFAULTS: Record<RoleKey, PermissionKey[]> = {
  super_admin: ALL_PERMISSIONS,
  admin: [
    "dashboard:view",
    "customers:read",
    "customers:write",
    "enquiries:read",
    "enquiries:write",
    "quotations:read",
    "quotations:write",
    "payments:read",
    "orders:read",
    "orders:write",
    "projects:read",
    "projects:write",
    "procurement:read",
    "procurement:write",
    "employees:read",
    "employees:write",
    "services:read",
    "services:write",
    "categories:write",
    "cms:read",
    "cms:write",
    "support:read",
    "support:write",
    "marketing:read",
    "marketing:write",
    "reports:view",
    "reports:export",
    "settings:manage",
    "audit:view",
  ],
  operations_manager: [
    "dashboard:view",
    "customers:read",
    "customers:write",
    "enquiries:read",
    "enquiries:write",
    "quotations:read",
    "orders:read",
    "orders:write",
    "projects:read",
    "projects:write",
    "procurement:read",
    "procurement:write",
    "employees:read",
    "reports:view",
    "support:read",
    "support:write",
  ],
  sales_manager: [
    "dashboard:view",
    "customers:read",
    "customers:write",
    "enquiries:read",
    "enquiries:write",
    "quotations:read",
    "quotations:write",
    "orders:read",
    "reports:view",
    "marketing:read",
    "marketing:write",
    "support:read",
  ],
  sales_executive: [
    "dashboard:view",
    "customers:read",
    "enquiries:read",
    "enquiries:write",
    "quotations:read",
    "orders:read",
    "reports:view",
    "support:read",
  ],
  finance_manager: [
    "dashboard:view",
    "customers:read",
    "quotations:read",
    "payments:read",
    "payments:verify",
    "payments:refund",
    "orders:read",
    "projects:read",
    "procurement:read",
    "reports:view",
    "reports:export",
    "bank_accounts:view",
    "bank_accounts:add",
    "bank_accounts:edit",
    "bank_accounts:verify",
    "bank_accounts:activate",
    "bank_accounts:change_primary",
    "settlements:view",
    "settlements:manage",
    "finance:export",
    "reconciliation:resolve",
    "audit:view",
  ],
  project_manager: [
    "dashboard:view",
    "customers:read",
    "orders:read",
    "projects:read",
    "projects:write",
    "procurement:read",
    "procurement:write",
    "employees:read",
    "support:read",
    "reports:view",
  ],
  procurement_manager: [
    "dashboard:view",
    "projects:read",
    "procurement:read",
    "procurement:write",
    "employees:read",
    "reports:view",
  ],
  support_executive: [
    "dashboard:view",
    "customers:read",
    "enquiries:read",
    "enquiries:write",
    "orders:read",
    "projects:read",
    "support:read",
    "support:write",
  ],
  content_manager: [
    "dashboard:view",
    "services:read",
    "services:write",
    "categories:write",
    "cms:read",
    "cms:write",
    "marketing:read",
  ],
  viewer: READ_ONLY_PERMISSIONS,
  customer: [],
};

export const ROLE_LABELS: Record<RoleKey, string> = {
  super_admin: "Super Admin",
  admin: "Business Admin",
  operations_manager: "Operations Manager",
  sales_manager: "Sales Manager",
  sales_executive: "Sales Executive",
  finance_manager: "Finance Admin",
  project_manager: "Project Manager",
  procurement_manager: "Procurement Manager",
  support_executive: "Support Executive",
  content_manager: "Content Manager",
  viewer: "Viewer",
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
  return true;
}
