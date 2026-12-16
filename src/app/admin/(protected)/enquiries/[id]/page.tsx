import { PageHeader } from "@/components/admin/page-header";
import { AdminEnquiryDetail } from "@/components/admin-enquiry-detail";
import { requireAdminPermission } from "@/lib/admin-auth";
import { getQuotationDefaultSettings } from "@/lib/platform-settings";

export const dynamic = "force-dynamic";

export default async function AdminEnquiryDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const [, { id }, quotationDefaults] = await Promise.all([
    requireAdminPermission("enquiries:read"),
    params,
    getQuotationDefaultSettings(),
  ]);
  return (
    <>
      <PageHeader title="Enquiry detail" />
      <AdminEnquiryDetail id={id} quotationDefaults={quotationDefaults} />
    </>
  );
}
