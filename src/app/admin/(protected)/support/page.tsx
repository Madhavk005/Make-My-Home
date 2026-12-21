import { PageHeader } from "@/components/admin/page-header";
import { SupportManager } from "@/components/admin/support-manager";
import { hasPermission, requireAdminPermission } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export default async function AdminSupportPage() {
  const context = await requireAdminPermission("support:read");
  return (
    <>
      <PageHeader
        title="Support"
        description="Track customer tickets, priorities, resolutions and feedback."
      />
      <SupportManager canWrite={hasPermission(context, "support:write")} />
    </>
  );
}
