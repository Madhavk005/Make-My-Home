import Link from "next/link";
import { PageHeader } from "@/components/admin/page-header";
import { BankAccountsManager } from "@/components/admin/bank-accounts-manager";
import { listBankAccounts } from "@/lib/admin/bank-accounts";
import { requireAdminPermission } from "@/lib/admin-auth";
import { getProductionActivationGate } from "@/lib/server-encryption";

export const dynamic = "force-dynamic";

export default async function AdminBankAccountsPage() {
  const context = await requireAdminPermission("bank_accounts:view");
  const [accounts, gate] = await Promise.all([
    listBankAccounts(),
    Promise.resolve(getProductionActivationGate()),
  ]);
  return (
    <>
      <PageHeader
        title="Bank Accounts"
        description="Business bank accounts, independent verification, primary account and YOUPI-PG settlement receiving configuration. Account numbers are encrypted at rest and masked in the UI."
        actions={
          <div className="d-flex gap-2">
            <Link href="/admin/finance/overview" className="btn btn-outline-secondary">Financial overview</Link>
            <Link href="/admin/finance/settlements" className="btn btn-primary">Settlements</Link>
          </div>
        }
      />
      <BankAccountsManager
        initialAccounts={accounts}
        initialActivationAllowed={gate.activationAllowed}
        permissions={Array.from(context.permissions)}
        isSuperAdmin={context.isSuperAdmin}
      />
    </>
  );
}
