import { notFound } from "next/navigation";
import { PageHeader } from "@/components/admin/page-header";
import { EnquiryCrm } from "@/components/admin/enquiry-crm";
import { hasPermission, requireAdminContext } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export default async function AdminEnquiriesPage() {
  const context = await requireAdminContext();
  if (!hasPermission(context, "enquiries:read")) notFound();
  return (
    <>
      <PageHeader
        title="Enquiries & CRM"
        description="Capture, qualify and follow up every lead through to quotation and conversion."
        actions={
          hasPermission(context, "reports:export") ? (
            <a href="/api/admin/export/enquiries" className="btn btn-outline-secondary">
              Export CSV
            </a>
          ) : undefined
        }
      />
      <EnquiryCrm canWrite={hasPermission(context, "enquiries:write")} />
    </>
  );
}
