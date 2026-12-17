import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/admin/page-header";
import { ProjectWorkspace } from "@/components/admin/project-workspace";
import { hasPermission, requireAdminContext } from "@/lib/admin-auth";
import { isUuid } from "@/lib/admin/core";

export const dynamic = "force-dynamic";

export default async function AdminProjectDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const context = await requireAdminContext();
  if (!hasPermission(context, "projects:read")) notFound();
  const { id } = await params;
  if (!isUuid(id)) notFound();

  return (
    <>
      <PageHeader
        title="Project workspace"
        description="Milestones, tasks, expenses, documents and customer updates."
        actions={
          <Link href="/admin/projects" className="btn btn-outline-secondary">
            Back to projects
          </Link>
        }
      />
      <ProjectWorkspace id={id} canWrite={hasPermission(context, "projects:write")} />
    </>
  );
}
