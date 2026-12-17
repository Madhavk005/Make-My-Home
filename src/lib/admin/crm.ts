import "server-only";

import type { PoolClient } from "pg";
import { pool } from "@/lib/db";
import { AdminError } from "@/lib/admin/api";
import { writeAuditLog } from "@/lib/admin/audit";
import {
  escapeLike,
  isLikelyEmail,
  isLikelyPhone,
  isOneOf,
  normalizePhone,
  parseIsoDate,
  type AdminPagination,
} from "@/lib/admin/core";
import { ENQUIRY_STATUSES } from "@/lib/enquiry-core";

export const ENQUIRY_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export const FOLLOWUP_CHANNELS = ["call", "whatsapp", "email", "meeting"] as const;
export const ENQUIRY_SOURCES = [
  "whatsapp_click",
  "website",
  "phone",
  "walk_in",
  "referral",
  "campaign",
  "social",
  "google",
  "other",
] as const;

export type AdminEnquiryRow = {
  id: string;
  reference: string;
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  customerEmail: string | null;
  customerLocation: string | null;
  customerNote: string | null;
  status: string;
  source: string;
  enquiryType: string;
  serviceName: string | null;
  categorySlug: string | null;
  assignedTo: string | null;
  priority: string;
  adminNotes: string | null;
  quoteAmount: number | null;
  quoteApprovedAt: string | null;
  followUpAt: string | null;
  convertedAt: string | null;
  createdAt: string;
  updatedAt: string;
  quotationId: string | null;
  quotationNumber: string | null;
  quotationStatus: string | null;
  quotationTotalPaise: number | null;
  orderCount: number;
  pendingFollowups: number;
  itemCount: number;
};

