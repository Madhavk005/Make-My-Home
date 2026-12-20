import { requireAdminContext } from "@/lib/admin-auth";
import { ROLE_LABELS, type RoleKey } from "@/lib/rbac-core";
import { AdminShell } from "@/components/admin/admin-shell";

export const dynamic = "force-dynamic";

export default async function ProtectedAdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const context = await requireAdminContext();
  const primaryRole = context.isSuperAdmin
    ? "super_admin"
    : context.roles.find((role) => role in ROLE_LABELS) ?? context.roles[0];
  const roleLabel = primaryRole && primaryRole in ROLE_LABELS
    ? ROLE_LABELS[primaryRole as RoleKey]
    : context.roles.length > 0
      ? context.roles.join(", ")
      : "Admin";

  const currentYear = new Date().getFullYear();

  return (
    <AdminShell
      user={context.session.user}
      permissions={Array.from(context.permissions)}
      isSuperAdmin={context.isSuperAdmin}
      roleLabel={roleLabel}
      currentYear={currentYear}
    >
      {children}
    </AdminShell>
  );
}
