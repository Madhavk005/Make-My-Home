import Link from "next/link";
import { PageHeader } from "@/components/admin/page-header";
import { SummaryCard } from "@/components/admin/ui";
import { ServicesManager } from "@/components/admin/services-manager";
import { getCatalogueOverview } from "@/lib/admin/catalogue";
import { hasPermission, requireAdminPermission } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export default async function AdminServicesPage() {
  const context = await requireAdminPermission("services:read");
  const overview = await getCatalogueOverview();
  return (
    <>
      <PageHeader
        title="Services & Catalogue"
        description="Sanity-backed service catalogue, pricing and storefront availability."
        actions={
          hasPermission(context, "services:write") ? (
            <Link href="/admin/categories" className="btn btn-primary">Manage categories</Link>
          ) : undefined
        }
      />
      <div className="row row-cards mb-3">
        <div className="col-sm-6 col-xl-3"><SummaryCard label="Products" value={overview.productCount} hint="Live catalogue products" tone="blue" /></div>
        <div className="col-sm-6 col-xl-3"><SummaryCard label="Categories" value={overview.categoryCount} hint="Storefront categories" tone="slate" /></div>
        <div className="col-sm-6 col-xl-3"><SummaryCard label="Brands" value={overview.brandCount} hint="Catalogue brands" tone="green" /></div>
        <div className="col-sm-6 col-xl-3"><SummaryCard label="Services" value={overview.serviceCount} hint={`${overview.showcaseCount} project showcases`} tone="amber" /></div>
      </div>
      <ServicesManager
        initialServices={overview.services}
        writeConfigured={overview.sanityWriteConfigured}
      />
    </>
  );
}
