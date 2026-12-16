import { NextResponse } from "next/server";
import { requireAdminPermissionApi } from "@/lib/admin-auth";
import { ENQUIRY_STATUSES, formatEnquiryStatus } from "@/lib/enquiry-core";
import { pool } from "@/lib/db";
import { createNotification } from "@/lib/notifications";
import { getQuotationByEnquiryId } from "@/lib/quotations";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdminPermissionApi("enquiries:read");
  if (!auth.context) {
    return NextResponse.json(
      { error: auth.status === 401 ? "Unauthorized" : "Forbidden" },
      { status: auth.status },
    );
  }

  const ip = getClientIp(request);
  if (!checkRateLimit(`admin:${ip}`, 60, 60_000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  const { id } = await params;
  const client = await pool.connect();
  try {
    const result = await client.query(
      `SELECT e.*, COALESCE(json_agg(json_build_object(
        'id', ei.id,
        'productId', ei.product_id,
        'productSlug', ei.product_slug,
        'productName', ei.product_name,
        'brand', ei.brand,
        'sku', ei.sku,
        'variantLabel', ei.variant_label,
        'attributes', ei.attributes,
        'quantity', ei.quantity,
        'unit', ei.unit,
        'price', ei.price,
        'priceStatus', ei.price_status,
        'availability', ei.availability,
        'notes', ei.notes,
        'imageUrl', ei.image_url
      )) FILTER (WHERE ei.id IS NOT NULL), '[]') AS items
       FROM enquiries e
       LEFT JOIN enquiry_items ei ON ei.enquiry_id = e.id
       WHERE e.id = $1
       GROUP BY e.id`,
      [id],
    );
    if (result.rowCount === 0) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const attachments = await client
      .query<{ id: string; file_name: string; mime_type: string; size_bytes: number; created_at: string }>(
        `SELECT id, file_name, mime_type, size_bytes, created_at
           FROM enquiry_attachments
          WHERE enquiry_id = $1
          ORDER BY created_at ASC`,
        [id],
      )
      .then((r) => r.rows)
      .catch(() => []);

    const quotation = await getQuotationByEnquiryId(id).catch(() => null);

    return NextResponse.json({
      ...result.rows[0],
      attachments,
      quotation,
    });
  } finally {
    client.release();
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdminPermissionApi("enquiries:write");
  if (!auth.context) {
    return NextResponse.json(
      { error: auth.status === 401 ? "Unauthorized" : "Forbidden" },
      { status: auth.status },
    );
  }

  const ip = getClientIp(request);
  if (!checkRateLimit(`admin:${ip}`, 60, 60_000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  const { id } = await params;
  let body: { status?: string; notes?: string; quoteAmount?: number; quoteReply?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (body.status && !ENQUIRY_STATUSES.includes(body.status as never)) {
    return NextResponse.json({ error: "Invalid status" }, { status: 400 });
  }
  if (body.notes !== undefined && typeof body.notes !== "string") {
    return NextResponse.json({ error: "Invalid notes" }, { status: 400 });
  }
  if (body.quoteAmount !== undefined && (!Number.isFinite(body.quoteAmount) || body.quoteAmount <= 0)) {
    return NextResponse.json({ error: "Quote amount must be positive." }, { status: 400 });
  }
  if (body.quoteReply !== undefined && typeof body.quoteReply !== "string") {
    return NextResponse.json({ error: "Invalid quote reply." }, { status: 400 });
  }
  if (body.status === "quoted" && (body.quoteAmount === undefined || !body.quoteReply?.trim())) {
    return NextResponse.json({ error: "A quoted enquiry needs an approved amount and customer reply." }, { status: 400 });
  }

  const notes = typeof body.notes === "string" ? body.notes.slice(0, 5000) : null;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const result = await client.query(
      `UPDATE enquiries
       SET status = COALESCE($1, status),
           admin_notes = COALESCE($2, admin_notes),
           quote_amount = CASE WHEN $1 = 'quoted' THEN $3 ELSE quote_amount END,
           quote_reply = CASE WHEN $1 = 'quoted' THEN $4 ELSE quote_reply END,
           quote_token = CASE WHEN $1 = 'quoted' THEN COALESCE(quote_token, gen_random_uuid()) ELSE quote_token END,
           quote_approved_at = CASE WHEN $1 = 'quoted' THEN NOW() ELSE quote_approved_at END,
           updated_at = NOW()
       WHERE id = $5
       RETURNING id, reference, status, customer_note, admin_notes, quote_token, user_id, customer_id, customer_email`,
      [body.status ?? null, notes, body.quoteAmount ?? null, body.quoteReply?.trim().slice(0, 5000) ?? null, id],
    );

    if (result.rowCount === 0) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const row = result.rows[0];

    await client.query(
      `INSERT INTO audit_logs (actor_email, action, entity_type, entity_id, details)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        auth.context.session.user.email ?? null,
        "update_enquiry",
        "enquiry",
        id,
        JSON.stringify({ status: body.status ?? null, notes }),
      ],
    );

    await client.query("COMMIT");

    if (body.status) {
      await createNotification({
        userId: row.user_id,
        customerId: row.customer_id,
        recipientEmail: row.customer_email,
        eventType: "enquiry_status_updated",
        title: `Enquiry ${row.reference}: ${formatEnquiryStatus(row.status)}`,
        message: `Your enquiry ${row.reference} status has been updated to ${formatEnquiryStatus(row.status)}.`,
        link: row.quote_token && row.status === "quoted" ? `/quote/${row.quote_token}` : "/account",
      });
    }

    return NextResponse.json(row);
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Enquiry update failed:", error);
    return NextResponse.json({ error: "Failed to update enquiry." }, { status: 500 });
  } finally {
    client.release();
  }
}
