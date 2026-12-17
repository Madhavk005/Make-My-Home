import { PageHeader } from "@/components/admin/page-header";
import { CustomersManager } from "@/components/admin/customers-manager";
import { requireAdminContext } from "@/lib/admin-auth";
import { hasPermission } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export default async function AdminCustomersPage() {
  const context = await requireAdminContext();
  if (!hasPermission(context, "customers:read")) {
    const { notFound } = await import("next/navigation");
    notFound();
  }
  return (
    <>
      <PageHeader
        title="Customers"
        description="Unified homeowner, contractor and business profiles across enquiries, orders and projects."
      />
      <CustomersManager canWrite={hasPermission(context, "customers:write")} />
    </>
  );
}
