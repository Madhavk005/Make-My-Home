import { NextResponse } from "next/server";
import { pool } from "@/lib/db";
import { adminApiGuard, adminJsonError } from "@/lib/admin/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const guard = await adminApiGuard(request, "dashboard:view", { bucket: "admin-notifications" });
  if (guard.response) return guard.response;
  try {
    const p = guard.context.permissions;
    const can = (key: string) => guard.context.isSuperAdmin || p.has(key as never);
    const alerts: Array<{
      id: string;
      title: string;
      detail: string;
      href: string;
      severity: "info" | "warning" | "danger";
    }> = [];

    if (can("payments:verify")) {
      const rows = await pool.query<{ count: string | number }>(
        `SELECT COUNT(*)::int AS count FROM payments WHERE status = 'review'`,
      );
      const count = Number(rows.rows[0]?.count ?? 0);
      if (count > 0) {
        alerts.push({
          id: "payments-review",
          title: `${count} payment${count === 1 ? "" : "s"} awaiting verification`,
          detail: "Confirm or reject UPI payment proof.",
          href: "/admin/payments",
          severity: "warning",
        });
      }
    }
    if (can("enquiries:read")) {
      const rows = await pool.query<{ count: string | number }>(
        `SELECT COUNT(*)::int AS count FROM enquiry_followups
          WHERE status = 'pending' AND due_at <= NOW() + INTERVAL '1 day'`,
      );
      const count = Number(rows.rows[0]?.count ?? 0);
      if (count > 0) {
        alerts.push({
          id: "followups-due",
          title: `${count} follow-up${count === 1 ? "" : "s"} due`,
          detail: "CRM follow-ups due today or overdue.",
          href: "/admin/enquiries",
          severity: "info",
        });
      }
    }
    if (can("support:read")) {
      const rows = await pool.query<{ count: string | number }>(
        `SELECT COUNT(*)::int AS count FROM support_tickets
          WHERE priority IN ('high','urgent') AND status NOT IN ('resolved','closed')`,
      );
      const count = Number(rows.rows[0]?.count ?? 0);
      if (count > 0) {
        alerts.push({
          id: "urgent-tickets",
          title: `${count} urgent support ticket${count === 1 ? "" : "s"}`,
          detail: "High-priority tickets need attention.",
          href: "/admin/support",
          severity: "danger",
        });
      }
    }
    if (can("procurement:read")) {
      const rows = await pool.query<{ count: string | number }>(
        `SELECT COUNT(*)::int AS count FROM vendor_bills
          WHERE status NOT IN ('paid','cancelled','disputed')
            AND due_date IS NOT NULL AND due_date < CURRENT_DATE`,
      );
      const count = Number(rows.rows[0]?.count ?? 0);
      if (count > 0) {
        alerts.push({
          id: "overdue-bills",
          title: `${count} overdue vendor bill${count === 1 ? "" : "s"}`,
          detail: "Vendor bills past their due date.",
          href: "/admin/procurement",
          severity: "warning",
        });
      }
    }
    return NextResponse.json({ alerts });
  } catch (error) {
    return adminJsonError(error);
  }
}
