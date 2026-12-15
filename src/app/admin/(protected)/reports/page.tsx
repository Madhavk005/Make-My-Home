import Link from "next/link";
import { PageHeader } from "@/components/admin/page-header";
import { StatCard } from "@/components/admin/stat-card";
import { requireAdminPermission } from "@/lib/admin-auth";
import { formatINR } from "@/lib/format";
import {
  loadBusinessReport,
  ReportError,
  resolveReportRange,
} from "@/lib/reports";

export const dynamic = "force-dynamic";

export default async function AdminReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const context = await requireAdminPermission("reports:view");
  const canExport =
    context.isSuperAdmin || context.permissions.has("reports:export");
  const query = await searchParams;

  let error = "";
  const resolved = (() => {
    try {
      return resolveReportRange(query.from ?? null, query.to ?? null);
    } catch (caught) {
      if (caught instanceof ReportError) {
        error = caught.message;
        return resolveReportRange(null, null);
      }
      throw caught;
    }
  })();

  const report = await loadBusinessReport(resolved);
  const exportBase = `/api/admin/reports/export?from=${encodeURIComponent(
    report.range.from,
  )}&to=${encodeURIComponent(report.range.to)}`;

  return (
    <>
      <PageHeader
        title="Business reports"
        description="Revenue, conversion funnel, payment health and category performance."
        actions={
          canExport ? (
            <div className="btn-list">
              <a
                className="btn btn-outline-primary"
                href={`${exportBase}&type=payments`}
              >
                Export payments CSV
              </a>
              <a
                className="btn btn-outline-primary"
                href={`${exportBase}&type=orders`}
              >
                Export orders CSV
              </a>
              <a
                className="btn btn-outline-secondary"
                href={`${exportBase}&type=categories`}
              >
                Export categories CSV
              </a>
              <a
                className="btn btn-outline-secondary"
                href={`${exportBase}&type=funnel`}
              >
                Export funnel CSV
              </a>
            </div>
          ) : null
        }
      />

      <form className="card card-body mb-3" method="get">
        <div className="row g-2 align-items-end">
          <div className="col-auto">
            <label htmlFor="report-from" className="form-label">
              From
            </label>
            <input
              id="report-from"
              name="from"
              type="date"
              className="form-control"
              defaultValue={report.range.from}
            />
          </div>
          <div className="col-auto">
            <label htmlFor="report-to" className="form-label">
              To
            </label>
            <input
              id="report-to"
              name="to"
              type="date"
              className="form-control"
              defaultValue={report.range.to}
            />
          </div>
          <div className="col-auto">
            <button type="submit" className="btn btn-primary">
              Apply range
            </button>
          </div>
          <div className="col-auto ms-auto text-secondary">
            Showing {report.range.from} to {report.range.to}
          </div>
        </div>
        {error ? (
          <p role="alert" className="text-danger mt-2 mb-0">
            {error} Showing the default last 30 days instead.
          </p>
        ) : null}
      </form>

      <div className="row row-cards mb-3">
        <div className="col-sm-6 col-lg-3">
          <StatCard
            label="Collected"
            value={formatINR(report.revenue.collectedPaise / 100)}
          />
        </div>
        <div className="col-sm-6 col-lg-3">
          <StatCard
            label="Refunded"
            value={formatINR(report.revenue.refundedPaise / 100)}
          />
        </div>
        <div className="col-sm-6 col-lg-3">
          <StatCard
            label="Net revenue"
            value={formatINR(report.revenue.netRevenuePaise / 100)}
          />
        </div>
        <div className="col-sm-6 col-lg-3">
          <StatCard
            label="Outstanding milestone balance"
            value={formatINR(report.revenue.outstandingPaise / 100)}
          />
        </div>
        <div className="col-sm-6 col-lg-3">
          <StatCard
            label="Invoiced value"
            value={formatINR(report.revenue.invoicedTotalPaise / 100)}
          />
        </div>
        <div className="col-sm-6 col-lg-3">
          <StatCard
            label="Verified payments"
            value={report.revenue.paidPaymentCount}
          />
        </div>
        <div className="col-sm-6 col-lg-3">
          <StatCard
            label="Average payment"
            value={formatINR(report.revenue.averagePaidPaise / 100)}
          />
        </div>
        <div className="col-sm-6 col-lg-3">
          <StatCard label="Processed refunds" value={report.revenue.refundCount} />
        </div>
      </div>

      <div className="row row-cards mb-3">
        <div className="col-lg-6">
          <div className="card">
            <div className="card-header">
              <h3 className="card-title">Conversion funnel</h3>
            </div>
            <div className="table-responsive">
              <table className="table table-vcenter card-table">
                <thead>
                  <tr>
                    <th>Stage</th>
                    <th className="text-end">Count</th>
                    <th className="text-end">% of enquiries</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Enquiries</td>
                    <td className="text-end tabular-nums">{report.funnel.enquiries}</td>
                    <td className="text-end tabular-nums">100%</td>
                  </tr>
                  <tr>
                    <td>Quoted</td>
                    <td className="text-end tabular-nums">{report.funnel.quoted}</td>
                    <td className="text-end tabular-nums">{report.funnel.quotedRate}%</td>
                  </tr>
                  <tr>
                    <td>Approved</td>
                    <td className="text-end tabular-nums">{report.funnel.approved}</td>
                    <td className="text-end tabular-nums">{report.funnel.approvedRate}%</td>
                  </tr>
                  <tr>
                    <td>Paid / converted</td>
                    <td className="text-end tabular-nums">{report.funnel.paid}</td>
                    <td className="text-end tabular-nums">{report.funnel.paidRate}%</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div className="col-lg-6">
          <div className="card">
            <div className="card-header">
              <h3 className="card-title">Payment status (attempts created in range)</h3>
            </div>
            <div className="table-responsive">
              <table className="table table-vcenter card-table">
                <thead>
                  <tr>
                    <th>Status</th>
                    <th className="text-end">Count</th>
                    <th className="text-end">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {report.paymentStatusCounts.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="text-secondary">
                        No payment attempts in this range.
                      </td>
                    </tr>
                  ) : (
                    report.paymentStatusCounts.map((row) => (
                      <tr key={row.status}>
                        <td>{row.status}</td>
                        <td className="text-end tabular-nums">{row.count}</td>
                        <td className="text-end tabular-nums">
                          {formatINR(row.amountPaise / 100)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h3 className="card-title">Category performance</h3>
        </div>
        <div className="table-responsive">
          <table className="table table-vcenter card-table">
            <thead>
              <tr>
                <th>Category</th>
                <th className="text-end">Enquiries</th>
                <th className="text-end">Quoted</th>
                <th className="text-end">Converted</th>
                <th className="text-end">Payments</th>
                <th className="text-end">Revenue</th>
              </tr>
            </thead>
            <tbody>
              {report.categories.length === 0 ? (
                <tr>
                  <td colSpan={6} className="text-secondary">
                    No enquiries or payments in this range.
                  </td>
                </tr>
              ) : (
                report.categories.map((row) => (
                  <tr key={row.category}>
                    <td>{row.category}</td>
                    <td className="text-end tabular-nums">{row.enquiries}</td>
                    <td className="text-end tabular-nums">{row.quoted}</td>
                    <td className="text-end tabular-nums">{row.converted}</td>
                    <td className="text-end tabular-nums">{row.payments}</td>
                    <td className="text-end tabular-nums">
                      {formatINR(row.revenuePaise / 100)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="card-footer text-secondary">
          Need a filtered list? Open{" "}
          <Link href="/admin/payments">Payments</Link> or{" "}
          <Link href="/admin/orders">Orders</Link>.
        </div>
      </div>
    </>
  );
}