export async function listEnquiries(input: {
  search?: string | null;
  status?: string | null;
  source?: string | null;
  assignedTo?: string | null;
  priority?: string | null;
  pagination: AdminPagination;
}): Promise<{ items: AdminEnquiryRow[]; total: number }> {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (input.search) {
    params.push(`%${escapeLike(input.search)}%`);
    const idx = params.length;
    conditions.push(
      `(e.reference ILIKE $${idx} ESCAPE '\\' OR e.customer_name ILIKE $${idx} ESCAPE '\\'
        OR e.customer_phone ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(e.customer_email, '') ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(e.service_name, '') ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(e.customer_note, '') ILIKE $${idx} ESCAPE '\\')`,
    );
  }
  if (input.status) {
    params.push(input.status);
    conditions.push(`e.status = $${params.length}`);
  }
  if (input.source) {
    params.push(input.source);
    conditions.push(`e.source = $${params.length}`);
  }
  if (input.assignedTo) {
    params.push(input.assignedTo);
    conditions.push(`e.assigned_to = $${params.length}`);
  }
  if (input.priority) {
    params.push(input.priority);
    conditions.push(`e.priority = $${params.length}`);
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const countParams = [...params];
  const dataParams = [...params, input.pagination.pageSize, input.pagination.offset];

  const [rows, count] = await Promise.all([
    pool.query<Record<string, unknown>>(
      `SELECT e.id, e.reference, e.customer_id, e.customer_name, e.customer_phone,
              e.customer_email, e.customer_location, e.customer_note, e.status,
              e.source, e.enquiry_type, e.service_name, e.category_slug,
              e.assigned_to, e.priority, e.admin_notes, e.quote_amount,
              e.quote_approved_at, e.follow_up_at, e.converted_at,
              e.created_at, e.updated_at,
              q.id AS quotation_id, q.quotation_number, q.status AS quotation_status,
              qv.total_paise AS quotation_total_paise,
              (SELECT COUNT(*)::int FROM orders o WHERE o.enquiry_id = e.id) AS order_count,
              (SELECT COUNT(*)::int FROM enquiry_followups f
                WHERE f.enquiry_id = e.id AND f.status = 'pending') AS pending_followups,
              (SELECT COUNT(*)::int FROM enquiry_items ei WHERE ei.enquiry_id = e.id) AS item_count
         FROM enquiries e
         LEFT JOIN quotations q ON q.enquiry_id = e.id
         LEFT JOIN quotation_versions qv ON qv.id = q.current_version_id
         ${where}
         ORDER BY e.created_at DESC
         LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams,
    ),
    pool.query<{ total: string | number }>(
      `SELECT COUNT(*)::bigint AS total FROM enquiries e ${where}`,
      countParams,
    ),
  ]);

  return {
    total: Number(count.rows[0]?.total ?? 0),
    items: rows.rows.map((row) => ({
      id: String(row.id),
      reference: String(row.reference),
      customerId: row.customer_id ? String(row.customer_id) : null,
      customerName: String(row.customer_name),
      customerPhone: String(row.customer_phone),
      customerEmail: row.customer_email ? String(row.customer_email) : null,
      customerLocation: row.customer_location ? String(row.customer_location) : null,
      customerNote: row.customer_note ? String(row.customer_note) : null,
      status: String(row.status),
      source: String(row.source ?? "other"),
      enquiryType: String(row.enquiry_type ?? "material"),
      serviceName: row.service_name ? String(row.service_name) : null,
      categorySlug: row.category_slug ? String(row.category_slug) : null,
      assignedTo: row.assigned_to ? String(row.assigned_to) : null,
      priority: String(row.priority ?? "normal"),
      adminNotes: row.admin_notes ? String(row.admin_notes) : null,
      quoteAmount:
        row.quote_amount !== null && row.quote_amount !== undefined
          ? Number(row.quote_amount)
          : null,
      quoteApprovedAt: row.quote_approved_at
        ? new Date(row.quote_approved_at as string).toISOString()
        : null,
      followUpAt: row.follow_up_at
        ? new Date(row.follow_up_at as string).toISOString()
        : null,
      convertedAt: row.converted_at
        ? new Date(row.converted_at as string).toISOString()
        : null,
      createdAt: new Date(row.created_at as string).toISOString(),
      updatedAt: new Date(row.updated_at as string).toISOString(),
      quotationId: row.quotation_id ? String(row.quotation_id) : null,
      quotationNumber: row.quotation_number ? String(row.quotation_number) : null,
      quotationStatus: row.quotation_status ? String(row.quotation_status) : null,
      quotationTotalPaise:
        row.quotation_total_paise !== null && row.quotation_total_paise !== undefined
          ? Number(row.quotation_total_paise)
          : null,
      orderCount: Number(row.order_count ?? 0),
      pendingFollowups: Number(row.pending_followups ?? 0),
      itemCount: Number(row.item_count ?? 0),
    })),
  };
}

export async function getEnquiryCrmDetail(enquiryId: string) {
  const enq = await pool.query<Record<string, unknown>>(
    `SELECT e.*, c.status AS customer_status, c.segment AS customer_segment,
            c.tags AS customer_tags,
            q.id AS quotation_id, q.quotation_number, q.status AS quotation_status
       FROM enquiries e
       LEFT JOIN customers c ON c.id = e.customer_id
       LEFT JOIN quotations q ON q.enquiry_id = e.id
      WHERE e.id = $1
      LIMIT 1`,
    [enquiryId],
  );
  if (!enq.rowCount) return null;

  const [notes, followups, activity] = await Promise.all([
    pool.query<Record<string, unknown>>(
      `SELECT id, note, created_by, created_at
         FROM enquiry_notes
        WHERE enquiry_id = $1
        ORDER BY created_at DESC
        LIMIT 100`,
      [enquiryId],
    ),
    pool.query<Record<string, unknown>>(
      `SELECT id, due_at, channel, note, status, assigned_to, created_by,
              completed_at, created_at
         FROM enquiry_followups
        WHERE enquiry_id = $1
        ORDER BY due_at DESC
        LIMIT 100`,
      [enquiryId],
    ),
    pool.query<Record<string, unknown>>(
      `SELECT a.id, a.entity_type, a.entity_id, a.event_type, a.detail, a.created_at,
              e.reference AS enquiry_reference
         FROM crm_activity a
         LEFT JOIN enquiries e ON e.id::text = a.entity_id
        WHERE a.entity_id = $1
           OR ($2::uuid IS NOT NULL AND a.customer_id = $2)
        ORDER BY a.created_at DESC
        LIMIT 100`,
      [enquiryId, enq.rows[0].customer_id ?? null],
    ),
  ]);

  const toIso = (value: unknown) =>
    value ? new Date(value as string).toISOString() : null;
  const row = enq.rows[0];

  return {
    enquiry: {
      id: String(row.id),
      reference: String(row.reference),
      customerId: row.customer_id ? String(row.customer_id) : null,
      customerName: String(row.customer_name),
      customerPhone: String(row.customer_phone),
      customerEmail: row.customer_email ? String(row.customer_email) : null,
      customerLocation: row.customer_location ? String(row.customer_location) : null,
      customerNote: row.customer_note ? String(row.customer_note) : null,
      status: String(row.status),
      source: String(row.source ?? "other"),
      enquiryType: String(row.enquiry_type ?? "material"),
      serviceName: row.service_name ? String(row.service_name) : null,
      serviceSlug: row.service_slug ? String(row.service_slug) : null,
      categorySlug: row.category_slug ? String(row.category_slug) : null,
      propertyType: row.property_type ? String(row.property_type) : null,
      projectArea: row.project_area ? String(row.project_area) : null,
      expectedBudget: row.expected_budget ? String(row.expected_budget) : null,
      expectedTimeline: row.expected_timeline ? String(row.expected_timeline) : null,
      priority: String(row.priority ?? "normal"),
      assignedTo: row.assigned_to ? String(row.assigned_to) : null,
      adminNotes: row.admin_notes ? String(row.admin_notes) : null,
      lostReason: row.lost_reason ? String(row.lost_reason) : null,
      followUpAt: toIso(row.follow_up_at),
      convertedAt: toIso(row.converted_at),
      quoteAmount:
        row.quote_amount !== null && row.quote_amount !== undefined
          ? Number(row.quote_amount)
          : null,
      quoteApprovedAt: toIso(row.quote_approved_at),
      quoteToken: row.quote_token ? String(row.quote_token) : null,
      createdAt: new Date(row.created_at as string).toISOString(),
      updatedAt: new Date(row.updated_at as string).toISOString(),
      customerStatus: row.customer_status ? String(row.customer_status) : null,
      customerSegment: row.customer_segment ? String(row.customer_segment) : null,
      customerTags: Array.isArray(row.customer_tags) ? (row.customer_tags as string[]) : [],
      quotationId: row.quotation_id ? String(row.quotation_id) : null,
      quotationNumber: row.quotation_number ? String(row.quotation_number) : null,
      quotationStatus: row.quotation_status ? String(row.quotation_status) : null,
    },
    notes: notes.rows.map((item) => ({
      id: String(item.id),
      note: String(item.note),
      createdBy: item.created_by ? String(item.created_by) : null,
      createdAt: new Date(item.created_at as string).toISOString(),
    })),
    followups: followups.rows.map((item) => ({
      id: String(item.id),
      dueAt: new Date(item.due_at as string).toISOString(),
      channel: String(item.channel),
      note: String(item.note),
      status: String(item.status),
      assignedTo: item.assigned_to ? String(item.assigned_to) : null,
      createdBy: item.created_by ? String(item.created_by) : null,
      completedAt: toIso(item.completed_at),
      createdAt: new Date(item.created_at as string).toISOString(),
    })),
    activity: activity.rows.map((item) => ({
      id: String(item.id),
      entityType: String(item.entity_type),
      entityId: item.entity_id ? String(item.entity_id) : null,
      eventType: String(item.event_type),
      detail: (item.detail ?? {}) as Record<string, unknown>,
      createdAt: new Date(item.created_at as string).toISOString(),
    })),
  };
}

type EnquiryInput = {
  customerName?: unknown;
  customerPhone?: unknown;
  customerEmail?: unknown;
  customerLocation?: unknown;
  customerNote?: unknown;
  enquiryType?: unknown;
  source?: unknown;
  serviceName?: unknown;
  serviceSlug?: unknown;
  categorySlug?: unknown;
  propertyType?: unknown;
  projectArea?: unknown;
  expectedBudget?: unknown;
  expectedTimeline?: unknown;
  priority?: unknown;
  assignedTo?: unknown;
  adminNotes?: unknown;
  items?: unknown;
};

function optionalText(value: unknown, max = 300): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
}

export async function createEnquiry(input: EnquiryInput, actorEmail: string) {
  if (typeof input.customerName !== "string" || input.customerName.trim().length < 2) {
    throw new AdminError("Customer name is required.", 400);
  }
  if (typeof input.customerPhone !== "string") {
    throw new AdminError("Customer phone is required.", 400);
  }
  const phone = normalizePhone(input.customerPhone);
  if (!isLikelyPhone(phone)) throw new AdminError("Enter a valid phone number.", 400);

  const email = optionalText(input.customerEmail, 200)?.toLowerCase() ?? null;
  if (email && !isLikelyEmail(email)) throw new AdminError("Enter a valid email address.", 400);

  const priority = isOneOf(input.priority, ENQUIRY_PRIORITIES) ? input.priority : "normal";
  const source = isOneOf(input.source, ENQUIRY_SOURCES) ? input.source : "website";
  const enquiryType =
    typeof input.enquiryType === "string" && input.enquiryType.trim()
      ? input.enquiryType.trim().slice(0, 30)
      : "material";

  const items = Array.isArray(input.items)
    ? input.items
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
        .slice(0, 50)
    : [];

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const name = input.customerName.trim().slice(0, 120);
    const location = optionalText(input.customerLocation, 300);

    const customer = await client.query<{ id: string }>(
      `INSERT INTO customers (name, phone, email, location, status, created_by)
       VALUES ($1, $2, $3, $4, 'prospect', $5)
       ON CONFLICT (phone) DO UPDATE
         SET name = EXCLUDED.name,
             email = COALESCE(EXCLUDED.email, customers.email),
             location = COALESCE(EXCLUDED.location, customers.location),
             updated_at = NOW()
       RETURNING id`,
      [name, phone, email, location, actorEmail],
    );
    const customerId = customer.rows[0].id;

    const userMatch = email
      ? await client.query<{ id: string }>(
          `SELECT id FROM "user" WHERE LOWER(email) = LOWER($1) LIMIT 1`,
          [email],
        )
      : { rows: [] as Array<{ id: string }> };

    const inserted = await client.query<{ id: string; reference: string }>(
      `INSERT INTO enquiries (
         customer_id, user_id, customer_name, customer_phone, customer_email,
         customer_location, customer_note, status, source, enquiry_type,
         service_name, service_slug, category_slug, property_type, project_area,
         expected_budget, expected_timeline, priority, assigned_to, admin_notes
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'submitted', $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
       RETURNING id, reference`,
      [
        customerId,
        userMatch.rows[0]?.id ?? null,
        name,
        phone,
        email,
        location,
        optionalText(input.customerNote, 4000),
        source,
        enquiryType,
        optionalText(input.serviceName, 200),
        optionalText(input.serviceSlug, 200),
        optionalText(input.categorySlug, 200),
        optionalText(input.propertyType, 60),
        optionalText(input.projectArea, 80),
        optionalText(input.expectedBudget, 80),
        optionalText(input.expectedTimeline, 80),
        priority,
        optionalText(input.assignedTo, 200),
        optionalText(input.adminNotes, 4000),
      ],
    );
    const enquiryId = inserted.rows[0].id;

    for (const item of items) {
      const productName = optionalText(item.productName, 300);
      const quantity = Number(item.quantity ?? 1);
      if (!productName || !Number.isFinite(quantity) || quantity <= 0) continue;
      await client.query(
        `INSERT INTO enquiry_items (
           enquiry_id, product_name, brand, sku, variant_label, quantity, unit, notes
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          enquiryId,
          productName,
          optionalText(item.brand, 160),
          optionalText(item.sku, 80),
          optionalText(item.variantLabel, 120),
          quantity,
          optionalText(item.unit, 40) ?? "piece",
          optionalText(item.notes, 500),
        ],
      );
    }

    await writeAuditLog(
      {
        actorEmail,
        action: "create_enquiry",
        entityType: "enquiry",
        entityId: enquiryId,
        details: { reference: inserted.rows[0].reference, source, priority },
      },
      client,
    );
    await client.query(
      `INSERT INTO crm_activity (customer_id, entity_type, entity_id, event_type, detail)
       VALUES ($1, 'enquiry', $2, 'enquiry_created', $3::jsonb)`,
      [customerId, enquiryId, JSON.stringify({ reference: inserted.rows[0].reference, by: actorEmail })],
    );
    await client.query("COMMIT");
    return { id: enquiryId, reference: inserted.rows[0].reference };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function updateEnquiryCrm(
  enquiryId: string,
  input: {
    status?: unknown;
    priority?: unknown;
    assignedTo?: unknown;
    followUpAt?: unknown;
    lostReason?: unknown;
    adminNotes?: unknown;
    source?: unknown;
  },
  actorEmail: string,
) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const currentRes = await client.query<{
      id: string;
      reference: string;
      status: string;
      customer_id: string | null;
      priority: string;
      assigned_to: string | null;
      follow_up_at: string | null;
      source: string;
    }>(
      `SELECT id, reference, status, customer_id, priority, assigned_to,
              follow_up_at, source
         FROM enquiries WHERE id = $1 FOR UPDATE`,
      [enquiryId],
    );
    if (!currentRes.rowCount) throw new AdminError("Enquiry not found.", 404, "NOT_FOUND");
    const current = currentRes.rows[0];

    const next = {
      status: current.status,
      priority: current.priority,
      assignedTo: current.assigned_to,
      followUpAt: current.follow_up_at,
      lostReason: null as string | null,
      adminNotes: null as string | null,
      source: current.source,
    };
    const updates: Record<string, unknown> = {};
    const sets: string[] = [];
    const params: unknown[] = [enquiryId];

    if (input.status !== undefined) {
      if (!isOneOf(input.status, ENQUIRY_STATUSES)) {
        throw new AdminError("Invalid enquiry status.", 400);
      }
      next.status = input.status;
      params.push(input.status);
      sets.push(`status = $${params.length}`);
      updates.status = input.status;
    }
    if (input.priority !== undefined) {
      if (!isOneOf(input.priority, ENQUIRY_PRIORITIES)) {
        throw new AdminError("Invalid enquiry priority.", 400);
      }
      next.priority = input.priority;
      params.push(input.priority);
      sets.push(`priority = $${params.length}`);
      updates.priority = input.priority;
    }
    if (input.assignedTo !== undefined) {
      const assigned = optionalText(input.assignedTo, 200);
      params.push(assigned);
      sets.push(`assigned_to = $${params.length}`);
      updates.assignedTo = assigned;
    }
    if (input.source !== undefined) {
      if (!isOneOf(input.source, ENQUIRY_SOURCES)) {
        throw new AdminError("Invalid enquiry source.", 400);
      }
      params.push(input.source);
      sets.push(`source = $${params.length}`);
      updates.source = input.source;
    }
    if (input.followUpAt !== undefined) {
      const parsed = input.followUpAt === null || input.followUpAt === ""
        ? null
        : parseIsoDate(input.followUpAt);
      if (input.followUpAt && !parsed) throw new AdminError("Invalid follow-up date.", 400);
      params.push(parsed);
      sets.push(`follow_up_at = $${params.length}`);
      updates.followUpAt = parsed;
    }
    if (input.lostReason !== undefined) {
      const value = optionalText(input.lostReason, 1000);
      params.push(value);
      sets.push(`lost_reason = $${params.length}`);
      updates.lostReason = value;
    }
    if (input.adminNotes !== undefined) {
      const value = optionalText(input.adminNotes, 8000);
      params.push(value);
      sets.push(`admin_notes = $${params.length}`);
      updates.adminNotes = value;
    }
    if (input.status === "converted" && current.status !== "converted") {
      sets.push(`converted_at = NOW()`);
    }
    if (sets.length === 0) {
      await client.query("ROLLBACK");
      return { id: enquiryId };
    }
    sets.push(`updated_at = NOW()`);
    await client.query(`UPDATE enquiries SET ${sets.join(", ")} WHERE id = $1`, params);

    await writeAuditLog(
      {
        actorEmail,
        action: "update_enquiry",
        entityType: "enquiry",
        entityId: enquiryId,
        details: { reference: current.reference, ...updates },
      },
      client,
    );
    await client.query(
      `INSERT INTO crm_activity (customer_id, entity_type, entity_id, event_type, detail)
       VALUES ($1, 'enquiry', $2, 'enquiry_updated', $3::jsonb)`,
      [current.customer_id, enquiryId, JSON.stringify({ by: actorEmail, ...updates })],
    );
    await client.query("COMMIT");
    return { id: enquiryId };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function assertEnquiryExists(client: PoolClient, enquiryId: string) {
  const res = await client.query<{ customer_id: string | null }>(
    `SELECT customer_id FROM enquiries WHERE id = $1 LIMIT 1`,
    [enquiryId],
  );
  if (!res.rowCount) throw new AdminError("Enquiry not found.", 404, "NOT_FOUND");
  return res.rows[0];
}

export async function addEnquiryNote(input: {
  enquiryId: string;
  note: string;
  actorEmail: string;
}) {
  const note = input.note.trim();
  if (!note || note.length > 4000) {
    throw new AdminError("Note must be between 1 and 4000 characters.", 400);
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const enquiry = await assertEnquiryExists(client, input.enquiryId);
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO enquiry_notes (enquiry_id, note, created_by)
       VALUES ($1, $2, $3) RETURNING id`,
      [input.enquiryId, note, input.actorEmail],
    );
    await client.query(
      `INSERT INTO crm_activity (customer_id, entity_type, entity_id, event_type, detail)
       VALUES ($1, 'enquiry', $2, 'note', $3::jsonb)`,
      [enquiry.customer_id, input.enquiryId, JSON.stringify({ note, by: input.actorEmail })],
    );
    await writeAuditLog(
      {
        actorEmail: input.actorEmail,
        action: "add_enquiry_note",
        entityType: "enquiry",
        entityId: input.enquiryId,
        details: { length: note.length },
      },
      client,
    );
    await client.query("COMMIT");
    return { id: inserted.rows[0].id };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function addFollowup(input: {
  enquiryId: string;
  dueAt: string;
  channel?: string;
  note: string;
  assignedTo?: string | null;
  actorEmail: string;
}) {
  const dueAt = parseIsoDate(input.dueAt);
  if (!dueAt) throw new AdminError("A valid follow-up date and time is required.", 400);
  const note = input.note.trim();
  if (!note || note.length > 2000) {
    throw new AdminError("Follow-up note must be between 1 and 2000 characters.", 400);
  }
  const channel = input.channel && isOneOf(input.channel, FOLLOWUP_CHANNELS)
    ? input.channel
    : "call";
  const assignedTo = input.assignedTo?.trim() || null;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const enquiry = await assertEnquiryExists(client, input.enquiryId);
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO enquiry_followups (
         enquiry_id, due_at, channel, note, assigned_to, created_by
       )
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id`,
      [input.enquiryId, dueAt, channel, note, assignedTo, input.actorEmail],
    );
    await client.query(
      `UPDATE enquiries
          SET follow_up_at = CASE
                WHEN follow_up_at IS NULL OR $2::timestamptz < follow_up_at THEN $2::timestamptz
                ELSE follow_up_at
              END,
              updated_at = NOW()
        WHERE id = $1`,
      [input.enquiryId, dueAt],
    );
    await client.query(
      `INSERT INTO crm_activity (customer_id, entity_type, entity_id, event_type, detail)
       VALUES ($1, 'enquiry', $2, 'followup_scheduled', $3::jsonb)`,
      [
        enquiry.customer_id,
        input.enquiryId,
        JSON.stringify({ followupId: inserted.rows[0].id, dueAt, channel, by: input.actorEmail }),
      ],
    );
    await writeAuditLog(
      {
        actorEmail: input.actorEmail,
        action: "schedule_followup",
        entityType: "enquiry",
        entityId: input.enquiryId,
        details: { followupId: inserted.rows[0].id, dueAt, channel },
      },
      client,
    );
    await client.query("COMMIT");
    return { id: inserted.rows[0].id };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function completeFollowup(input: {
  followupId: string;
  actorEmail: string;
  outcome?: string | null;
}) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const found = await client.query<{ id: string; enquiry_id: string; status: string }>(
      `SELECT id, enquiry_id, status FROM enquiry_followups WHERE id = $1 FOR UPDATE`,
      [input.followupId],
    );
    if (!found.rowCount) throw new AdminError("Follow-up not found.", 404, "NOT_FOUND");
    if (found.rows[0].status === "completed") {
      await client.query("ROLLBACK");
      return { id: input.followupId };
    }
    await client.query(
      `UPDATE enquiry_followups
          SET status = 'completed', completed_at = NOW(),
              note = CASE WHEN $2::text IS NOT NULL AND $2 <> '' THEN note || E'\nOutcome: ' || $2 ELSE note END
        WHERE id = $1`,
      [input.followupId, input.outcome?.trim().slice(0, 1500) || null],
    );
    const next = await client.query<{ due_at: string }>(
      `SELECT due_at FROM enquiry_followups
        WHERE enquiry_id = $1 AND status = 'pending'
        ORDER BY due_at ASC LIMIT 1`,
      [found.rows[0].enquiry_id],
    );
    await client.query(
      `UPDATE enquiries SET follow_up_at = $2, updated_at = NOW() WHERE id = $1`,
      [found.rows[0].enquiry_id, next.rows[0]?.due_at ?? null],
    );
    await writeAuditLog(
      {
        actorEmail: input.actorEmail,
        action: "complete_followup",
        entityType: "enquiry",
        entityId: found.rows[0].enquiry_id,
        details: { followupId: input.followupId, outcome: input.outcome ?? null },
      },
      client,
    );
    await client.query("COMMIT");
    return { id: input.followupId };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
