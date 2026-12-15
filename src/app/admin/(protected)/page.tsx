import Link from "next/link";
import { StatCard } from "@/components/admin/stat-card";
import { PageHeader } from "@/components/admin/page-header";
import { getAllBrands, getCatalogue } from "@/lib/catalogue";
import { pool } from "@/lib/db";
import { requireAdminPermission } from "@/lib/admin-auth";
import { formatINR } from "@/lib/format";

export default async function AdminDashboard() {
  await requireAdminPermission("dashboard:view");
  const [catalogue, brands] = await Promise.all([getCatalogue(), getAllBrands()]);
  const metrics = await pool
    .query(`SELECT (SELECT COUNT(*)::int FROM enquiries) AS enquiries,
                   (SELECT COUNT(*)::int FROM enquiries WHERE status IN ('new','contacted')) AS pending,
                   (SELECT COUNT(*)::int FROM enquiries WHERE status = 'quoted') AS replied,
                   (SELECT COUNT(*)::int FROM "user") AS users,
                   (SELECT COUNT(*)::int FROM session WHERE "expiresAt" > NOW()) AS active_users,
                   (SELECT COUNT(*)::int FROM orders) AS orders,
                   (SELECT COUNT(*)::int FROM payments WHERE status = 'paid') AS paid_payments,
                   (SELECT COUNT(*)::int FROM payments WHERE status = 'review') AS review_payments,
                   (SELECT COUNT(*)::int FROM projects WHERE status NOT IN ('completed', 'cancelled')) AS active_projects,
                   (SELECT COALESCE(SUM(amount_paise), 0)::bigint FROM payments WHERE status IN ('paid', 'refunded')) AS collected_paise,
                   (SELECT COALESCE(SUM(amount_paise), 0)::bigint FROM payment_refunds WHERE status = 'processed') AS refunded_paise`)
    .then((result) => result.rows[0] ?? {})
    .catch(() => ({} as Record<string, number | string>));

  const collectedPaise = Number(metrics.collected_paise ?? 0);
  const refundedPaise = Number(metrics.refunded_paise ?? 0);
  const netPaise = Math.max(0, collectedPaise - refundedPaise);

  return (
    <>
      <PageHeader
        title="Dashboard"
        description="Overview of catalogue and enquiries."
        actions={
          <Link href="/studio" className="btn btn-primary" target="_blank" rel="noopener noreferrer">
            Open Sanity Studio
          </Link>
        }
      />
      <div className="row row-cards">
        <div className="col-sm-6 col-lg-3">
          <StatCard label="Products" value={catalogue.totalProducts} />
        </div>
        <div className="col-sm-6 col-lg-3">
          <StatCard label="Categories" value={catalogue.categories.length} />
        </div>
        <div className="col-sm-6 col-lg-3">
          <StatCard label="Brands" value={brands.length} />
        </div>
        <div className="col-sm-6 col-lg-3">
          <StatCard label="Enquiries" value={metrics.enquiries ?? 0} />
        </div>
        <div className="col-sm-6 col-lg-3">
          <StatCard label="Pending enquiries" value={metrics.pending ?? 0} />
        </div>
        <div className="col-sm-6 col-lg-3">
          <StatCard label="Quoted / replied" value={metrics.replied ?? 0} />
        </div>
        <div className="col-sm-6 col-lg-3">
          <StatCard label="Active users" value={`${metrics.active_users ?? 0} / ${metrics.users ?? 0}`} />
        </div>
        <div className="col-sm-6 col-lg-3">
          <StatCard label="Orders" value={metrics.orders ?? 0} />
        </div>
        <div className="col-sm-6 col-lg-3">
          <StatCard label="Paid payments" value={metrics.paid_payments ?? 0} />
        </div>
        <div className="col-sm-6 col-lg-3">
          <StatCard label="Awaiting bank check" value={metrics.review_payments ?? 0} />
        </div>
        <div className="col-sm-6 col-lg-3">
          <StatCard label="Active projects" value={metrics.active_projects ?? 0} />
        </div>
        <div className="col-sm-6 col-lg-3">
          <StatCard label="Net collected" value={formatINR(netPaise / 100)} />
        </div>
        <div className="col-sm-6 col-lg-3">
          <StatCard label="Refunded" value={formatINR(refundedPaise / 100)} />
        </div>
      </div>
      <div className="mt-3 d-flex flex-wrap gap-2">
        <Link href="/admin/orders" className="btn btn-outline-primary">Orders</Link>
        <Link href="/admin/projects" className="btn btn-outline-primary">Projects</Link>
        <Link href="/admin/reports" className="btn btn-outline-primary">Business reports</Link>
      </div>
    </>
  );
}
