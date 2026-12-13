import { PageHeader } from "@/components/admin/page-header";
import { AdminPayments } from "@/components/admin-payments";

export const dynamic = "force-dynamic";

export default function AdminPaymentsPage() {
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
