import { PageHeader } from "@/components/admin/page-header";
import { EmployeesManager } from "@/components/admin/employees-manager";
import { hasPermission, requireAdminPermission } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export default async function AdminEmployeesPage() {
  const context = await requireAdminPermission("employees:read");
  return (
    <>
      <PageHeader
        title="Employees"
        description="Staff directory, departments, designations and project assignments."
      />
      <EmployeesManager canWrite={hasPermission(context, "employees:write")} />
    </>
  );
}
