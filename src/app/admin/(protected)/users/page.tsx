import { PageHeader } from "@/components/admin/page-header";
import { UsersManager } from "@/components/admin/users-manager";
import { requireAdminPermission } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export default async function AdminUsersPage() {
  const context = await requireAdminPermission("users:manage");
  return (
    <>
      <PageHeader
        title="Users & Roles"
        description="Manage admin access with least-privilege role-based permissions."
      />
      <UsersManager isSuperAdmin={context.isSuperAdmin} />
    </>
  );
}
