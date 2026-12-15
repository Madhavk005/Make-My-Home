import "server-only";

import { pool } from "./db";
import {
  computeConversionRates,
  computeNetRevenuePaise,
  normalizeReportRange,
  paiseToCsvRupees,
  toCsv,
  type ReportRange,
} from "./reports-core";

export class ReportError extends Error {
  constructor(
    message: string,
    readonly httpStatus: number,
  ) {
    super(message);
  }
}

export function resolveReportRange(from: string | null, to: string | null): ReportRange {
  const result = normalizeReportRange({ from, to });
  if (!result.ok) throw new ReportError(result.error, 400);
  return result.range;
}

export type CategoryPerformanceRow = {
  category: string;
  enquiries: number;
  quoted: number;
  converted: number;
  revenuePaise: number;
  payments: number;
};

export type BusinessReport = {
  range: ReportRange;
  revenue: {
    collectedPaise: number;
    refundedPaise: number;
    netRevenuePaise: number;
    paidPaymentCount: number;
    refundCount: number;
    invoiceCount: number;
    invoicedTotalPaise: number;
    outstandingPaise: number;
    paidOrders: number;
    averagePaidPaise: number;
  };
  funnel: {
    enquiries: number;
    quoted: number;
    approved: number;
    paid: number;
    quotedRate: number;
    approvedRate: number;
    paidRate: number;
  };
  paymentStatusCounts: Array<{ status: string; count: number; amountPaise: number }>;
  categories: CategoryPerformanceRow[];
};

const CATEGORY_SQL = `
  COALESCE(
    NULLIF(BTRIM(e.service_name), ''),
    NULLIF(BTRIM(e.service_slug), ''),
    NULLIF(BTRIM(e.category_slug), ''),
    CASE WHEN e.enquiry_type = 'service' THEN 'Services (other)' ELSE 'Materials & products' END
  )
`;

