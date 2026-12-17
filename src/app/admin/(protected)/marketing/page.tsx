import { PageHeader } from "@/components/admin/page-header";
import { MarketingManager } from "@/components/admin/marketing-manager";
import { hasPermission, requireAdminPermission } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export default async function AdminMarketingPage() {
  const context = await requireAdminPermission("marketing:read");
  return (
    <>
      <PageHeader
        title="Marketing"
        description="Campaigns, discount codes and referral tracking tied to lead conversion."
      />
      <MarketingManager canWrite={hasPermission(context, "marketing:write")} />
    </>
  );
}
