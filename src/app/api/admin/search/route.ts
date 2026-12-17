import { NextResponse } from "next/server";
import { pool } from "@/lib/db";
import { adminApiGuard, adminJsonError } from "@/lib/admin/api";
import { escapeLike, normalizeSearch } from "@/lib/admin/core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const guard = await adminApiGuard(request, "dashboard:view", { bucket: "admin-search" });
  if (guard.response) return guard.response;
  try {
    const url = new URL(request.url);
    const query = normalizeSearch(url.searchParams.get("q"), 80);
    if (!query || query.length < 2) return NextResponse.json({ results: [] });
    const pattern = `%${escapeLike(query)}%`;
    const permissions = guard.context.permissions;
    const can = (key: string) =>
      guard.context.isSuperAdmin || permissions.has(key as never);

    const results: Array<{
      type: string;
      id: string;
      label: string;
      sublabel: string | null;
      href: string;
    }> = [];

    if (can("customers:read")) {
      const rows = await pool.query<{ id: string; name: string; phone: string }>(
        `SELECT id, name, phone FROM customers
          WHERE name ILIKE $1 ESCAPE '\\' OR phone ILIKE $1 ESCAPE '\\' OR COALESCE(email,'') ILIKE $1 ESCAPE '\\'
          ORDER BY updated_at DESC LIMIT 5`,
        [pattern],
      );
      for (const row of rows.rows) {
        results.push({
          type: "Customer",
          id: row.id,
          label: row.name,
          sublabel: row.phone,
          href: `/admin/customers/${row.id}`,
        });
      }
    }
    if (can("enquiries:read")) {
      const rows = await pool.query<{ id: string; reference: string; customer_name: string }>(
        `SELECT id, reference, customer_name FROM enquiries
          WHERE reference ILIKE $1 ESCAPE '\\' OR customer_name ILIKE $1 ESCAPE '\\'
             OR customer_phone ILIKE $1 ESCAPE '\\' OR COALESCE(service_name,'') ILIKE $1 ESCAPE '\\'
          ORDER BY created_at DESC LIMIT 5`,
        [pattern],
      );
      for (const row of rows.rows) {
        results.push({
          type: "Enquiry",
          id: row.id,
          label: `${row.reference} · ${row.customer_name}`,
          sublabel: "CRM enquiry",
          href: `/admin/enquiries/${row.id}`,
        });
      }
    }
    if (can("orders:read")) {
      const rows = await pool.query<{ id: string; reference: string; customer_name: string | null }>(
        `SELECT o.id, o.reference, e.customer_name FROM orders o
           LEFT JOIN enquiries e ON e.id = o.enquiry_id
          WHERE o.reference ILIKE $1 ESCAPE '\\' OR COALESCE(e.customer_name,'') ILIKE $1 ESCAPE '\\'
          ORDER BY o.created_at DESC LIMIT 5`,
        [pattern],
      );
      for (const row of rows.rows) {
        results.push({
          type: "Order",
          id: row.id,
          label: row.reference,
          sublabel: row.customer_name,
          href: `/admin/orders`,
        });
      }
    }
    if (can("projects:read") || can("orders:read")) {
      const rows = await pool.query<{ id: string; project_code: string; title: string }>(
        `SELECT id, project_code, title FROM projects
          WHERE project_code ILIKE $1 ESCAPE '\\' OR title ILIKE $1 ESCAPE '\\'
          ORDER BY updated_at DESC LIMIT 5`,
        [pattern],
      );
      for (const row of rows.rows) {
        results.push({
          type: "Project",
          id: row.id,
          label: `${row.project_code} · ${row.title}`,
          sublabel: "Project delivery",
          href: `/admin/projects/${row.id}`,
        });
      }
    }
    if (can("quotations:read")) {
      const rows = await pool.query<{ id: string; quotation_number: string; customer_name: string }>(
        `SELECT q.id, q.quotation_number, e.customer_name FROM quotations q
           JOIN enquiries e ON e.id = q.enquiry_id
          WHERE q.quotation_number ILIKE $1 ESCAPE '\\' OR e.customer_name ILIKE $1 ESCAPE '\\'
          ORDER BY q.updated_at DESC LIMIT 5`,
        [pattern],
      );
      for (const row of rows.rows) {
        results.push({
          type: "Quotation",
          id: row.id,
          label: `${row.quotation_number} · ${row.customer_name}`,
          sublabel: "Quotation",
          href: `/admin/quotations`,
        });
      }
    }
    if (can("support:read")) {
      const rows = await pool.query<{ id: string; ticket_number: string; subject: string }>(
        `SELECT id, ticket_number, subject FROM support_tickets
          WHERE ticket_number ILIKE $1 ESCAPE '\\' OR subject ILIKE $1 ESCAPE '\\'
          ORDER BY created_at DESC LIMIT 5`,
        [pattern],
      );
      for (const row of rows.rows) {
        results.push({
          type: "Ticket",
          id: row.id,
          label: `${row.ticket_number} · ${row.subject}`,
          sublabel: "Support ticket",
          href: `/admin/support/${row.id}`,
        });
      }
    }
    return NextResponse.json({ results: results.slice(0, 20) });
  } catch (error) {
    return adminJsonError(error);
  }
}
