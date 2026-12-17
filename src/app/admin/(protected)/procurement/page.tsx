import { PageHeader } from "@/components/admin/page-header";
import { SummaryCard } from "@/components/admin/ui";
import { ProcurementManager } from "@/components/admin/procurement-manager";
import { getProcurementSummary } from "@/lib/admin/procurement";
import { hasPermission, requireAdminPermission } from "@/lib/admin-auth";
import { formatINR } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function AdminProcurementPage() {
  const context = await requireAdminPermission("procurement:read");
  const summary = await getProcurementSummary();
  return (
    <>
      <PageHeader
        title="Procurement"
        description="Vendors, purchase orders, bills, payments and vendor quotations."
      />
      <div className="row row-cards mb-3">
        <div className="col-sm-6 col-xl-3">
          <SummaryCard label="Active vendors" value={summary.activeVendors} hint="Eligible for new POs" tone="blue" />
        </div>
        <div className="col-sm-6 col-xl-3">
          <SummaryCard label="Open purchase orders" value={summary.openPurchaseOrders} hint={`${formatINR(summary.committedPaise / 100)} committed`} tone="amber" />
        </div>
        <div className="col-sm-6 col-xl-3">
          <SummaryCard label="Payables" value={formatINR(summary.payablePaise / 100)} hint={`${summary.overdueBills} overdue bills`} tone="red" />
        </div>
        <div className="col-sm-6 col-xl-3">
          <SummaryCard label="Overdue bills" value={summary.overdueBills} hint="Needs finance attention" tone="slate" />
        </div>
      </div>
      <ProcurementManager canWrite={hasPermission(context, "procurement:write")} />
    </>
  );
}
