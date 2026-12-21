import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/admin/page-header";
import { CustomerDetail } from "@/components/admin/customer-detail";
import { hasPermission, requireAdminContext } from "@/lib/admin-auth";
import { isUuid } from "@/lib/admin/core";

export const dynamic = "force-dynamic";

export default async function AdminCustomerDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const context = await requireAdminContext();
  if (!hasPermission(context, "customers:read")) notFound();
  const { id } = await params;
  if (!isUuid(id)) notFound();

  return (
    <>
      <PageHeader
        title="Customer profile"
        description="360° view of contact details, sales, payments, projects and documents."
        actions={
          <Link href="/admin/customers" className="btn btn-outline-secondary">
            Back to customers
          </Link>
        }
      />
      <CustomerDetail id={id} canWrite={hasPermission(context, "customers:write")} />
    </>
  );
}
