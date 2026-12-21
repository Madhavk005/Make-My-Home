import { NextResponse } from "next/server";
import { pool } from "@/lib/db";
import { adminApiGuard, adminJsonError, assertSameOrigin } from "@/lib/admin/api";
import { toCsv } from "@/lib/reports-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const originError = assertSameOrigin(request);
  if (originError) return originError;
  const guard = await adminApiGuard(request, "reports:export", {
    bucket: "admin-export",
    limit: 5,
  });
  if (guard.response) return guard.response;
  try {
    const result = await pool.query(
      `SELECT reference, customer_name, customer_phone, customer_location, status, created_at
       FROM enquiries ORDER BY created_at DESC LIMIT 5000`,
    );
    const csv = toCsv(
      ["reference", "customer_name", "customer_phone", "customer_location", "status", "created_at"],
      result.rows.map((row) => [
        row.reference as string,
        row.customer_name as string,
        row.customer_phone as string,
        (row.customer_location as string | null) ?? "",
        row.status as string,
        row.created_at ? new Date(row.created_at as string).toISOString() : "",
      ]),
    );
    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": "attachment; filename=enquiries.csv",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return adminJsonError(error);
  }
}
