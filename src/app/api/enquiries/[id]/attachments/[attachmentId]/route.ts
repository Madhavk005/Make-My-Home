import { NextResponse } from "next/server";
import { pool } from "@/lib/db";
import { authorizeEnquiryAttachment } from "@/lib/enquiry-attachment-access";
import {
  AttachmentStorageError,
  purgeStagedLocalAttachment,
  readLocalAttachment,
  restoreStagedLocalAttachment,
  stageLocalAttachmentDelete,
} from "@/lib/local-attachment-storage";
import { attachmentBytesMatchMime, MAX_ATTACHMENT_BYTES } from "@/lib/enquiry-core";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string; attachmentId: string }> },
) {
  const { id, attachmentId } = await params;
  if (!checkRateLimit(`attachment-read:${getClientIp(request)}`, 120, 60_000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }
  const access = await authorizeEnquiryAttachment(request, id, "enquiries:read");
  if (!access.allowed) {
    return NextResponse.json(
      { error: access.status === 404 ? "Enquiry not found." : access.status === 401 ? "Unauthorized" : "Forbidden" },
      { status: access.status },
    );
  }

  const result = await pool.query<{
    file_name: string;
    mime_type: string;
    data_base64: string | null;
    storage_url: string | null;
  }>(
    `SELECT file_name, mime_type, data_base64, storage_url
       FROM enquiry_attachments
      WHERE id = $1 AND enquiry_id = $2
      LIMIT 1`,
    [attachmentId, id],
  );

  if (!result.rowCount) {
    return NextResponse.json({ error: "Attachment not found." }, { status: 404 });
  }

  const row = result.rows[0];
  let buffer: Buffer;
  try {
    if (row.storage_url?.startsWith("local:")) {
      buffer = await readLocalAttachment(row.storage_url, row.mime_type);
    } else if (row.data_base64) {
      const base64Clean = row.data_base64.startsWith("data:")
        ? row.data_base64.slice(row.data_base64.indexOf(",") + 1)
        : row.data_base64;
      if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64Clean)) {
        return NextResponse.json({ error: "Attachment payload unavailable." }, { status: 404 });
      }
      buffer = Buffer.from(base64Clean, "base64");
      if (
        buffer.length === 0 ||
        buffer.length > MAX_ATTACHMENT_BYTES ||
        !attachmentBytesMatchMime(row.mime_type, buffer)
      ) {
        return NextResponse.json({ error: "Attachment payload unavailable." }, { status: 404 });
      }
    } else {
      return NextResponse.json({ error: "Attachment payload unavailable." }, { status: 404 });
    }
  } catch (error) {
    if (error instanceof AttachmentStorageError) {
      return NextResponse.json({ error: error.message }, { status: error.httpStatus });
    }
    console.error("Attachment read failed:", error);
    return NextResponse.json({ error: "Could not read attachment." }, { status: 500 });
  }

  const safeName = row.file_name.replace(/[\x00-\x1f\x7f"\\]/g, "_");
  const asciiName = safeName.replace(/[^\x20-\x7e]/g, "_");
  const encodedName = encodeURIComponent(safeName).replace(/['()*]/g, (character) =>
    `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );

  const responseBody = new Uint8Array(buffer.byteLength);
  responseBody.set(buffer);
  return new NextResponse(responseBody, {
    headers: {
      "Content-Type": row.mime_type,
      "Content-Disposition": `attachment; filename="${asciiName}"; filename*=UTF-8''${encodedName}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string; attachmentId: string }> },
) {
  const { id, attachmentId } = await params;
  if (!checkRateLimit(`attachment-delete:${getClientIp(request)}`, 20, 60_000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }
  const access = await authorizeEnquiryAttachment(request, id, "enquiries:write");
  if (!access.allowed) {
    return NextResponse.json(
      { error: access.status === 404 ? "Enquiry not found." : access.status === 401 ? "Unauthorized" : "Forbidden" },
      { status: access.status },
    );
  }

  const client = await pool.connect();
  let stagedName: string | null = null;
  let storageKey: string | null = null;
  try {
    await client.query("BEGIN");
    const found = await client.query<{ storage_url: string | null }>(
      `SELECT storage_url FROM enquiry_attachments
        WHERE id = $1 AND enquiry_id = $2
        FOR UPDATE`,
      [attachmentId, id],
    );
    if (!found.rowCount) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "Attachment not found." }, { status: 404 });
    }

    storageKey = found.rows[0].storage_url?.startsWith("local:")
      ? found.rows[0].storage_url
      : null;
    if (storageKey) stagedName = await stageLocalAttachmentDelete(storageKey);

    await client.query(
      `DELETE FROM enquiry_attachments WHERE id = $1 AND enquiry_id = $2`,
      [attachmentId, id],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    if (stagedName && storageKey) {
      await restoreStagedLocalAttachment(storageKey, stagedName).catch((restoreError) => {
        console.error("Attachment restore after rollback failed:", restoreError);
      });
    }
    if (error instanceof AttachmentStorageError) {
      return NextResponse.json({ error: error.message }, { status: error.httpStatus });
    }
    console.error("Attachment deletion failed:", error);
    return NextResponse.json({ error: "Could not delete attachment." }, { status: 500 });
  } finally {
    client.release();
  }

  let cleanupPending = false;
  if (stagedName) {
    try {
      await purgeStagedLocalAttachment(stagedName);
    } catch (error) {
      cleanupPending = true;
      console.error("Staged attachment cleanup failed:", error);
    }
  }
  return NextResponse.json({ deleted: true, cleanupPending });
}
