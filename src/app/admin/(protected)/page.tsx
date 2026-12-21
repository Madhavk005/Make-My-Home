import Link from "next/link";
import { PageHeader } from "@/components/admin/page-header";
import { StatusBadge } from "@/components/admin/status-badge";
import { getDashboardMetrics } from "@/lib/admin/dashboard";
import { hasPermission, requireAdminContext } from "@/lib/admin-auth";
import { formatINR } from "@/lib/format";

export const dynamic = "force-dynamic";

function compactMoney(paise: number): string {
  const rupees = paise / 100;
  if (rupees >= 10_000_000) return `₹${(rupees / 10_000_000).toFixed(1)} Cr`;
  if (rupees >= 100_000) return `₹${(rupees / 100_000).toFixed(1)} L`;
  if (rupees >= 1_000) return `₹${(rupees / 1_000).toFixed(1)}k`;
  return formatINR(rupees);
}

function monthLabel(month: string): string {
  const [year, m] = month.split("-").map(Number);
  if (!year || !m) return month;
  return new Date(year, m - 1, 1).toLocaleDateString("en-IN", { month: "short" });
}

export default async function AdminDashboard() {
  const context = await requireAdminContext();
  const can = (key: string) => hasPermission(context, key as never);
  const metrics = await getDashboardMetrics();

  const maxRevenue = Math.max(
    1,
    ...metrics.revenueTrend.map((point) => point.collectedPaise),
  );
  const netPaise = Math.max(0, metrics.collectedPaise - metrics.refundedPaise);

  const stats = [
    { label: "Net collected", value: compactMoney(netPaise), hint: `${formatINR(metrics.collectedPaise / 100)} paid · ${formatINR(metrics.refundedPaise / 100)} refunded`, href: "/admin/finance", permission: "payments:read", tone: "green" },
    { label: "Open enquiries", value: metrics.openEnquiries, hint: `${metrics.convertedEnquiries} converted overall`, href: "/admin/enquiries", permission: "enquiries:read", tone: "blue" },
    { label: "Quotation pipeline", value: compactMoney(metrics.quotationPipelinePaise), hint: `${metrics.queue.quotationsAwaitingDecision} awaiting customer decision`, href: "/admin/quotations", permission: "quotations:read", tone: "amber" },
    { label: "Active projects", value: metrics.activeProjects, hint: metrics.delayedProjects > 0 ? `${metrics.delayedProjects} past estimated end date` : "On track", href: "/admin/projects", permission: "projects:read", tone: "blue" },
    { label: "Customers", value: metrics.customers, hint: `${metrics.newCustomersThisMonth} new this month`, href: "/admin/customers", permission: "customers:read", tone: "slate" },
    { label: "Open tickets", value: metrics.openTickets, hint: `${metrics.urgentTickets} high priority`, href: "/admin/support", permission: "support:read", tone: metrics.urgentTickets > 0 ? "red" : "slate" },
    { label: "Procurement payable", value: compactMoney(metrics.payablePaise), hint: `${metrics.openPurchaseOrders} open POs · ${metrics.overdueBills} overdue bills`, href: "/admin/procurement", permission: "procurement:read", tone: "amber" },
    { label: "Receivables (invoices)", value: compactMoney(metrics.receivablesPaise), hint: `${metrics.reviewPayments} payments awaiting verification`, href: "/admin/finance", permission: "payments:read", tone: "blue" },
  ].filter((stat) => can(stat.permission));

  const queues = [
    { label: "CRM follow-ups due", value: metrics.queue.followupsDue, href: "/admin/enquiries", permission: "enquiries:read", tone: "bg-blue-lt text-blue" },
    { label: "Refunds awaiting action", value: metrics.queue.pendingRefunds, href: "/admin/finance", permission: "payments:read", tone: "bg-yellow-lt text-yellow" },
    { label: "Quotations awaiting decision", value: metrics.queue.quotationsAwaitingDecision, href: "/admin/quotations", permission: "quotations:read", tone: "bg-purple-lt text-purple" },
    { label: "Overdue vendor bills", value: metrics.queue.overdueInvoices, href: "/admin/procurement", permission: "procurement:read", tone: "bg-red-lt text-red" },
  ].filter((item) => can(item.permission));

  const quickActions = [
    { label: "New enquiry", href: "/admin/enquiries", permission: "enquiries:write" },
    { label: "Add customer", href: "/admin/customers", permission: "customers:write" },
    { label: "New ticket", href: "/admin/support", permission: "support:write" },
    { label: "Create PO", href: "/admin/procurement", permission: "procurement:write" },
    { label: "Create campaign", href: "/admin/marketing", permission: "marketing:write" },
    { label: "Export reports", href: "/admin/reports", permission: "reports:export" },
  ].filter((action) => can(action.permission));

  return (
    <>
      <PageHeader
        title="Dashboard"
        description={`Welcome back${context.session.user.name ? `, ${context.session.user.name}` : ""}. Here is what needs attention today.`}
        actions={
          <div className="d-flex flex-wrap gap-2">
            {quickActions.slice(0, 3).map((action) => (
              <Link key={action.href} href={action.href} className="btn btn-primary">
                {action.label}
              </Link>
            ))}
          </div>
        }
      />

      <div className="row row-cards mb-3">
        {stats.map((stat) => (
          <div key={stat.label} className="col-sm-6 col-xl-3">
            <Link href={stat.href} className="text-decoration-none d-block h-100">
              <div className="card admin-stat h-100">
                <div className="card-body">
                  <div className="admin-stat-label">{stat.label}</div>
                  <div className="admin-stat-value mt-1">{stat.value}</div>
                  <div className="admin-stat-hint mt-1">{stat.hint}</div>
                </div>
              </div>
            </Link>
          </div>
        ))}
      </div>

      {queues.length > 0 ? (
        <div className="row row-cards mb-3">
          {queues.map((queue) => (
            <div key={queue.label} className="col-sm-6 col-xl-3">
              <Link href={queue.href} className="card card-body text-decoration-none flex-row align-items-center justify-content-between">
                <span>
                  <span className="d-block text-secondary small">{queue.label}</span>
                  <span className="d-block h2 mb-0 fw-bold">{queue.value}</span>
                </span>
                <span className={`badge ${queue.tone}`}>Open</span>
              </Link>
            </div>
          ))}
        </div>
      ) : null}

      <div className="row row-cards mb-3">
        <div className="col-lg-8">
          <div className="card h-100">
            <div className="card-header">
              <h3 className="card-title">Collections — last 6 months</h3>
              <span className="ms-auto text-secondary small">Gross paid payments</span>
            </div>
            <div className="card-body">
              <div className="admin-chart-bars" role="img" aria-label="Monthly collections bar chart">
                {metrics.revenueTrend.map((point) => {
                  const height = Math.max(3, Math.round((point.collectedPaise / maxRevenue) * 100));
                  return (
                    <div key={point.month} className="admin-chart-bar-wrap">
                      <span className="small text-secondary">{compactMoney(point.collectedPaise)}</span>
                      <div className="admin-chart-bar" style={{ height: `${height}%` }} />
                      <span className="small fw-semibold">{monthLabel(point.month)}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
        <div className="col-lg-4">
          <div className="card h-100">
            <div className="card-header">
              <h3 className="card-title">Enquiry funnel</h3>
            </div>
            <div className="card-body d-flex flex-column gap-3">
              {metrics.enquiryFunnel.length === 0 ? (
                <p className="text-secondary mb-0">No enquiries yet.</p>
              ) : (
                metrics.enquiryFunnel.map((row) => {
                  const total = Math.max(1, metrics.enquiryFunnel.reduce((sum, item) => sum + item.count, 0));
                  return (
                    <div key={row.status}>
                      <div className="d-flex justify-content-between small mb-1">
                        <span className="fw-semibold"><StatusBadge status={row.status} /></span>
                        <span className="text-secondary">{row.count}</span>
                      </div>
                      <div className="admin-progress">
                        <span style={{ width: `${Math.round((row.count / total) * 100)}%` }} />
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="row row-cards">
        <div className="col-lg-7">
          <div className="card h-100">
            <div className="card-header">
              <h3 className="card-title">Recent admin activity</h3>
              {can("audit:view") ? (
                <Link href="/admin/audit" className="btn btn-sm btn-outline-secondary ms-auto">View audit log</Link>
              ) : null}
            </div>
            <div className="table-responsive">
              <table className="table table-vcenter card-table">
                <thead>
                  <tr>
                    <th>Action</th>
                    <th>Entity</th>
                    <th>Actor</th>
                    <th>When</th>
                  </tr>
                </thead>
                <tbody>
                  {metrics.recentActivity.length === 0 ? (
                    <tr><td colSpan={4} className="admin-empty">No activity recorded yet.</td></tr>
                  ) : (
                    metrics.recentActivity.map((entry) => (
                      <tr key={entry.id}>
                        <td className="fw-semibold">{entry.action.replace(/_/g, " ")}</td>
                        <td className="text-secondary">{entry.entityType ?? "—"}</td>
                        <td className="text-secondary small">{entry.actorEmail ?? "system"}</td>
                        <td className="text-secondary small">
                          {new Date(entry.createdAt).toLocaleString("en-IN", {
                            day: "2-digit",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
        <div className="col-lg-5">
          <div className="card h-100">
            <div className="card-header">
              <h3 className="card-title">Projects by status</h3>
            </div>
            <div className="card-body d-flex flex-column gap-3">
              {metrics.projectByStatus.length === 0 ? (
                <p className="text-secondary mb-0">No projects yet.</p>
              ) : (
                metrics.projectByStatus.map((row) => {
                  const total = Math.max(1, metrics.projectByStatus.reduce((sum, item) => sum + item.count, 0));
                  return (
                    <div key={row.status}>
                      <div className="d-flex justify-content-between small mb-1">
                        <span className="fw-semibold">{row.status.replace(/_/g, " ")}</span>
                        <span className="text-secondary">{row.count}</span>
                      </div>
                      <div className="admin-progress">
                        <span style={{ width: `${Math.round((row.count / total) * 100)}%` }} />
                      </div>
                    </div>
                  );
                })
              )}
              {metrics.activeEmployees > 0 || metrics.activeCampaigns > 0 ? (
                <div className="mt-2 pt-2 border-top d-flex flex-wrap gap-2">
                  {can("employees:read") ? (
                    <Link href="/admin/employees" className="btn btn-outline-secondary btn-sm">
                      {metrics.activeEmployees} active employees
                    </Link>
                  ) : null}
                  {can("marketing:read") ? (
                    <Link href="/admin/marketing" className="btn btn-outline-secondary btn-sm">
                      {metrics.activeCampaigns} active campaigns
                    </Link>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
