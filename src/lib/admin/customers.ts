import "server-only";

import { pool } from "@/lib/db";
import { writeAuditLog } from "@/lib/admin/audit";
import { AdminError } from "@/lib/admin/api";
import {
  escapeLike,
  isLikelyEmail,
  isLikelyPhone,
  normalizePhone,
  type AdminPagination,
} from "@/lib/admin/core";

export const CUSTOMER_STATUSES = ["active", "prospect", "inactive", "blocked"] as const;
export const CUSTOMER_SEGMENTS = [
  "individual",
  "contractor",
  "builder",
  "architect",
  "business",
  "vip",
] as const;

export type AdminCustomerRow = {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  location: string | null;
  status: string;
  segment: string | null;
  tags: string[];
  notes: string | null;
  defaultPropertyType: string | null;
  phoneVerified: boolean;
  userId: string | null;
  createdAt: string;
  updatedAt: string;
  enquiryCount: number;
  orderCount: number;
  projectCount: number;
  paidPaise: number;
};

export async function listCustomers(input: {
  search?: string | null;
  status?: string | null;
  segment?: string | null;
  pagination: AdminPagination;
}): Promise<{ items: AdminCustomerRow[]; total: number }> {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (input.search) {
    params.push(`%${escapeLike(input.search)}%`);
    const idx = params.length;
    conditions.push(
      `(c.name ILIKE $${idx} ESCAPE '\\' OR c.phone ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(c.email, '') ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(c.location, '') ILIKE $${idx} ESCAPE '\\')`,
    );
  }
  if (input.status) {
    params.push(input.status);
    conditions.push(`c.status = $${params.length}`);
  }
  if (input.segment) {
    params.push(input.segment);
    conditions.push(`c.segment = $${params.length}`);
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const countParams = [...params];
  const dataParams = [...params, input.pagination.pageSize, input.pagination.offset];

  const [rows, count] = await Promise.all([
    pool.query<Record<string, unknown>>(
      `SELECT c.id, c.name, c.phone, c.email, c.location, c.status,
              c.segment, c.tags, c.notes, c.default_property_type,
              c.phone_verified, c.user_id, c.created_at, c.updated_at,
              (SELECT COUNT(*)::int FROM enquiries e WHERE e.customer_id = c.id) AS enquiry_count,
              (SELECT COUNT(*)::int FROM orders o WHERE o.customer_id = c.id) AS order_count,
              (SELECT COUNT(*)::int FROM projects p WHERE p.customer_id = c.id) AS project_count,
              (SELECT COALESCE(SUM(p.amount_paise), 0)::bigint
                 FROM payments p
                 JOIN orders o ON o.id = p.order_id
                WHERE o.customer_id = c.id AND p.status IN ('paid', 'refunded')) AS paid_paise
         FROM customers c
         ${where}
         ORDER BY c.created_at DESC
         LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams,
    ),
    pool.query<{ total: string | number }>(
      `SELECT COUNT(*)::bigint AS total FROM customers c ${where}`,
      countParams,
    ),
  ]);

  return {
    total: Number(count.rows[0]?.total ?? 0),
    items: rows.rows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      phone: String(row.phone),
      email: row.email ? String(row.email) : null,
      location: row.location ? String(row.location) : null,
      status: String(row.status ?? "active"),
      segment: row.segment ? String(row.segment) : null,
      tags: Array.isArray(row.tags) ? (row.tags as string[]) : [],
      notes: row.notes ? String(row.notes) : null,
      defaultPropertyType: row.default_property_type
        ? String(row.default_property_type)
        : null,
      phoneVerified: Boolean(row.phone_verified),
      userId: row.user_id ? String(row.user_id) : null,
      createdAt: new Date(row.created_at as string).toISOString(),
      updatedAt: new Date(row.updated_at as string).toISOString(),
      enquiryCount: Number(row.enquiry_count ?? 0),
      orderCount: Number(row.order_count ?? 0),
      projectCount: Number(row.project_count ?? 0),
      paidPaise: Number(row.paid_paise ?? 0),
    })),
  };
}

export async function getCustomerDetail(customerId: string) {
  const customerRes = await pool.query<Record<string, unknown>>(
    `SELECT c.*, u.email AS account_email, u.name AS account_name
       FROM customers c
       LEFT JOIN "user" u ON u.id = c.user_id
      WHERE c.id = $1
      LIMIT 1`,
    [customerId],
  );
  if (!customerRes.rowCount) return null;
  const c = customerRes.rows[0];

  const [enquiries, quotations, orders, payments, projects, documents, activity, followups] =
    await Promise.all([
      pool.query<Record<string, unknown>>(
        `SELECT e.id, e.reference, e.status, e.source, e.enquiry_type, e.service_name,
                e.customer_note, e.created_at, e.quote_amount,
                q.status AS quotation_status, q.quotation_number
           FROM enquiries e
           LEFT JOIN quotations q ON q.enquiry_id = e.id
          WHERE e.customer_id = $1
          ORDER BY e.created_at DESC
          LIMIT 100`,
        [customerId],
      ),
      pool.query<Record<string, unknown>>(
        `SELECT q.id, q.quotation_number, q.enquiry_id, q.status, q.valid_until,
                q.customer_decision, qc.total_paise, qc.version_number
           FROM quotations q
           JOIN enquiries e ON e.id = q.enquiry_id
           LEFT JOIN quotation_versions qc ON qc.id = q.current_version_id
          WHERE e.customer_id = $1
          ORDER BY q.created_at DESC
          LIMIT 100`,
        [customerId],
      ),
      pool.query<Record<string, unknown>>(
        `SELECT o.id, o.reference, o.amount, o.status, o.created_at,
                pr.id AS project_id, pr.project_code, pr.status AS project_status
           FROM orders o
           LEFT JOIN projects pr ON pr.order_id = o.id
          WHERE o.customer_id = $1
          ORDER BY o.created_at DESC
          LIMIT 100`,
        [customerId],
      ),
      pool.query<Record<string, unknown>>(
        `SELECT p.id, p.amount_paise, p.status, p.method, p.utr, p.created_at,
                p.confirmed_at, p.reconciliation_status, o.reference AS order_reference,
                e.reference AS enquiry_reference
           FROM payments p
           JOIN orders o ON o.id = p.order_id
           LEFT JOIN enquiries e ON e.id = o.enquiry_id
          WHERE o.customer_id = $1
          ORDER BY p.created_at DESC
          LIMIT 100`,
        [customerId],
      ),
      pool.query<Record<string, unknown>>(
        `SELECT id, project_code, title, status, start_date, estimated_end_date,
                actual_end_date, progress_percent, budget_paise, updated_at
           FROM projects
          WHERE customer_id = $1
          ORDER BY updated_at DESC
          LIMIT 100`,
        [customerId],
      ),
      pool.query<Record<string, unknown>>(
        `SELECT id, entity_type, document_type, title, file_name, mime_type, size_bytes,
                notes, uploaded_by, created_at
           FROM admin_documents
          WHERE entity_type = 'customer' AND entity_id = $1
          ORDER BY created_at DESC
          LIMIT 100`,
        [customerId],
      ),
      pool.query<Record<string, unknown>>(
        `SELECT id, entity_type, entity_id, event_type, detail, created_at
           FROM crm_activity
          WHERE customer_id = $1
          ORDER BY created_at DESC
          LIMIT 100`,
        [customerId],
      ),
      pool.query<Record<string, unknown>>(
        `SELECT f.id, f.enquiry_id, f.due_at, f.channel, f.note, f.status,
                f.assigned_to, f.completed_at, f.created_at, e.reference AS enquiry_reference
           FROM enquiry_followups f
           JOIN enquiries e ON e.id = f.enquiry_id
          WHERE e.customer_id = $1
          ORDER BY f.due_at DESC
          LIMIT 50`,
        [customerId],
      ),
    ]);

  const toIso = (value: unknown) =>
    value ? new Date(value as string).toISOString() : null;

  return {
    customer: {
      id: String(c.id),
      name: String(c.name),
      phone: String(c.phone),
      email: c.email ? String(c.email) : null,
      location: c.location ? String(c.location) : null,
      status: String(c.status ?? "active"),
      segment: c.segment ? String(c.segment) : null,
      tags: Array.isArray(c.tags) ? (c.tags as string[]) : [],
      notes: c.notes ? String(c.notes) : null,
      defaultPropertyType: c.default_property_type
        ? String(c.default_property_type)
        : null,
      phoneVerified: Boolean(c.phone_verified),
      userId: c.user_id ? String(c.user_id) : null,
      accountEmail: c.account_email ? String(c.account_email) : null,
      accountName: c.account_name ? String(c.account_name) : null,
      createdAt: new Date(c.created_at as string).toISOString(),
      updatedAt: new Date(c.updated_at as string).toISOString(),
    },
    enquiries: enquiries.rows.map((row) => ({
      id: String(row.id),
      reference: String(row.reference),
      status: String(row.status),
      source: String(row.source ?? ""),
      enquiryType: String(row.enquiry_type ?? "material"),
      serviceName: row.service_name ? String(row.service_name) : null,
      customerNote: row.customer_note ? String(row.customer_note) : null,
      createdAt: new Date(row.created_at as string).toISOString(),
      quoteAmount: row.quote_amount !== null && row.quote_amount !== undefined
        ? Number(row.quote_amount)
        : null,
      quotationStatus: row.quotation_status ? String(row.quotation_status) : null,
      quotationNumber: row.quotation_number ? String(row.quotation_number) : null,
    })),
    quotations: quotations.rows.map((row) => ({
      id: String(row.id),
      quotationNumber: String(row.quotation_number),
      enquiryId: String(row.enquiry_id),
      status: String(row.status),
      validUntil: row.valid_until ? String(row.valid_until).slice(0, 10) : null,
      customerDecision: row.customer_decision ? String(row.customer_decision) : null,
      totalPaise: Number(row.total_paise ?? 0),
      versionNumber: Number(row.version_number ?? 0),
    })),
    orders: orders.rows.map((row) => ({
      id: String(row.id),
      reference: String(row.reference),
      amount: Number(row.amount),
      status: String(row.status),
      createdAt: new Date(row.created_at as string).toISOString(),
      projectId: row.project_id ? String(row.project_id) : null,
      projectCode: row.project_code ? String(row.project_code) : null,
      projectStatus: row.project_status ? String(row.project_status) : null,
    })),
    payments: payments.rows.map((row) => ({
      id: String(row.id),
      amountPaise: Number(row.amount_paise),
      status: String(row.status),
      method: row.method ? String(row.method) : null,
      utr: row.utr ? String(row.utr) : null,
      createdAt: new Date(row.created_at as string).toISOString(),
      confirmedAt: toIso(row.confirmed_at),
      reconciliationStatus: String(row.reconciliation_status ?? "unreconciled"),
      orderReference: String(row.order_reference),
      enquiryReference: row.enquiry_reference ? String(row.enquiry_reference) : null,
    })),
    projects: projects.rows.map((row) => ({
      id: String(row.id),
      projectCode: String(row.project_code),
      title: String(row.title),
      status: String(row.status),
      startDate: row.start_date ? String(row.start_date).slice(0, 10) : null,
      estimatedEndDate: row.estimated_end_date
        ? String(row.estimated_end_date).slice(0, 10)
        : null,
      actualEndDate: row.actual_end_date ? String(row.actual_end_date).slice(0, 10) : null,
      progressPercent: Number(row.progress_percent ?? 0),
      budgetPaise: Number(row.budget_paise ?? 0),
      updatedAt: new Date(row.updated_at as string).toISOString(),
    })),
    documents: documents.rows.map((row) => ({
      id: String(row.id),
      entityType: String(row.entity_type),
      documentType: String(row.document_type),
      title: String(row.title),
      fileName: String(row.file_name),
      mimeType: String(row.mime_type),
      sizeBytes: Number(row.size_bytes),
      notes: row.notes ? String(row.notes) : null,
      uploadedBy: row.uploaded_by ? String(row.uploaded_by) : null,
      createdAt: new Date(row.created_at as string).toISOString(),
    })),
    activity: activity.rows.map((row) => ({
      id: String(row.id),
      entityType: String(row.entity_type),
      entityId: row.entity_id ? String(row.entity_id) : null,
      eventType: String(row.event_type),
      detail: (row.detail ?? {}) as Record<string, unknown>,
      createdAt: new Date(row.created_at as string).toISOString(),
    })),
    followups: followups.rows.map((row) => ({
      id: String(row.id),
      enquiryId: String(row.enquiry_id),
      enquiryReference: String(row.enquiry_reference),
      dueAt: new Date(row.due_at as string).toISOString(),
      channel: String(row.channel),
      note: String(row.note),
      status: String(row.status),
      assignedTo: row.assigned_to ? String(row.assigned_to) : null,
      completedAt: toIso(row.completed_at),
      createdAt: new Date(row.created_at as string).toISOString(),
    })),
  };
}

type CustomerInput = {
  name?: unknown;
  phone?: unknown;
  email?: unknown;
  location?: unknown;
  status?: unknown;
  segment?: unknown;
  tags?: unknown;
  notes?: unknown;
  defaultPropertyType?: unknown;
};

function parseTags(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, 20);
  }
  if (typeof value === "string") {
    return value
      .split(",")
      .map((tag) => tag.trim())
      .filter(Boolean)
      .slice(0, 20);
  }
  return [];
}

function validateCustomerFields(input: CustomerInput, partial = false) {
  const result: Record<string, unknown> = {};

  if (input.name !== undefined || !partial) {
    if (typeof input.name !== "string" || input.name.trim().length < 2 || input.name.trim().length > 120) {
      throw new AdminError("Customer name must be between 2 and 120 characters.", 400);
    }
    result.name = input.name.trim();
  }
  if (input.phone !== undefined || !partial) {
    if (typeof input.phone !== "string") throw new AdminError("Phone number is required.", 400);
    const phone = normalizePhone(input.phone);
    if (!isLikelyPhone(phone)) {
      throw new AdminError("Enter a valid phone number with 10–15 digits.", 400);
    }
    result.phone = phone;
  }
  if (input.email !== undefined) {
    if (input.email === null || input.email === "") {
      result.email = null;
    } else if (typeof input.email !== "string" || !isLikelyEmail(input.email.trim())) {
      throw new AdminError("Enter a valid email address.", 400);
    } else {
      result.email = input.email.trim().toLowerCase();
    }
  }
  if (input.location !== undefined) {
    result.location = typeof input.location === "string" && input.location.trim()
      ? input.location.trim().slice(0, 300)
      : null;
  }
  if (input.status !== undefined) {
    if (!CUSTOMER_STATUSES.includes(input.status as (typeof CUSTOMER_STATUSES)[number])) {
      throw new AdminError("Invalid customer status.", 400);
    }
    result.status = input.status;
  }
  if (input.segment !== undefined) {
    if (input.segment === null || input.segment === "") {
      result.segment = null;
    } else if (!CUSTOMER_SEGMENTS.includes(input.segment as (typeof CUSTOMER_SEGMENTS)[number])) {
      throw new AdminError("Invalid customer segment.", 400);
    } else {
      result.segment = input.segment;
    }
  }
  if (input.tags !== undefined) result.tags = parseTags(input.tags);
  if (input.notes !== undefined) {
    result.notes = typeof input.notes === "string" && input.notes.trim()
      ? input.notes.trim().slice(0, 4000)
      : null;
  }
  if (input.defaultPropertyType !== undefined) {
    result.defaultPropertyType = typeof input.defaultPropertyType === "string" && input.defaultPropertyType.trim()
      ? input.defaultPropertyType.trim().slice(0, 60)
      : null;
  }
  return result;
}

export async function createCustomer(input: CustomerInput, actorEmail: string) {
  const values = validateCustomerFields(input);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existing = await client.query(`SELECT id FROM customers WHERE phone = $1 LIMIT 1`, [
      values.phone,
    ]);
    if (existing.rowCount) {
      throw new AdminError("A customer with this phone number already exists.", 409, "DUPLICATE_PHONE");
    }
    const linkedUser = values.email
      ? await client.query<{ id: string }>(
          `SELECT id FROM "user" WHERE LOWER(email) = LOWER($1) LIMIT 1`,
          [values.email],
        )
      : { rows: [] as Array<{ id: string }> };

    const inserted = await client.query<{ id: string }>(
      `INSERT INTO customers (
         name, phone, email, location, status, segment, tags, notes,
         default_property_type, user_id, created_by
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING id`,
      [
        values.name,
        values.phone,
        values.email ?? null,
        values.location ?? null,
        values.status ?? "active",
        values.segment ?? null,
        values.tags ?? [],
        values.notes ?? null,
        values.defaultPropertyType ?? null,
        linkedUser.rows[0]?.id ?? null,
        actorEmail,
      ],
    );
    const id = inserted.rows[0].id;
    await writeAuditLog(
      {
        actorEmail,
        action: "create_customer",
        entityType: "customer",
        entityId: id,
        details: { name: values.name, phone: values.phone },
      },
      client,
    );
    await client.query(
      `INSERT INTO crm_activity (customer_id, entity_type, entity_id, event_type, detail)
       VALUES ($1, 'customer', $1, 'customer_created', $2::jsonb)`,
      [id, JSON.stringify({ by: actorEmail })],
    );
    await client.query("COMMIT");
    return { id };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function updateCustomer(
  customerId: string,
  input: CustomerInput,
  actorEmail: string,
) {
  const values = validateCustomerFields(input, true);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const currentRes = await client.query<Record<string, unknown>>(
      `SELECT * FROM customers WHERE id = $1 FOR UPDATE`,
      [customerId],
    );
    if (!currentRes.rowCount) throw new AdminError("Customer not found.", 404, "NOT_FOUND");
    const current = currentRes.rows[0];

    if (values.phone && values.phone !== current.phone) {
      const duplicate = await client.query(
        `SELECT id FROM customers WHERE phone = $1 AND id <> $2 LIMIT 1`,
        [values.phone, customerId],
      );
      if (duplicate.rowCount) {
        throw new AdminError("Another customer already uses this phone number.", 409, "DUPLICATE_PHONE");
      }
    }

    const next = {
      name: values.name ?? current.name,
      phone: values.phone ?? current.phone,
      email: values.email !== undefined ? values.email : current.email,
      location: values.location !== undefined ? values.location : current.location,
      status: values.status ?? current.status,
      segment: values.segment !== undefined ? values.segment : current.segment,
      tags: values.tags ?? current.tags,
      notes: values.notes !== undefined ? values.notes : current.notes,
      defaultPropertyType:
        values.defaultPropertyType !== undefined
          ? values.defaultPropertyType
          : current.default_property_type,
    };

    await client.query(
      `UPDATE customers
          SET name = $2, phone = $3, email = $4, location = $5, status = $6,
              segment = $7, tags = $8, notes = $9, default_property_type = $10,
              updated_at = NOW()
        WHERE id = $1`,
      [
        customerId,
        next.name,
        next.phone,
        next.email,
        next.location,
        next.status,
        next.segment,
        next.tags,
        next.notes,
        next.defaultPropertyType,
      ],
    );
    await writeAuditLog(
      {
        actorEmail,
        action: "update_customer",
        entityType: "customer",
        entityId: customerId,
        details: { changedFields: Object.keys(values) },
      },
      client,
    );
    await client.query(
      `INSERT INTO crm_activity (customer_id, entity_type, entity_id, event_type, detail)
       VALUES ($1, 'customer', $1, 'customer_updated', $2::jsonb)`,
      [customerId, JSON.stringify({ by: actorEmail, changedFields: Object.keys(values) })],
    );
    await client.query("COMMIT");
    return { id: customerId };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function addCustomerNote(input: {
  customerId: string;
  note: string;
  actorEmail: string;
}) {
  const note = input.note.trim();
  if (!note || note.length > 4000) {
    throw new AdminError("Note must be between 1 and 4000 characters.", 400);
  }
  const exists = await pool.query(`SELECT 1 FROM customers WHERE id = $1`, [input.customerId]);
  if (!exists.rowCount) throw new AdminError("Customer not found.", 404, "NOT_FOUND");
  await pool.query(
    `INSERT INTO crm_activity (customer_id, entity_type, entity_id, event_type, detail)
     VALUES ($1, 'customer', $1, 'note', $2::jsonb)`,
    [input.customerId, JSON.stringify({ note, by: input.actorEmail })],
  );
  await writeAuditLog({
    actorEmail: input.actorEmail,
    action: "add_customer_note",
    entityType: "customer",
    entityId: input.customerId,
    details: { length: note.length },
  });
}
