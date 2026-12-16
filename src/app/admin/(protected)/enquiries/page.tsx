import { PageHeader } from "@/components/admin/page-header";
import { AdminEnquiries } from "@/components/admin-enquiries";
import { requireAdminPermission } from "@/lib/admin-auth";

export default async function AdminEnquiriesPage() {
  await requireAdminPermission("enquiries:read");
  return (
    <>
      <PageHeader title="Enquiries" description="View and update enquiry status." />
      <AdminEnquiries />
    </>
  );
}