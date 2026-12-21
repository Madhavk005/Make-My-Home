import { PageHeader } from "@/components/admin/page-header";
import { AdminEnquiryDetail } from "@/components/admin-enquiry-detail";
import { EnquiryCrmPanel } from "@/components/admin/enquiry-crm-panel";
import { hasPermission, requireAdminPermission } from "@/lib/admin-auth";
import { getQuotationDefaultSettings } from "@/lib/platform-settings";

export const dynamic = "force-dynamic";

export default async function AdminEnquiryDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const [context, { id }, quotationDefaults] = await Promise.all([
    requireAdminPermission("enquiries:read"),
    params,
    getQuotationDefaultSettings(),
  ]);
  return (
    <>
      <PageHeader title="Enquiry detail" description="Quotation, CRM notes and follow-up workspace." />
      <AdminEnquiryDetail id={id} quotationDefaults={quotationDefaults} />
      <EnquiryCrmPanel id={id} canWrite={hasPermission(context, "enquiries:write")} />
    </>
  );
}
