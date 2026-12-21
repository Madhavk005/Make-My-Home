import { PageHeader } from "@/components/admin/page-header";
import { ProjectsManager } from "@/components/admin/projects-manager";
import { requireAdminPermission } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export default async function AdminProjectsPage() {
  await requireAdminPermission("projects:read");
  return (
    <>
      <PageHeader
        title="Projects"
        description="Delivery workspace for milestones, tasks, expenses and customer updates."
      />
      <ProjectsManager />
    </>
  );
}
