import Link from "next/link";
import { PageHeader } from "@/components/admin/page-header";
import { SettlementsManager } from "@/components/admin/settlements-manager";
import { requireAdminPermission, hasPermission } from "@/lib/admin-auth";
import { listBankAccounts } from "@/lib/admin/bank-accounts";

export const dynamic = "force-dynamic";

export default async function AdminSettlementsPage() {
  const context = await requireAdminPermission("settlements:view");
  const accounts = hasPermission(context, "bank_accounts:view")
    ? await listBankAccounts()
    : [];
  return (
    <>
      <PageHeader
        title="Settlements & Reconciliation"
        description="Track YOUPI-PG gateway settlement reports separately from actual bank credits, reconcile against MMH payments, and resolve exceptions with an auditable workflow."
        actions={
          <div className="d-flex gap-2">
            <Link href="/admin/finance/overview" className="btn btn-outline-secondary">Financial overview</Link>
            <Link href="/admin/finance/bank-accounts" className="btn btn-primary">Bank accounts</Link>
          </div>
        }
      />
      <SettlementsManager
        bankAccounts={accounts.map((account) => ({
          id: account.id,
          bankName: account.bankName,
          accountNumberMasked: account.accountNumberMasked,
          isEnabled: account.isEnabled,
          verificationStatus: account.verificationStatus,
        }))}
        permissions={Array.from(context.permissions)}
        isSuperAdmin={context.isSuperAdmin}
      />
    </>
  );
}
