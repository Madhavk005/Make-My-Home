import { PageHeader } from "@/components/admin/page-header";
import { AdminOrders } from "@/components/admin-orders";
import { requireAdminPermission } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export default async function AdminOrdersPage() {
  await requireAdminPermission("orders:read");
  return (
    <>
      <PageHeader
        title="Orders"
        description="Confirmed orders, linked payments, receipts, refunds and payment milestones."
      />
      <AdminOrders />
    </>
  );
}
