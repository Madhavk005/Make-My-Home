import "server-only";

import { pool } from "@/lib/db";

export type DashboardMetrics = {
  customers: number;
  activeCustomers: number;
  newCustomersThisMonth: number;
  openEnquiries: number;
  convertedEnquiries: number;
  quotationPipelinePaise: number;
  orders: number;
  activeOrders: number;
  activeProjects: number;
  delayedProjects: number;
  collectedPaise: number;
  refundedPaise: number;
  receivablesPaise: number;
  reviewPayments: number;
  openTickets: number;
  urgentTickets: number;
  openPurchaseOrders: number;
  payablePaise: number;
  overdueBills: number;
  activeCampaigns: number;
  activeEmployees: number;
  revenueTrend: Array<{ month: string; collectedPaise: number; refundedPaise: number }>;
  enquiryFunnel: Array<{ status: string; count: number }>;
  projectByStatus: Array<{ status: string; count: number }>;
  queue: {
    followupsDue: number;
    pendingRefunds: number;
    quotationsAwaitingDecision: number;
    overdueInvoices: number;
  };
  recentActivity: Array<{
    id: string;
    actorEmail: string | null;
    action: string;
    entityType: string | null;
    entityId: string | null;
    details: Record<string, unknown> | null;
    createdAt: string;
  }>;
};

