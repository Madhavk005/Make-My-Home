import Link from "next/link";
import { PageHeader } from "@/components/admin/page-header";
import { SummaryCard } from "@/components/admin/ui";
import { FinanceManager } from "@/components/admin/finance-manager";
import { getFinanceSummary } from "@/lib/admin/finance";
import { requireAdminPermission } from "@/lib/admin-auth";
import { formatINR } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function AdminFinancePage() {
  await requireAdminPermission("payments:read");
  const summary = await getFinanceSummary();
  return (
    <>
      <PageHeader
        title="Finance & Invoices"
        description="Invoices, refunds, payment reconciliation and receivables at a glance."
        actions={
          <div className="d-flex flex-wrap gap-2">
            <Link href="/admin/finance/overview" className="btn btn-outline-secondary">
              Financial overview
            </Link>
            <Link href="/admin/finance/bank-accounts" className="btn btn-outline-secondary">
              Bank accounts
            </Link>
            <Link href="/admin/finance/settlements" className="btn btn-outline-secondary">
              Settlements
            </Link>
            <Link href="/admin/payments" className="btn btn-primary">
              Payments & verification
            </Link>
          </div>
        }
      />
      <div className="row row-cards mb-3">
        <div className="col-sm-6 col-xl-3">
          <SummaryCard
            label="Collected"
            value={formatINR(summary.collectedPaise / 100)}
            hint={`${summary.reviewPayments} payments awaiting verification`}
            tone="green"
          />
        </div>
        <div className="col-sm-6 col-xl-3">
          <SummaryCard
            label="Refunded"
            value={formatINR(summary.refundedPaise / 100)}
            hint={`${summary.pendingRefunds} refund requests pending`}
            tone="amber"
          />
        </div>
        <div className="col-sm-6 col-xl-3">
          <SummaryCard
            label="Invoices issued"
            value={summary.invoiceCount}
            hint="Proforma, tax invoices and credit notes"
            tone="blue"
          />
        </div>
        <div className="col-sm-6 col-xl-3">
          <SummaryCard
            label="Quotations"
            value={summary.awaitingDecision}
            hint={`${summary.approvedQuotations} approved overall`}
            tone="slate"
          />
        </div>
      </div>
      <FinanceManager />
    </>
  );
}
