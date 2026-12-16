import { PageHeader } from "@/components/admin/page-header";
import { AdminPayments } from "@/components/admin-payments";
import { requireAdminPermission } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export default async function AdminPaymentsPage() {
  await requireAdminPermission("payments:read");
  return (
    <>
      <PageHeader
        title="Payments"
        description="Every quotation payment, its milestone and its bank-verification state."
      />
      <AdminPayments />
    </>
  );
}
