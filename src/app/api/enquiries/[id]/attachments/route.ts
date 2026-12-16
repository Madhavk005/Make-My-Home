import { NextResponse } from "next/server";
import { authorizeEnquiryAttachment } from "@/lib/enquiry-attachment-access";
import { pool } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const access = await authorizeEnquiryAttachment(request, id, "enquiries:read");
  if (!access.allowed) {
    return NextResponse.json(
      { error: access.status === 404 ? "Enquiry not found." : access.status === 401 ? "Unauthorized" : "Forbidden" },
      { status: access.status },
    );
  }

  const result = await pool.query<{
    id: string;
    file_name: string;
    mime_type: string;
    size_bytes: number;
    created_at: string;
  }>(
    `SELECT id, file_name, mime_type, size_bytes, created_at
       FROM enquiry_attachments
      WHERE enquiry_id = $1
      ORDER BY created_at ASC, id ASC`,
    [id],
  );

  return NextResponse.json(
    {
      attachments: result.rows.map((attachment) => ({
        id: attachment.id,
        fileName: attachment.file_name,
        mimeType: attachment.mime_type,
        sizeBytes: Number(attachment.size_bytes),
        createdAt: new Date(attachment.created_at).toISOString(),
        downloadUrl: `/api/enquiries/${encodeURIComponent(id)}/attachments/${encodeURIComponent(attachment.id)}`,
      })),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}