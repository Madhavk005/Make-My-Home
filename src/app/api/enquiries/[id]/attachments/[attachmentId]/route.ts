import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getAdminAuthContext, hasPermission } from "@/lib/admin-auth";
import { pool } from "@/lib/db";

export const runtime = "nodejs";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string; attachmentId: string }> },
) {
  const { id, attachmentId } = await params;

  const admin = await getAdminAuthContext();
  const isAllowedAdmin = Boolean(
    admin.context && hasPermission(admin.context, "enquiries:read"),
  );

  const session = await auth.api.getSession({ headers: request.headers }).catch(() => null);

  const result = await pool.query<{
    file_name: string;
    mime_type: string;
    data_base64: string | null;
    user_id: string | null;
    customer_email: string | null;
  }>(
    `SELECT a.file_name, a.mime_type, a.data_base64, e.user_id, e.customer_email
       FROM enquiry_attachments a
       JOIN enquiries e ON e.id = a.enquiry_id
      WHERE a.id = $1 AND a.enquiry_id = $2
      LIMIT 1`,
    [attachmentId, id],
  );

  if (!result.rowCount) {
    return NextResponse.json({ error: "Attachment not found." }, { status: 404 });
  }

  const row = result.rows[0];
  const isOwner = Boolean(
    session?.user &&
      ((row.user_id && row.user_id === session.user.id) ||
        (row.customer_email &&
          row.customer_email.toLowerCase() === session.user.email.toLowerCase())),
  );

  if (!isAllowedAdmin && !isOwner) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  if (!row.data_base64) {
    return NextResponse.json({ error: "Attachment payload unavailable." }, { status: 404 });
  }

  const base64Clean = row.data_base64.includes(",")
    ? row.data_base64.split(",")[1]
    : row.data_base64;
  const buffer = Buffer.from(base64Clean, "base64");

  return new NextResponse(buffer, {
    headers: {
      "Content-Type": row.mime_type,
      "Content-Disposition": `inline; filename="${row.file_name.replace(/["\r\n]/g, "")}"`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