export async function loadBusinessReport(range: ReportRange): Promise<BusinessReport> {
  const params = [range.from, range.to];

  const [collectedRes, refundsRes, invoicesRes, outstandingRes, funnelRes, statusRes, catEnqRes, catRevenueRes] =
    await Promise.all([
      pool.query<{ paid_count: number; collected_paise: string | number; paid_orders: number }>(
        `SELECT COUNT(*)::int AS paid_count,
                COUNT(DISTINCT order_id)::int AS paid_orders,
                COALESCE(SUM(amount_paise), 0)::bigint AS collected_paise
           FROM payments
          WHERE status IN ('paid', 'refunded')
            AND confirmed_at >= $1::date
            AND confirmed_at < $2::date + INTERVAL '1 day'`,
        params,
      ),
      pool.query<{ refund_count: number; refunded_paise: string | number }>(
        `SELECT COUNT(*)::int AS refund_count,
                COALESCE(SUM(amount_paise), 0)::bigint AS refunded_paise
           FROM payment_refunds
          WHERE status = 'processed'
            AND COALESCE(processed_at, created_at) >= $1::date
            AND COALESCE(processed_at, created_at) < $2::date + INTERVAL '1 day'`,
        params,
      ),
      pool.query<{ invoice_count: number; invoiced_total_paise: string | number }>(
        `SELECT COUNT(*)::int AS invoice_count,
                COALESCE(SUM(total_paise), 0)::bigint AS invoiced_total_paise
           FROM invoices
          WHERE issued_at >= $1::date
            AND issued_at < $2::date + INTERVAL '1 day'`,
        params,
      ),
      pool.query<{ outstanding_paise: string | number }>(
        `SELECT COALESCE(SUM(s.amount_paise), 0)::bigint AS outstanding_paise
           FROM payment_schedules s
           JOIN enquiries e ON e.id = s.enquiry_id
          WHERE s.status IN ('pending', 'overdue')
            AND (
              e.status = 'converted'
              OR e.quote_approved_at IS NOT NULL
              OR EXISTS (
                SELECT 1 FROM quotations q
                 WHERE q.enquiry_id = e.id
                   AND q.status IN ('approved', 'sent', 'viewed')
              )
            )`,
      ),
      pool.query<{ enquiries: number; quoted: number; approved: number; paid: number }>(
        `SELECT COUNT(*)::int AS enquiries,
                COUNT(*) FILTER (
                  WHERE e.status IN ('quoted', 'quotation_sent', 'converted')
                     OR e.quote_amount IS NOT NULL
                     OR q.id IS NOT NULL
                )::int AS quoted,
                COUNT(*) FILTER (
                  WHERE e.status = 'converted'
                     OR e.quote_approved_at IS NOT NULL
                     OR q.customer_decision = 'approved'
                     OR q.status = 'approved'
                )::int AS approved,
                COUNT(*) FILTER (
                  WHERE EXISTS (
                    SELECT 1 FROM orders o
                    JOIN payments p ON p.order_id = o.id
                    WHERE o.enquiry_id = e.id
                      AND p.status IN ('paid', 'refunded')
                  )
                )::int AS paid
           FROM enquiries e
           LEFT JOIN quotations q ON q.enquiry_id = e.id
          WHERE e.created_at >= $1::date
            AND e.created_at < $2::date + INTERVAL '1 day'`,
        params,
      ),
      pool.query<{ status: string; count: number; amount_paise: string | number }>(
        `SELECT status, COUNT(*)::int AS count,
                COALESCE(SUM(amount_paise), 0)::bigint AS amount_paise
           FROM payments
          WHERE created_at >= $1::date
            AND created_at < $2::date + INTERVAL '1 day'
          GROUP BY status
          ORDER BY status`,
        params,
      ),
      pool.query<{ category: string; enquiries: number; quoted: number; converted: number }>(
        `SELECT ${CATEGORY_SQL} AS category,
                COUNT(*)::int AS enquiries,
                COUNT(*) FILTER (
                  WHERE e.status IN ('quoted', 'quotation_sent', 'converted')
                     OR e.quote_amount IS NOT NULL
                     OR e.quote_approved_at IS NOT NULL
                )::int AS quoted,
                COUNT(*) FILTER (
                  WHERE e.status = 'converted'
                     OR EXISTS (
                       SELECT 1 FROM orders o
                       JOIN payments p ON p.order_id = o.id
                       WHERE o.enquiry_id = e.id
                         AND p.status IN ('paid', 'refunded')
                     )
                )::int AS converted
           FROM enquiries e
          WHERE e.created_at >= $1::date
            AND e.created_at < $2::date + INTERVAL '1 day'
          GROUP BY 1`,
        params,
      ),
      pool.query<{ category: string; revenue_paise: string | number; payments: number }>(
        `SELECT ${CATEGORY_SQL} AS category,
                COALESCE(SUM(p.amount_paise), 0)::bigint AS revenue_paise,
                COUNT(*)::int AS payments
           FROM payments p
           JOIN orders o ON o.id = p.order_id
           JOIN enquiries e ON e.id = o.enquiry_id
          WHERE p.status IN ('paid', 'refunded')
            AND p.confirmed_at >= $1::date
            AND p.confirmed_at < $2::date + INTERVAL '1 day'
          GROUP BY 1`,
        params,
      ),
    ]);

  const collectedPaise = Number(collectedRes.rows[0]?.collected_paise ?? 0);
  const paidPaymentCount = Number(collectedRes.rows[0]?.paid_count ?? 0);
  const paidOrders = Number(collectedRes.rows[0]?.paid_orders ?? 0);
  const refundedPaise = Number(refundsRes.rows[0]?.refunded_paise ?? 0);
  const refundCount = Number(refundsRes.rows[0]?.refund_count ?? 0);
  const netRevenuePaise = computeNetRevenuePaise({ collectedPaise, refundedPaise });

  const funnelRow = funnelRes.rows[0] ?? { enquiries: 0, quoted: 0, approved: 0, paid: 0 };
  const rates = computeConversionRates({
    enquiries: funnelRow.enquiries,
    quoted: funnelRow.quoted,
    approved: funnelRow.approved,
    paid: funnelRow.paid,
  });

  const categories = new Map<string, CategoryPerformanceRow>();
  for (const row of catEnqRes.rows) {
    categories.set(row.category, {
      category: row.category,
      enquiries: row.enquiries,
      quoted: row.quoted,
      converted: row.converted,
      revenuePaise: 0,
      payments: 0,
    });
  }
  for (const row of catRevenueRes.rows) {
    const existing = categories.get(row.category) ?? {
      category: row.category,
      enquiries: 0,
      quoted: 0,
      converted: 0,
      revenuePaise: 0,
      payments: 0,
    };
    existing.revenuePaise = Number(row.revenue_paise);
    existing.payments = row.payments;
    categories.set(row.category, existing);
  }

  return {
    range,
    revenue: {
      collectedPaise,
      refundedPaise,
      netRevenuePaise,
      paidPaymentCount,
      refundCount,
      invoiceCount: Number(invoicesRes.rows[0]?.invoice_count ?? 0),
      invoicedTotalPaise: Number(invoicesRes.rows[0]?.invoiced_total_paise ?? 0),
      outstandingPaise: Number(outstandingRes.rows[0]?.outstanding_paise ?? 0),
      paidOrders,
      averagePaidPaise:
        paidPaymentCount > 0 ? Math.round(collectedPaise / paidPaymentCount) : 0,
    },
    funnel: {
      enquiries: funnelRow.enquiries,
      quoted: funnelRow.quoted,
      approved: funnelRow.approved,
      paid: funnelRow.paid,
      quotedRate: rates.quotedRate,
      approvedRate: rates.approvedRate,
      paidRate: rates.paidRate,
    },
    paymentStatusCounts: statusRes.rows.map((row) => ({
      status: row.status,
      count: row.count,
      amountPaise: Number(row.amount_paise),
    })),
    categories: Array.from(categories.values()).sort(
      (a, b) => b.revenuePaise - a.revenuePaise || b.enquiries - a.enquiries,
    ),
  };
}

