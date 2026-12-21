import { PageHeader } from "@/components/admin/page-header";
import { AdminDirectUpiQueue } from "@/components/admin/direct-upi-queue";
import { AdminPayments } from "@/components/admin-payments";
import { hasPermission, requireAdminPermission } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export default async function AdminPaymentsPage() {
  const context = await requireAdminPermission("payments:read");
  const canVerify = hasPermission(context, "payments:verify");
  return (
    <>
      <PageHeader
        title="Payments"
        description="Direct SBI UPI verification queue and every quotation payment, milestone and bank-verification state."
      />
      <AdminDirectUpiQueue canVerify={canVerify} />
      <AdminPayments />
    </>
  );
}
