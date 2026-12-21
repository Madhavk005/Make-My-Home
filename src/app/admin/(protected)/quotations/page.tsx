import { PageHeader } from "@/components/admin/page-header";
import { QuotationsManager } from "@/components/admin/quotations-manager";
import { requireAdminPermission } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export default async function AdminQuotationsPage() {
  await requireAdminPermission("quotations:read");
  return (
    <>
      <PageHeader
        title="Quotations"
        description="Track every quotation version, customer decision and pipeline value."
      />
      <QuotationsManager />
    </>
  );
}
