import "server-only";

import { pool } from "@/lib/db";
import { AdminError } from "@/lib/admin/api";
import { writeAuditLog } from "@/lib/admin/audit";
import {
  calculatePurchaseOrderTotals,
  escapeLike,
  isOneOf,
  isUuid,
  parseDateOnly,
  requireInteger,
  requireString,
  type AdminPagination,
} from "@/lib/admin/core";

export const VENDOR_STATUSES = ["active", "inactive", "blacklisted"] as const;
export const PURCHASE_ORDER_STATUSES = [
  "draft",
  "sent",
  "approved",
  "partially_received",
  "received",
  "cancelled",
] as const;
export const VENDOR_BILL_STATUSES = ["pending", "approved", "paid", "disputed", "cancelled"] as const;
export const VENDOR_QUOTE_STATUSES = ["received", "selected", "rejected", "expired"] as const;

type Paginated<T> = { items: T[]; total: number };

async function pagedQuery<T>(
  baseSelect: string,
  countSelect: string,
  where: string,
  params: unknown[],
  pagination: AdminPagination,
  map: (row: Record<string, unknown>) => T,
  orderBy = "created_at DESC",
): Promise<Paginated<T>> {
  const dataParams = [...params, pagination.pageSize, pagination.offset];
  const [rows, count] = await Promise.all([
    pool.query<Record<string, unknown>>(
      `${baseSelect} ${where} ORDER BY ${orderBy} LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams,
    ),
    pool.query<{ total: string | number }>(`${countSelect} ${where}`, params),
  ]);
  return {
    total: Number(count.rows[0]?.total ?? 0),
    items: rows.rows.map(map),
  };
}

export type VendorRow = {
  id: string;
  vendorCode: string | null;
  name: string;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  gstin: string | null;
  address: string | null;
  category: string | null;
  status: string;
  rating: number | null;
  notes: string | null;
  createdAt: string;
  purchaseOrderCount: number;
  totalSpendPaise: number;
  outstandingBillPaise: number;
};

export async function listVendors(input: {
  search?: string | null;
  status?: string | null;
  pagination: AdminPagination;
}): Promise<Paginated<VendorRow>> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (input.search) {
    params.push(`%${escapeLike(input.search)}%`);
    const idx = params.length;
    conditions.push(
      `(v.name ILIKE $${idx} ESCAPE '\\' OR COALESCE(v.vendor_code, '') ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(v.contact_person, '') ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(v.phone, '') ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(v.email, '') ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(v.gstin, '') ILIKE $${idx} ESCAPE '\\')`,
    );
  }
  if (input.status) {
    params.push(input.status);
    conditions.push(`v.status = $${params.length}`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  return pagedQuery(
    `SELECT v.id, v.vendor_code, v.name, v.contact_person, v.phone, v.email,
            v.gstin, v.address, v.category, v.status, v.rating, v.notes, v.created_at,
            (SELECT COUNT(*)::int FROM purchase_orders po WHERE po.vendor_id = v.id) AS po_count,
            (SELECT COALESCE(SUM(po.total_paise), 0)::bigint FROM purchase_orders po
              WHERE po.vendor_id = v.id AND po.status <> 'cancelled') AS total_spend_paise,
            (SELECT COALESCE(SUM(b.total_paise - COALESCE((SELECT SUM(vp.amount_paise) FROM vendor_payments vp WHERE vp.vendor_bill_id = b.id), 0)), 0)::bigint
               FROM vendor_bills b
              WHERE b.vendor_id = v.id AND b.status NOT IN ('paid', 'cancelled', 'disputed')) AS outstanding_paise
       FROM vendors v`,
    `SELECT COUNT(*)::bigint AS total FROM vendors v`,
    where,
    params,
    input.pagination,
    (row) => ({
      id: String(row.id),
      vendorCode: row.vendor_code ? String(row.vendor_code) : null,
      name: String(row.name),
      contactPerson: row.contact_person ? String(row.contact_person) : null,
      phone: row.phone ? String(row.phone) : null,
      email: row.email ? String(row.email) : null,
      gstin: row.gstin ? String(row.gstin) : null,
      address: row.address ? String(row.address) : null,
      category: row.category ? String(row.category) : null,
      status: String(row.status ?? "active"),
      rating: row.rating !== null && row.rating !== undefined ? Number(row.rating) : null,
      notes: row.notes ? String(row.notes) : null,
      createdAt: new Date(row.created_at as string).toISOString(),
      purchaseOrderCount: Number(row.po_count ?? 0),
      totalSpendPaise: Number(row.total_spend_paise ?? 0),
      outstandingBillPaise: Number(row.outstanding_paise ?? 0),
    }),
    "v.created_at DESC",
  );
}

function vendorValues(input: Record<string, unknown>, partial = false) {
  const result: Record<string, unknown> = {};
  const optional = (key: string, max: number) => {
    if (input[key] !== undefined) {
      result[key] = typeof input[key] === "string" && (input[key] as string).trim()
        ? (input[key] as string).trim().slice(0, max)
        : null;
    }
  };
  if (input.name !== undefined || !partial) {
    if (typeof input.name !== "string" || input.name.trim().length < 2 || input.name.trim().length > 180) {
      throw new AdminError("Vendor name must be between 2 and 180 characters.", 400);
    }
    result.name = input.name.trim();
  }
  if (input.vendorCode !== undefined || !partial) {
    const code = typeof input.vendorCode === "string" && input.vendorCode.trim()
      ? input.vendorCode.trim().toUpperCase().slice(0, 40)
      : null;
    result.vendorCode = code;
  }
  if (input.status !== undefined || !partial) {
    const status = input.status ?? "active";
    if (!isOneOf(status, VENDOR_STATUSES)) throw new AdminError("Invalid vendor status.", 400);
    result.status = status;
  }
  if (input.rating !== undefined) {
    if (input.rating === null || input.rating === "") {
      result.rating = null;
    } else {
      const rating = Number(input.rating);
      if (!Number.isFinite(rating) || rating < 0 || rating > 5) {
        throw new AdminError("Vendor rating must be between 0 and 5.", 400);
      }
      result.rating = Math.round(rating * 10) / 10;
    }
  } else if (!partial) {
    result.rating = null;
  }
  optional("contactPerson", 120);
  optional("phone", 20);
  optional("email", 200);
  optional("gstin", 20);
  optional("address", 1000);
  optional("category", 80);
  optional("notes", 4000);
  return result;
}

export async function createVendor(input: Record<string, unknown>, actorEmail: string) {
  const v = vendorValues(input);
  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO vendors (
       name, vendor_code, contact_person, phone, email, gstin, address,
       category, status, rating, notes, created_by
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING id`,
    [
      v.name,
      v.vendorCode ?? null,
      v.contactPerson ?? null,
      v.phone ?? null,
      v.email ?? null,
      v.gstin ?? null,
      v.address ?? null,
      v.category ?? null,
      v.status,
      v.rating ?? null,
      v.notes ?? null,
      actorEmail,
    ],
  );
  const id = inserted.rows[0].id;
  await writeAuditLog({
    actorEmail,
    action: "create_vendor",
    entityType: "vendor",
    entityId: id,
    details: { name: v.name },
  });
  return { id };
}

export async function updateVendor(
  vendorId: string,
  input: Record<string, unknown>,
  actorEmail: string,
) {
  const v = vendorValues(input, true);
  const keys = Object.keys(v);
  if (keys.length === 0) return { id: vendorId };
  const columnMap: Record<string, string> = {
    name: "name",
    vendorCode: "vendor_code",
    contactPerson: "contact_person",
    phone: "phone",
    email: "email",
    gstin: "gstin",
    address: "address",
    category: "category",
    status: "status",
    rating: "rating",
    notes: "notes",
  };
  const sets: string[] = [];
  const params: unknown[] = [vendorId];
  for (const key of keys) {
    params.push(v[key]);
    sets.push(`${columnMap[key]} = $${params.length}`);
  }
  sets.push("updated_at = NOW()");
  const result = await pool.query(
    `UPDATE vendors SET ${sets.join(", ")} WHERE id = $1 RETURNING id`,
    params,
  );
  if (!result.rowCount) throw new AdminError("Vendor not found.", 404, "NOT_FOUND");
  await writeAuditLog({
    actorEmail,
    action: "update_vendor",
    entityType: "vendor",
    entityId: vendorId,
    details: { changedFields: keys },
  });
  return { id: vendorId };
}

export async function deleteVendor(vendorId: string, actorEmail: string) {
  const refs = await pool.query(
    `SELECT (SELECT COUNT(*) FROM purchase_orders WHERE vendor_id = $1)::int
              + (SELECT COUNT(*) FROM vendor_bills WHERE vendor_id = $1)::int
              + (SELECT COUNT(*) FROM vendor_quotations WHERE vendor_id = $1)::int AS count`,
    [vendorId],
  );
  if (Number(refs.rows[0]?.count ?? 0) > 0) {
    throw new AdminError(
      "This vendor has purchase orders, bills or quotes. Mark the vendor inactive instead.",
      409,
      "VENDOR_IN_USE",
    );
  }
  const result = await pool.query(`DELETE FROM vendors WHERE id = $1`, [vendorId]);
  if (!result.rowCount) throw new AdminError("Vendor not found.", 404, "NOT_FOUND");
  await writeAuditLog({
    actorEmail,
    action: "delete_vendor",
    entityType: "vendor",
    entityId: vendorId,
  });
  return { id: vendorId };
}

export type PurchaseOrderRow = {
  id: string;
  poNumber: string;
  vendorId: string;
  vendorName: string | null;
  projectId: string | null;
  projectCode: string | null;
  orderId: string | null;
  status: string;
  subtotalPaise: number;
  taxPaise: number;
  totalPaise: number;
  expectedAt: string | null;
  notes: string | null;
  createdAt: string;
  itemCount: number;
};

export async function listPurchaseOrders(input: {
  search?: string | null;
  status?: string | null;
  vendorId?: string | null;
  projectId?: string | null;
  pagination: AdminPagination;
}) {
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (input.search) {
    params.push(`%${escapeLike(input.search)}%`);
    const idx = params.length;
    conditions.push(
      `(po.po_number ILIKE $${idx} ESCAPE '\\' OR v.name ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(po.notes, '') ILIKE $${idx} ESCAPE '\\')`,
    );
  }
  if (input.status) {
    params.push(input.status);
    conditions.push(`po.status = $${params.length}`);
  }
  if (input.vendorId && isUuid(input.vendorId)) {
    params.push(input.vendorId);
    conditions.push(`po.vendor_id = $${params.length}`);
  }
  if (input.projectId && isUuid(input.projectId)) {
    params.push(input.projectId);
    conditions.push(`po.project_id = $${params.length}`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  return pagedQuery(
    `SELECT po.id, po.po_number, po.vendor_id, v.name AS vendor_name, po.project_id,
            pr.project_code, po.order_id, po.status, po.subtotal_paise, po.tax_paise,
            po.total_paise, po.expected_at, po.notes, po.created_at,
            (SELECT COUNT(*)::int FROM purchase_order_items i WHERE i.purchase_order_id = po.id) AS item_count
       FROM purchase_orders po
       JOIN vendors v ON v.id = po.vendor_id
       LEFT JOIN projects pr ON pr.id = po.project_id`,
    `SELECT COUNT(*)::bigint AS total
       FROM purchase_orders po JOIN vendors v ON v.id = po.vendor_id`,
    where,
    params,
    input.pagination,
    (row) => ({
      id: String(row.id),
      poNumber: String(row.po_number),
      vendorId: String(row.vendor_id),
      vendorName: row.vendor_name ? String(row.vendor_name) : null,
      projectId: row.project_id ? String(row.project_id) : null,
      projectCode: row.project_code ? String(row.project_code) : null,
      orderId: row.order_id ? String(row.order_id) : null,
      status: String(row.status),
      subtotalPaise: Number(row.subtotal_paise),
      taxPaise: Number(row.tax_paise),
      totalPaise: Number(row.total_paise),
      expectedAt: row.expected_at ? String(row.expected_at).slice(0, 10) : null,
      notes: row.notes ? String(row.notes) : null,
      createdAt: new Date(row.created_at as string).toISOString(),
      itemCount: Number(row.item_count ?? 0),
    }),
    "po.created_at DESC",
  );
}

type PoItemInput = { description?: unknown; quantity?: unknown; unit?: unknown; unitPricePaise?: unknown; taxRateBps?: unknown };

function parsePoItems(raw: unknown) {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new AdminError("Add at least one purchase-order item.", 400);
  }
  if (raw.length > 100) throw new AdminError("A purchase order can have at most 100 items.", 400);
  const items = raw.map((item, index) => {
    if (!item || typeof item !== "object") {
      throw new AdminError(`Item ${index + 1} is invalid.`, 400);
    }
    const candidate = item as PoItemInput;
    const description = typeof candidate.description === "string"
      ? candidate.description.trim().slice(0, 500)
      : "";
    if (!description) throw new AdminError(`Item ${index + 1} needs a description.`, 400);
    const quantity = Number(candidate.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000) {
      throw new AdminError(`Item ${index + 1} needs a positive quantity.`, 400);
    }
    const unitPricePaise = Number(candidate.unitPricePaise);
    if (!Number.isInteger(unitPricePaise) || unitPricePaise < 0) {
      throw new AdminError(`Item ${index + 1} needs a valid unit price.`, 400);
    }
    const taxRateBps = candidate.taxRateBps === undefined || candidate.taxRateBps === ""
      ? 0
      : Number(candidate.taxRateBps);
    if (!Number.isInteger(taxRateBps) || taxRateBps < 0 || taxRateBps > 10000) {
      throw new AdminError(`Item ${index + 1} has an invalid tax rate.`, 400);
    }
    const unit = typeof candidate.unit === "string" && candidate.unit.trim()
      ? candidate.unit.trim().slice(0, 40)
      : "unit";
    return { description, quantity, unit, unitPricePaise, taxRateBps };
  });
  return items;
}

export async function createPurchaseOrder(
  input: Record<string, unknown>,
  actorEmail: string,
) {
  if (!isUuid(input.vendorId)) throw new AdminError("Choose a vendor.", 400);
  if (input.projectId !== undefined && input.projectId !== null && input.projectId !== "" && !isUuid(input.projectId)) {
    throw new AdminError("Invalid project.", 400);
  }
  if (input.orderId !== undefined && input.orderId !== null && input.orderId !== "" && !isUuid(input.orderId)) {
    throw new AdminError("Invalid order.", 400);
  }
  const expectedAt = parseDateOnly(input.expectedAt);
  const items = parsePoItems(input.items);
  const totals = calculatePurchaseOrderTotals(items);
  const notes = typeof input.notes === "string" && input.notes.trim()
    ? input.notes.trim().slice(0, 4000)
    : null;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const vendor = await client.query(`SELECT 1 FROM vendors WHERE id = $1 LIMIT 1`, [input.vendorId]);
    if (!vendor.rowCount) throw new AdminError("Vendor not found.", 404);

    const inserted = await client.query<{ id: string; po_number: string }>(
      `INSERT INTO purchase_orders (
         vendor_id, project_id, order_id, status, subtotal_paise, tax_paise,
         total_paise, expected_at, notes, created_by
       )
       VALUES ($1, $2, $3, 'draft', $4, $5, $6, $7, $8, $9)
       RETURNING id, po_number`,
      [
        input.vendorId,
        input.projectId || null,
        input.orderId || null,
        totals.subtotalPaise,
        totals.taxPaise,
        totals.totalPaise,
        expectedAt,
        notes,
        actorEmail,
      ],
    );
    const poId = inserted.rows[0].id;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const line = totals.lines[i];
      await client.query(
        `INSERT INTO purchase_order_items (
           purchase_order_id, description, quantity, unit, unit_price_paise,
           tax_rate_bps, line_total_paise
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          poId,
          item.description,
          item.quantity,
          item.unit,
          item.unitPricePaise,
          item.taxRateBps,
          line.lineTotalPaise,
        ],
      );
    }
    await writeAuditLog(
      {
        actorEmail,
        action: "create_purchase_order",
        entityType: "purchase_order",
        entityId: poId,
        details: { poNumber: inserted.rows[0].po_number, totalPaise: totals.totalPaise },
      },
      client,
    );
    await client.query("COMMIT");
    return { id: poId, poNumber: inserted.rows[0].po_number };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function updatePurchaseOrderStatus(
  poId: string,
  status: unknown,
  actorEmail: string,
) {
  if (!isOneOf(status, PURCHASE_ORDER_STATUSES)) {
    throw new AdminError("Invalid purchase-order status.", 400);
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const found = await client.query<{ status: string; po_number: string }>(
      `SELECT status, po_number FROM purchase_orders WHERE id = $1 FOR UPDATE`,
      [poId],
    );
    if (!found.rowCount) throw new AdminError("Purchase order not found.", 404, "NOT_FOUND");
    await client.query(
      `UPDATE purchase_orders SET status = $2, updated_at = NOW() WHERE id = $1`,
      [poId, status],
    );
    if (status === "received") {
      await client.query(
        `UPDATE purchase_order_items
            SET received_quantity = quantity
          WHERE purchase_order_id = $1`,
        [poId],
      );
    }
    await writeAuditLog(
      {
        actorEmail,
        action: "update_purchase_order_status",
        entityType: "purchase_order",
        entityId: poId,
        details: { poNumber: found.rows[0].po_number, from: found.rows[0].status, to: status },
      },
      client,
    );
    await client.query("COMMIT");
    return { id: poId };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function getPurchaseOrderDetail(poId: string) {
  const po = await pool.query<Record<string, unknown>>(
    `SELECT po.*, v.name AS vendor_name, pr.project_code
       FROM purchase_orders po
       JOIN vendors v ON v.id = po.vendor_id
       LEFT JOIN projects pr ON pr.id = po.project_id
      WHERE po.id = $1 LIMIT 1`,
    [poId],
  );
  if (!po.rowCount) return null;
  const items = await pool.query<Record<string, unknown>>(
    `SELECT id, description, quantity, received_quantity, unit, unit_price_paise,
            tax_rate_bps, line_total_paise
       FROM purchase_order_items WHERE purchase_order_id = $1 ORDER BY created_at ASC`,
    [poId],
  );
  return {
    ...po.rows[0],
    items: items.rows,
  };
}

export type VendorBillRow = {
  id: string;
  billNumber: string;
  vendorId: string;
  vendorName: string | null;
  purchaseOrderId: string | null;
  poNumber: string | null;
  amountPaise: number;
  taxPaise: number;
  totalPaise: number;
  paidPaise: number;
  balancePaise: number;
  status: string;
  dueDate: string | null;
  paidAt: string | null;
  createdAt: string;
};

export async function listVendorBills(input: {
  search?: string | null;
  status?: string | null;
  vendorId?: string | null;
  pagination: AdminPagination;
}): Promise<Paginated<VendorBillRow>> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (input.search) {
    params.push(`%${escapeLike(input.search)}%`);
    const idx = params.length;
    conditions.push(
      `(b.bill_number ILIKE $${idx} ESCAPE '\\' OR v.name ILIKE $${idx} ESCAPE '\\')`,
    );
  }
  if (input.status) {
    params.push(input.status);
    conditions.push(`b.status = $${params.length}`);
  }
  if (input.vendorId && isUuid(input.vendorId)) {
    params.push(input.vendorId);
    conditions.push(`b.vendor_id = $${params.length}`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  return pagedQuery(
    `SELECT b.id, b.bill_number, b.vendor_id, v.name AS vendor_name, b.purchase_order_id,
            po.po_number, b.amount_paise, b.tax_paise, b.total_paise, b.status,
            b.due_date, b.paid_at, b.created_at,
            COALESCE((SELECT SUM(vp.amount_paise) FROM vendor_payments vp WHERE vp.vendor_bill_id = b.id), 0)::bigint AS paid_paise
       FROM vendor_bills b
       JOIN vendors v ON v.id = b.vendor_id
       LEFT JOIN purchase_orders po ON po.id = b.purchase_order_id`,
    `SELECT COUNT(*)::bigint AS total FROM vendor_bills b JOIN vendors v ON v.id = b.vendor_id`,
    where,
    params,
    input.pagination,
    (row) => {
      const total = Number(row.total_paise);
      const paid = Number(row.paid_paise ?? 0);
      return {
        id: String(row.id),
        billNumber: String(row.bill_number),
        vendorId: String(row.vendor_id),
        vendorName: row.vendor_name ? String(row.vendor_name) : null,
        purchaseOrderId: row.purchase_order_id ? String(row.purchase_order_id) : null,
        poNumber: row.po_number ? String(row.po_number) : null,
        amountPaise: Number(row.amount_paise),
        taxPaise: Number(row.tax_paise),
        totalPaise: total,
        paidPaise: paid,
        balancePaise: Math.max(0, total - paid),
        status: String(row.status),
        dueDate: row.due_date ? String(row.due_date).slice(0, 10) : null,
        paidAt: row.paid_at ? new Date(row.paid_at as string).toISOString() : null,
        createdAt: new Date(row.created_at as string).toISOString(),
      };
    },
    "b.created_at DESC",
  );
}

export async function createVendorBill(input: Record<string, unknown>, actorEmail: string) {
  if (!isUuid(input.vendorId)) throw new AdminError("Choose a vendor.", 400);
  const bill = requireString(input.billNumber, { field: "Bill number", max: 80 });
  if (!bill.ok) throw new AdminError(bill.error, 400);
  const amountRes = requireInteger(input.amountPaise, { field: "Bill amount", min: 0 });
  if (!amountRes.ok) throw new AdminError(amountRes.error, 400);
  const taxRes = requireInteger(input.taxPaise ?? 0, { field: "Tax", min: 0 });
  if (!taxRes.ok) throw new AdminError(taxRes.error, 400);
  const amountPaise = amountRes.value ?? 0;
  const taxPaise = taxRes.value ?? 0;
  const totalPaise = amountPaise + taxPaise;
  if (totalPaise <= 0) throw new AdminError("Bill total must be greater than zero.", 400);
  if (input.purchaseOrderId && !isUuid(input.purchaseOrderId)) {
    throw new AdminError("Invalid purchase order.", 400);
  }
  const dueDate = parseDateOnly(input.dueDate);
  const notes = typeof input.notes === "string" && input.notes.trim()
    ? input.notes.trim().slice(0, 4000)
    : null;
  try {
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO vendor_bills (
         bill_number, vendor_id, purchase_order_id, amount_paise, tax_paise,
         total_paise, status, due_date, notes, created_by
       )
       VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7, $8, $9)
       RETURNING id`,
      [
        bill.value,
        input.vendorId,
        input.purchaseOrderId || null,
        amountPaise,
        taxPaise,
        totalPaise,
        dueDate,
        notes,
        actorEmail,
      ],
    );
    await writeAuditLog({
      actorEmail,
      action: "create_vendor_bill",
      entityType: "vendor_bill",
      entityId: inserted.rows[0].id,
      details: { billNumber: bill.value, totalPaise },
    });
    return { id: inserted.rows[0].id };
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new AdminError("A bill with this number already exists for this vendor.", 409, "DUPLICATE_BILL");
    }
    throw error;
  }
}

export async function updateVendorBillStatus(
  billId: string,
  status: unknown,
  actorEmail: string,
) {
  if (!isOneOf(status, VENDOR_BILL_STATUSES)) {
    throw new AdminError("Invalid bill status.", 400);
  }
  if (status === "paid") {
    throw new AdminError("Record a vendor payment to mark a bill paid.", 400);
  }
  const result = await pool.query(
    `UPDATE vendor_bills SET status = $2, updated_at = NOW() WHERE id = $1 RETURNING id`,
    [billId, status],
  );
  if (!result.rowCount) throw new AdminError("Bill not found.", 404, "NOT_FOUND");
  await writeAuditLog({
    actorEmail,
    action: "update_vendor_bill_status",
    entityType: "vendor_bill",
    entityId: billId,
    details: { status },
  });
  return { id: billId };
}

export async function recordVendorPayment(input: {
  billId: string;
  amountPaise: unknown;
  method?: unknown;
  reference?: unknown;
  notes?: unknown;
  actorEmail: string;
}) {
  const amountRes = requireInteger(input.amountPaise, { field: "Payment amount", min: 1 });
  if (!amountRes.ok) throw new AdminError(amountRes.error, 400);
  const amountPaise = amountRes.value ?? 0;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const billRes = await client.query<{
      id: string;
      total_paise: string | number;
      status: string;
      bill_number: string;
    }>(
      `SELECT id, total_paise, status, bill_number FROM vendor_bills WHERE id = $1 FOR UPDATE`,
      [input.billId],
    );
    if (!billRes.rowCount) throw new AdminError("Bill not found.", 404, "NOT_FOUND");
    const bill = billRes.rows[0];
    if (bill.status === "cancelled") {
      throw new AdminError("A cancelled bill cannot receive payments.", 409);
    }
    const paidRes = await client.query<{ paid: string | number }>(
      `SELECT COALESCE(SUM(amount_paise), 0)::bigint AS paid
         FROM vendor_payments WHERE vendor_bill_id = $1`,
      [input.billId],
    );
    const alreadyPaid = Number(paidRes.rows[0]?.paid ?? 0);
    const balance = Number(bill.total_paise) - alreadyPaid;
    if (amountPaise > balance) {
      throw new AdminError(`Payment exceeds the outstanding bill balance of ₹${(balance / 100).toFixed(2)}.`, 400);
    }
    const insertion = await client.query<{ id: string }>(
      `INSERT INTO vendor_payments (
         vendor_bill_id, amount_paise, method, reference, recorded_by, notes
       )
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id`,
      [
        input.billId,
        amountPaise,
        typeof input.method === "string" && input.method.trim() ? input.method.trim().slice(0, 40) : "bank_transfer",
        typeof input.reference === "string" && input.reference.trim() ? input.reference.trim().slice(0, 200) : null,
        input.actorEmail,
        typeof input.notes === "string" && input.notes.trim() ? input.notes.trim().slice(0, 2000) : null,
      ],
    );
    if (alreadyPaid + amountPaise >= Number(bill.total_paise)) {
      await client.query(
        `UPDATE vendor_bills
            SET status = 'paid', paid_at = COALESCE(paid_at, NOW()), updated_at = NOW()
          WHERE id = $1`,
        [input.billId],
      );
    }
    await writeAuditLog(
      {
        actorEmail: input.actorEmail,
        action: "record_vendor_payment",
        entityType: "vendor_bill",
        entityId: input.billId,
        details: { paymentId: insertion.rows[0].id, amountPaise, billNumber: bill.bill_number },
      },
      client,
    );
    await client.query("COMMIT");
    return { id: insertion.rows[0].id };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function listVendorQuotations(input: {
  search?: string | null;
  status?: string | null;
  vendorId?: string | null;
  pagination: AdminPagination;
}) {
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (input.search) {
    params.push(`%${escapeLike(input.search)}%`);
    const idx = params.length;
    conditions.push(
      `(vq.reference ILIKE $${idx} ESCAPE '\\' OR v.name ILIKE $${idx} ESCAPE '\\')`,
    );
  }
  if (input.status) {
    params.push(input.status);
    conditions.push(`vq.status = $${params.length}`);
  }
  if (input.vendorId && isUuid(input.vendorId)) {
    params.push(input.vendorId);
    conditions.push(`vq.vendor_id = $${params.length}`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  return pagedQuery(
    `SELECT vq.id, vq.reference, vq.vendor_id, v.name AS vendor_name, vq.project_id,
            pr.project_code, vq.amount_paise, vq.status, vq.valid_until,
            vq.notes, vq.created_at
       FROM vendor_quotations vq
       JOIN vendors v ON v.id = vq.vendor_id
       LEFT JOIN projects pr ON pr.id = vq.project_id`,
    `SELECT COUNT(*)::bigint AS total
       FROM vendor_quotations vq JOIN vendors v ON v.id = vq.vendor_id`,
    where,
    params,
    input.pagination,
    (row) => ({
      id: String(row.id),
      reference: String(row.reference),
      vendorId: String(row.vendor_id),
      vendorName: row.vendor_name ? String(row.vendor_name) : null,
      projectId: row.project_id ? String(row.project_id) : null,
      projectCode: row.project_code ? String(row.project_code) : null,
      amountPaise: Number(row.amount_paise),
      status: String(row.status),
      validUntil: row.valid_until ? String(row.valid_until).slice(0, 10) : null,
      notes: row.notes ? String(row.notes) : null,
      createdAt: new Date(row.created_at as string).toISOString(),
    }),
    "vq.created_at DESC",
  );
}

export async function createVendorQuotation(
  input: Record<string, unknown>,
  actorEmail: string,
) {
  if (!isUuid(input.vendorId)) throw new AdminError("Choose a vendor.", 400);
  const ref = requireString(input.reference, { field: "Reference", max: 80 });
  if (!ref.ok) throw new AdminError(ref.error, 400);
  const amountRes = requireInteger(input.amountPaise, { field: "Amount", min: 0 });
  if (!amountRes.ok) throw new AdminError(amountRes.error, 400);
  const status = isOneOf(input.status, VENDOR_QUOTE_STATUSES) ? input.status : "received";
  if (input.projectId && !isUuid(input.projectId)) throw new AdminError("Invalid project.", 400);
  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO vendor_quotations (
       reference, vendor_id, project_id, amount_paise, status, valid_until,
       notes, created_by
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id`,
    [
      ref.value,
      input.vendorId,
      input.projectId || null,
      amountRes.value ?? 0,
      status,
      parseDateOnly(input.validUntil),
      typeof input.notes === "string" && input.notes.trim() ? input.notes.trim().slice(0, 4000) : null,
      actorEmail,
    ],
  );
  await writeAuditLog({
    actorEmail,
    action: "create_vendor_quotation",
    entityType: "vendor_quotation",
    entityId: inserted.rows[0].id,
    details: { reference: ref.value, amountPaise: amountRes.value },
  });
  return { id: inserted.rows[0].id };
}

export async function updateVendorQuotationStatus(
  quotationId: string,
  status: unknown,
  actorEmail: string,
) {
  if (!isOneOf(status, VENDOR_QUOTE_STATUSES)) {
    throw new AdminError("Invalid vendor quotation status.", 400);
  }
  const result = await pool.query(
    `UPDATE vendor_quotations SET status = $2 WHERE id = $1 RETURNING id`,
    [quotationId, status],
  );
  if (!result.rowCount) throw new AdminError("Vendor quotation not found.", 404, "NOT_FOUND");
  await writeAuditLog({
    actorEmail,
    action: "update_vendor_quotation_status",
    entityType: "vendor_quotation",
    entityId: quotationId,
    details: { status },
  });
  return { id: quotationId };
}

export async function deleteVendorQuotation(quotationId: string, actorEmail: string) {
  const result = await pool.query(`DELETE FROM vendor_quotations WHERE id = $1`, [quotationId]);
  if (!result.rowCount) throw new AdminError("Vendor quotation not found.", 404, "NOT_FOUND");
  await writeAuditLog({
    actorEmail,
    action: "delete_vendor_quotation",
    entityType: "vendor_quotation",
    entityId: quotationId,
  });
  return { id: quotationId };
}

export async function getProcurementSummary() {
  const [row] = (await pool.query(
    `SELECT
       (SELECT COUNT(*)::int FROM vendors WHERE status = 'active') AS active_vendors,
       (SELECT COUNT(*)::int FROM purchase_orders WHERE status IN ('draft','sent','approved','partially_received')) AS open_pos,
       (SELECT COALESCE(SUM(total_paise), 0)::bigint FROM purchase_orders WHERE status <> 'cancelled') AS committed_paise,
       (SELECT COALESCE(SUM(b.total_paise - COALESCE((SELECT SUM(vp.amount_paise) FROM vendor_payments vp WHERE vp.vendor_bill_id = b.id), 0)), 0)::bigint
          FROM vendor_bills b WHERE b.status NOT IN ('paid','cancelled','disputed')) AS payable_paise,
       (SELECT COUNT(*)::int FROM vendor_bills b
         WHERE b.status NOT IN ('paid','cancelled','disputed')
           AND b.due_date IS NOT NULL AND b.due_date < CURRENT_DATE) AS overdue_bills`,
  )).rows;
  return {
    activeVendors: Number(row?.active_vendors ?? 0),
    openPurchaseOrders: Number(row?.open_pos ?? 0),
    committedPaise: Number(row?.committed_paise ?? 0),
    payablePaise: Number(row?.payable_paise ?? 0),
    overdueBills: Number(row?.overdue_bills ?? 0),
  };
}

export async function deletePurchaseOrder(poId: string, actorEmail: string) {
  const found = await pool.query<{ status: string }>(
    `SELECT status FROM purchase_orders WHERE id = $1 LIMIT 1`,
    [poId],
  );
  if (!found.rowCount) throw new AdminError("Purchase order not found.", 404, "NOT_FOUND");
  if (found.rows[0].status !== "draft") {
    throw new AdminError("Only draft purchase orders can be deleted.", 409);
  }
  await pool.query(`DELETE FROM purchase_orders WHERE id = $1`, [poId]);
  await writeAuditLog({
    actorEmail,
    action: "delete_purchase_order",
    entityType: "purchase_order",
    entityId: poId,
  });
  return { id: poId };
}

export async function listVendorOptions(): Promise<Array<{ id: string; label: string }>> {
  const result = await pool.query<{ id: string; name: string }>(
    `SELECT id, name FROM vendors WHERE status = 'active' ORDER BY name ASC LIMIT 500`,
  );
  return result.rows.map((row) => ({ id: row.id, label: row.name }));
}
