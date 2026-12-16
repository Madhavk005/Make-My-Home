import { NextResponse } from "next/server";
import { pool } from "@/lib/db";
import { requireAdminPermissionApi } from "@/lib/admin-auth";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const auth = await requireAdminPermissionApi("reports:export");
  if (!auth.context) {
    return NextResponse.json(
      { error: auth.status === 401 ? "Unauthorized" : "Forbidden" },
      { status: auth.status },
    );
  }
  const ip = getClientIp(request);
  if (!checkRateLimit(`admin-export:${ip}`, 5, 60_000)) {
    return NextResponse.json({ error: "Too many exports. Try again later." }, { status: 429 });
  }

  const client = await pool.connect();
  try {
    const result = await client.query(
      `SELECT reference, customer_name, customer_phone, customer_location, status, created_at
       FROM enquiries ORDER BY created_at DESC`,
    );
    const header = "reference,customer_name,customer_phone,customer_location,status,created_at\n";
    const rows = result.rows
      .map((row) =>
        [row.reference, row.customer_name, row.customer_phone, row.customer_location ?? "", row.status, row.created_at]
          .map((value) => `"${String(value).replace(/"/g, '""')}"`)
          .join(","),
      )
      .join("\n");
    return new NextResponse(header + rows, {
      headers: {
        "Content-Type": "text/csv",
        "Content-Disposition": "attachment; filename=enquiries.csv",
      },
    });
  } finally {
    client.release();
  }
}