export async function getDashboardMetrics(): Promise<DashboardMetrics> {
  const [
    metricsResult,
    trendResult,
    funnelResult,
    projectStatusResult,
    queueResult,
    activityResult,
  ] = await Promise.all([
    pool.query(
      `SELECT
         (SELECT COUNT(*)::int FROM customers) AS customers,
         (SELECT COUNT(*)::int FROM customers WHERE status = 'active') AS active_customers,
         (SELECT COUNT(*)::int FROM customers WHERE created_at >= date_trunc('month', NOW())) AS new_customers_this_month,
         (SELECT COUNT(*)::int FROM enquiries WHERE status IN ('new','contacted')) AS open_enquiries,
         (SELECT COUNT(*)::int FROM enquiries WHERE status = 'converted') AS converted_enquiries,
         (SELECT COALESCE(SUM(COALESCE(qv.total_paise, 0)), 0)::bigint
            FROM quotations q LEFT JOIN quotation_versions qv ON qv.id = q.current_version_id
           WHERE q.status IN ('draft','sent','viewed')) AS quotation_pipeline_paise,
         (SELECT COUNT(*)::int FROM orders) AS orders,
         (SELECT COUNT(*)::int FROM orders WHERE status IN ('pending','confirmed','processing')) AS active_orders,
         (SELECT COUNT(*)::int FROM projects WHERE status NOT IN ('completed','cancelled')) AS active_projects,
         (SELECT COUNT(*)::int FROM projects
           WHERE status NOT IN ('completed','cancelled')
             AND estimated_end_date IS NOT NULL AND estimated_end_date < CURRENT_DATE) AS delayed_projects,
         (SELECT COALESCE(SUM(amount_paise), 0)::bigint FROM payments WHERE status IN ('paid','refunded')) AS collected_paise,
         (SELECT COALESCE(SUM(amount_paise), 0)::bigint FROM payment_refunds WHERE status = 'processed') AS refunded_paise,
         (SELECT COALESCE(SUM(total_paise - COALESCE(paid_paise, 0)), 0)::bigint
            FROM invoices WHERE doc_type IN ('proforma','tax_invoice')) AS receivables_paise,
         (SELECT COUNT(*)::int FROM payments WHERE status = 'review') AS review_payments,
         (SELECT COUNT(*)::int FROM support_tickets WHERE status IN ('open','in_progress')) AS open_tickets,
         (SELECT COUNT(*)::int FROM support_tickets
           WHERE priority IN ('high','urgent') AND status NOT IN ('resolved','closed')) AS urgent_tickets,
         (SELECT COUNT(*)::int FROM purchase_orders
           WHERE status IN ('draft','sent','approved','partially_received')) AS open_purchase_orders,
         (SELECT COALESCE(SUM(b.total_paise - COALESCE((SELECT SUM(vp.amount_paise) FROM vendor_payments vp WHERE vp.vendor_bill_id = b.id), 0)), 0)::bigint
            FROM vendor_bills b WHERE b.status NOT IN ('paid','cancelled','disputed')) AS payable_paise,
         (SELECT COUNT(*)::int FROM vendor_bills b
           WHERE b.status NOT IN ('paid','cancelled','disputed')
             AND b.due_date IS NOT NULL AND b.due_date < CURRENT_DATE) AS overdue_bills,
         (SELECT COUNT(*)::int FROM marketing_campaigns WHERE status = 'active') AS active_campaigns,
         (SELECT COUNT(*)::int FROM employees WHERE status = 'active') AS active_employees`,
    ),
    pool.query<{ month: string; collected: string | number; refunded: string | number }>(
      `SELECT TO_CHAR(m.month, 'YYYY-MM') AS month,
              COALESCE(SUM(CASE WHEN p.status IN ('paid','refunded') THEN p.amount_paise ELSE 0 END), 0)::bigint AS collected,
              COALESCE(SUM(CASE WHEN p.status = 'refunded' THEN p.amount_paise ELSE 0 END), 0)::bigint AS refunded
         FROM generate_series(date_trunc('month', NOW()) - INTERVAL '5 months', date_trunc('month', NOW()), INTERVAL '1 month') AS m(month)
         LEFT JOIN payments p ON date_trunc('month', p.created_at) = m.month
        GROUP BY m.month
        ORDER BY m.month ASC`,
    ),
    pool.query<{ status: string; count: number }>(
      `SELECT status, COUNT(*)::int AS count FROM enquiries GROUP BY status ORDER BY count DESC`,
    ),
    pool.query<{ status: string; count: number }>(
      `SELECT status, COUNT(*)::int AS count FROM projects GROUP BY status ORDER BY count DESC`,
    ),
    pool.query(
      `SELECT
         (SELECT COUNT(*)::int FROM enquiry_followups
           WHERE status = 'pending' AND due_at <= NOW() + INTERVAL '1 day') AS followups_due,
         (SELECT COUNT(*)::int FROM payment_refunds WHERE status = 'requested') AS pending_refunds,
         (SELECT COUNT(*)::int FROM quotations WHERE status IN ('sent','viewed')) AS quotations_awaiting_decision,
         (SELECT COUNT(*)::int FROM vendor_bills b
           WHERE b.status NOT IN ('paid','cancelled','disputed')
             AND b.due_date IS NOT NULL AND b.due_date < CURRENT_DATE) AS overdue_invoices`,
    ),
    pool.query(
      `SELECT id, actor_email, action, entity_type, entity_id, details, created_at
         FROM audit_logs
        ORDER BY created_at DESC
        LIMIT 12`,
    ),
  ]);

  const m = metricsResult.rows[0] ?? {};
  const queue = queueResult.rows[0] ?? {};
  return {
    customers: Number(m.customers ?? 0),
    activeCustomers: Number(m.active_customers ?? 0),
    newCustomersThisMonth: Number(m.new_customers_this_month ?? 0),
    openEnquiries: Number(m.open_enquiries ?? 0),
    convertedEnquiries: Number(m.converted_enquiries ?? 0),
    quotationPipelinePaise: Number(m.quotation_pipeline_paise ?? 0),
    orders: Number(m.orders ?? 0),
    activeOrders: Number(m.active_orders ?? 0),
    activeProjects: Number(m.active_projects ?? 0),
    delayedProjects: Number(m.delayed_projects ?? 0),
    collectedPaise: Number(m.collected_paise ?? 0),
    refundedPaise: Number(m.refunded_paise ?? 0),
    receivablesPaise: Number(m.receivables_paise ?? 0),
    reviewPayments: Number(m.review_payments ?? 0),
    openTickets: Number(m.open_tickets ?? 0),
    urgentTickets: Number(m.urgent_tickets ?? 0),
    openPurchaseOrders: Number(m.open_purchase_orders ?? 0),
    payablePaise: Number(m.payable_paise ?? 0),
    overdueBills: Number(m.overdue_bills ?? 0),
    activeCampaigns: Number(m.active_campaigns ?? 0),
    activeEmployees: Number(m.active_employees ?? 0),
    revenueTrend: trendResult.rows.map((row) => ({
      month: String(row.month),
      collectedPaise: Number(row.collected ?? 0),
      refundedPaise: Number(row.refunded ?? 0),
    })),
    enquiryFunnel: funnelResult.rows.map((row) => ({
      status: String(row.status),
      count: Number(row.count),
    })),
    projectByStatus: projectStatusResult.rows.map((row) => ({
      status: String(row.status),
      count: Number(row.count),
    })),
    queue: {
      followupsDue: Number(queue.followups_due ?? 0),
      pendingRefunds: Number(queue.pending_refunds ?? 0),
      quotationsAwaitingDecision: Number(queue.quotations_awaiting_decision ?? 0),
      overdueInvoices: Number(queue.overdue_invoices ?? 0),
    },
    recentActivity: activityResult.rows.map((row) => ({
      id: String(row.id),
      actorEmail: row.actor_email ? String(row.actor_email) : null,
      action: String(row.action),
      entityType: row.entity_type ? String(row.entity_type) : null,
      entityId: row.entity_id ? String(row.entity_id) : null,
      details: (row.details ?? {}) as Record<string, unknown>,
      createdAt: new Date(row.created_at as string).toISOString(),
    })),
  };
}
