import { PageHeader } from "@/components/admin/page-header";
import { AuditLogManager } from "@/components/admin/audit-log-manager";
import { requireAdminPermission } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export default async function AdminAuditPage() {
  await requireAdminPermission("audit:view");
  return (
    <>
      <PageHeader
        title="Audit Logs"
        description="Immutable trail of administrative actions across every module."
      />
      <AuditLogManager />
    </>
  );
}