export type ReportExportType = "payments" | "orders" | "categories" | "funnel";

export async function buildReportCsv(input: {
  type: ReportExportType;
  range: ReportRange;
}): Promise<{ filename: string; content: string }> {
  const stamp = `${input.range.from}_${input.range.to}`;

  if (input.type === "categories") {
    const report = await loadBusinessReport(input.range);
    return {
      filename: `category-performance_${stamp}.csv`,
      content: toCsv(
        [
          "Category",
          "Enquiries",
          "Quoted",
          "Converted",
          "Verified Payments",
          "Revenue (INR)",
        ],
        report.categories.map((row) => [
          row.category,
          row.enquiries,
          row.quoted,
          row.converted,
          row.payments,
          paiseToCsvRupees(row.revenuePaise),
        ]),
      ),
    };
  }

  if (input.type === "funnel") {
    const report = await loadBusinessReport(input.range);
    const f = report.funnel;
    return {
      filename: `conversion-funnel_${stamp}.csv`,
      content: toCsv(
        ["Stage", "Count", "Rate of Enquiries (%)"],
        [
          ["Enquiries", f.enquiries, 100],
          ["Quoted", f.quoted, f.quotedRate],
          ["Approved", f.approved, f.approvedRate],
          ["Paid / Converted", f.paid, f.paidRate],
        ],
      ),
    };
  }

  if (input.type === "payments") {
    const result = await pool.query<{
      reference: string;
      order_reference: string;
      enquiry_reference: string | null;
      customer_name: string | null;
      status: string;
      gateway_status: string | null;
      amount_paise: string | number;
      utr: string | null;
      method: string | null;
      reconciliation_status: string;
      bank_reference: string | null;
      created_at: string | Date;
      confirmed_at: string | Date | null;
    }>(
      `SELECT p.provider_payment_id AS reference,
              o.reference AS order_reference,
              e.reference AS enquiry_reference,
              e.customer_name,
              p.status, p.gateway_status, p.amount_paise, p.utr, p.method,
              p.reconciliation_status, p.bank_reference,
              p.created_at, p.confirmed_at
         FROM payments p
         JOIN orders o ON o.id = p.order_id
         LEFT JOIN enquiries e ON e.id = o.enquiry_id
        WHERE p.created_at >= $1::date
          AND p.created_at < $2::date + INTERVAL '1 day'
        ORDER BY p.created_at DESC`,
      [input.range.from, input.range.to],
    );

    return {
      filename: `payments-ledger_${stamp}.csv`,
      content: toCsv(
        [
          "Gateway Payment ID",
          "Order",
          "Enquiry",
          "Customer",
          "Status",
          "Gateway Status",
          "Amount (INR)",
          "Method",
          "UTR",
          "Reconciliation",
          "Bank Reference",
          "Created At",
          "Confirmed At",
        ],
        result.rows.map((row) => [
          row.reference ?? "",
          row.order_reference,
          row.enquiry_reference ?? "",
          row.customer_name ?? "",
          row.status,
          row.gateway_status ?? "",
          paiseToCsvRupees(Number(row.amount_paise)),
          row.method ?? "",
          row.utr ?? "",
          row.reconciliation_status,
          row.bank_reference ?? "",
          new Date(row.created_at).toISOString(),
          row.confirmed_at ? new Date(row.confirmed_at).toISOString() : "",
        ]),
      ),
    };
  }

  const orders = await pool.query<{
    reference: string;
    status: string;
    amount: string | number;
    created_at: string | Date;
    enquiry_reference: string | null;
    customer_name: string | null;
    customer_phone: string | null;
    paid_paise: string | number;
    refunded_paise: string | number;
    project_code: string | null;
    project_status: string | null;
  }>(
    `SELECT o.reference, o.status, o.amount, o.created_at,
            e.reference AS enquiry_reference, e.customer_name, e.customer_phone,
            (SELECT COALESCE(SUM(p.amount_paise), 0)
               FROM payments p
              WHERE p.order_id = o.id AND p.status IN ('paid', 'refunded')) AS paid_paise,
            (SELECT COALESCE(SUM(r.amount_paise), 0)
               FROM payment_refunds r
              WHERE r.order_id = o.id AND r.status = 'processed') AS refunded_paise,
            pr.project_code, pr.status AS project_status
       FROM orders o
       LEFT JOIN enquiries e ON e.id = o.enquiry_id
       LEFT JOIN projects pr ON pr.order_id = o.id
      WHERE o.created_at >= $1::date
        AND o.created_at < $2::date + INTERVAL '1 day'
      ORDER BY o.created_at DESC`,
    [input.range.from, input.range.to],
  );

  return {
    filename: `orders_${stamp}.csv`,
    content: toCsv(
      [
        "Order",
        "Status",
        "Enquiry",
        "Customer",
        "Phone",
        "Order Amount (INR)",
        "Verified Paid (INR)",
        "Refunded (INR)",
        "Project Code",
        "Project Status",
        "Created At",
      ],
      orders.rows.map((row) => [
        row.reference,
        row.status,
        row.enquiry_reference ?? "",
        row.customer_name ?? "",
        row.customer_phone ?? "",
        Number(row.amount).toFixed(2),
        paiseToCsvRupees(Number(row.paid_paise)),
        paiseToCsvRupees(Number(row.refunded_paise)),
        row.project_code ?? "",
        row.project_status ?? "",
        new Date(row.created_at).toISOString(),
      ]),
    ),
  };
}
