import Link from "next/link";
import { PageHeader } from "@/components/admin/page-header";
import { FinancialOverviewManager } from "@/components/admin/financial-overview-manager";
import { getFinancialOverview } from "@/lib/admin/settlements";
import { hasPermission, requireAdminPermission } from "@/lib/admin-auth";
import { resolvePaymentPeriod } from "@/lib/finance-security";

export const dynamic = "force-dynamic";

export default async function AdminFinancialOverviewPage() {
  const context = await requireAdminPermission("settlements:view");
  const period = resolvePaymentPeriod({ preset: "month" });
  if (!period.ok) throw new Error(period.error);
  const overview = await getFinancialOverview({
    from: period.from,
    to: period.to,
    preset: period.preset,
  });
  return (
    <>
      <PageHeader
        title="Financial Overview"
        description="Gross and net collections, gateway settlements, bank credits and reconciliation status from recorded financial data."
        actions={
          <div className="d-flex gap-2">
            <Link href="/admin/finance/bank-accounts" className="btn btn-outline-secondary">Bank accounts</Link>
            <Link href="/admin/finance/settlements" className="btn btn-primary">Settlements & reconciliation</Link>
          </div>
        }
      />
      <FinancialOverviewManager
        initialOverview={overview}
        canExport={hasPermission(context, "finance:export")}
      />
    </>
  );
}
