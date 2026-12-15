import { PageHeader } from "@/components/admin/page-header";
import { AdminProjects } from "@/components/admin-projects";
import { requireAdminPermission } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export default async function AdminProjectsPage() {
  await requireAdminPermission("orders:read");
  return (
    <>
      <PageHeader
        title="Projects"
        description="Track confirmed orders through planning, execution and handover."
      />
      <AdminProjects />
    </>
  );
}
