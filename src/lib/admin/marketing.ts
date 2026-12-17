import "server-only";

import { pool } from "@/lib/db";
import { AdminError } from "@/lib/admin/api";
import { writeAuditLog } from "@/lib/admin/audit";
import {
  escapeLike,
  isOneOf,
  isUuid,
  parseDateOnly,
  parseIsoDate,
  percentLabel,
  requireInteger,
  requireString,
  validateDiscountCode,
  type AdminPagination,
} from "@/lib/admin/core";

export const CAMPAIGN_CHANNELS = [
  "whatsapp",
  "email",
  "sms",
  "social",
  "google",
  "referral",
  "offline",
  "other",
] as const;
export const CAMPAIGN_STATUSES = ["draft", "active", "paused", "completed"] as const;
export const DISCOUNT_STATUSES = ["active", "paused", "expired"] as const;
export const REFERRAL_STATUSES = [
  "invited",
  "contacted",
  "converted",
  "rewarded",
  "lost",
] as const;

export type CampaignRow = {
  id: string;
  name: string;
  channel: string;
  status: string;
  budgetPaise: number;
  startDate: string | null;
  endDate: string | null;
  utmSource: string | null;
  utmCampaign: string | null;
  notes: string | null;
  createdAt: string;
  leadCount: number;
  convertedCount: number;
  discountCodeCount: number;
};

export async function listCampaigns(input: {
  search?: string | null;
  status?: string | null;
  pagination: AdminPagination;
}): Promise<{ items: CampaignRow[]; total: number }> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (input.search) {
    params.push(`%${escapeLike(input.search)}%`);
    const idx = params.length;
    conditions.push(
      `(m.name ILIKE $${idx} ESCAPE '\\' OR COALESCE(m.utm_campaign, '') ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(m.utm_source, '') ILIKE $${idx} ESCAPE '\\')`,
    );
  }
  if (input.status) {
    params.push(input.status);
    conditions.push(`m.status = $${params.length}`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const countParams = [...params];
  const dataParams = [...params, input.pagination.pageSize, input.pagination.offset];
  const [rows, count] = await Promise.all([
    pool.query<Record<string, unknown>>(
      `SELECT m.id, m.name, m.channel, m.status, m.budget_paise, m.start_date,
              m.end_date, m.utm_source, m.utm_campaign, m.notes, m.created_at,
              (SELECT COUNT(*)::int FROM enquiries e WHERE e.campaign_id = m.id) AS lead_count,
              (SELECT COUNT(*)::int FROM enquiries e
                WHERE e.campaign_id = m.id AND e.status = 'converted') AS converted_count,
              (SELECT COUNT(*)::int FROM discount_codes d WHERE d.campaign_id = m.id) AS discount_code_count
         FROM marketing_campaigns m
         ${where}
         ORDER BY m.created_at DESC
         LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams,
    ),
    pool.query<{ total: string | number }>(
      `SELECT COUNT(*)::bigint AS total FROM marketing_campaigns m ${where}`,
      countParams,
    ),
  ]);
  return {
    total: Number(count.rows[0]?.total ?? 0),
    items: rows.rows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      channel: String(row.channel),
      status: String(row.status),
      budgetPaise: Number(row.budget_paise ?? 0),
      startDate: row.start_date ? String(row.start_date).slice(0, 10) : null,
      endDate: row.end_date ? String(row.end_date).slice(0, 10) : null,
      utmSource: row.utm_source ? String(row.utm_source) : null,
      utmCampaign: row.utm_campaign ? String(row.utm_campaign) : null,
      notes: row.notes ? String(row.notes) : null,
      createdAt: new Date(row.created_at as string).toISOString(),
      leadCount: Number(row.lead_count ?? 0),
      convertedCount: Number(row.converted_count ?? 0),
      discountCodeCount: Number(row.discount_code_count ?? 0),
    })),
  };
}

function campaignInput(input: Record<string, unknown>, partial = false) {
  const data: Record<string, unknown> = {};
  if (input.name !== undefined || !partial) {
    const name = requireString(input.name, { field: "Campaign name", min: 2, max: 180 });
    if (!name.ok) throw new AdminError(name.error, 400);
    data.name = name.value;
  }
  if (input.channel !== undefined || !partial) {
    const channel = input.channel ?? "whatsapp";
    if (!isOneOf(channel, CAMPAIGN_CHANNELS)) throw new AdminError("Invalid campaign channel.", 400);
    data.channel = channel;
  }
  if (input.status !== undefined || !partial) {
    const status = input.status ?? "draft";
    if (!isOneOf(status, CAMPAIGN_STATUSES)) throw new AdminError("Invalid campaign status.", 400);
    data.status = status;
  }
  if (input.budgetPaise !== undefined || !partial) {
    const budget = requireInteger(input.budgetPaise ?? 0, { field: "Budget", min: 0 });
    if (!budget.ok) throw new AdminError(budget.error, 400);
    data.budgetPaise = budget.value;
  }
  if (input.startDate !== undefined || !partial) data.startDate = parseDateOnly(input.startDate);
  if (input.endDate !== undefined || !partial) data.endDate = parseDateOnly(input.endDate);
  if (data.startDate && data.endDate && String(data.endDate) < String(data.startDate)) {
    throw new AdminError("End date cannot be before start date.", 400);
  }
  for (const [key, max] of [
    ["utmSource", 80],
    ["utmCampaign", 120],
    ["notes", 4000],
  ] as const) {
    if (input[key] !== undefined || !partial) {
      data[key] =
        typeof input[key] === "string" && (input[key] as string).trim()
          ? (input[key] as string).trim().slice(0, max)
          : null;
    }
  }
  return data;
}

export async function createCampaign(input: Record<string, unknown>, actorEmail: string) {
  const c = campaignInput(input);
  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO marketing_campaigns (
       name, channel, status, budget_paise, start_date, end_date,
       utm_source, utm_campaign, notes, created_by
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING id`,
    [
      c.name,
      c.channel,
      c.status,
      c.budgetPaise,
      c.startDate,
      c.endDate,
      c.utmSource,
      c.utmCampaign,
      c.notes,
      actorEmail,
    ],
  );
  await writeAuditLog({
    actorEmail,
    action: "create_campaign",
    entityType: "marketing_campaign",
    entityId: inserted.rows[0].id,
    details: { name: c.name, channel: c.channel },
  });
  return { id: inserted.rows[0].id };
}

export async function updateCampaign(
  campaignId: string,
  input: Record<string, unknown>,
  actorEmail: string,
) {
  const c = campaignInput(input, true);
  const columnMap: Record<string, string> = {
    name: "name",
    channel: "channel",
    status: "status",
    budgetPaise: "budget_paise",
    startDate: "start_date",
    endDate: "end_date",
    utmSource: "utm_source",
    utmCampaign: "utm_campaign",
    notes: "notes",
  };
  const keys = Object.keys(c);
  if (keys.length === 0) return { id: campaignId };
  const sets: string[] = [];
  const params: unknown[] = [campaignId];
  for (const key of keys) {
    params.push(c[key]);
    sets.push(`${columnMap[key]} = $${params.length}`);
  }
  sets.push("updated_at = NOW()");
  const result = await pool.query(
    `UPDATE marketing_campaigns SET ${sets.join(", ")} WHERE id = $1 RETURNING id`,
    params,
  );
  if (!result.rowCount) throw new AdminError("Campaign not found.", 404, "NOT_FOUND");
  await writeAuditLog({
    actorEmail,
    action: "update_campaign",
    entityType: "marketing_campaign",
    entityId: campaignId,
    details: { changedFields: keys },
  });
  return { id: campaignId };
}

export async function deleteCampaign(campaignId: string, actorEmail: string) {
  const result = await pool.query(`DELETE FROM marketing_campaigns WHERE id = $1`, [campaignId]);
  if (!result.rowCount) throw new AdminError("Campaign not found.", 404, "NOT_FOUND");
  await writeAuditLog({
    actorEmail,
    action: "delete_campaign",
    entityType: "marketing_campaign",
    entityId: campaignId,
  });
  return { id: campaignId };
}

export type DiscountCodeRow = {
  id: string;
  code: string;
  description: string | null;
  discountType: "percent" | "fixed";
  valueBps: number;
  maxDiscountPaise: number | null;
  minOrderPaise: number;
  usageLimit: number | null;
  usedCount: number;
  validFrom: string | null;
  validUntil: string | null;
  status: string;
  campaignId: string | null;
  campaignName: string | null;
  createdAt: string;
  valueLabel: string;
};

export async function listDiscountCodes(input: {
  search?: string | null;
  status?: string | null;
  pagination: AdminPagination;
}): Promise<{ items: DiscountCodeRow[]; total: number }> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (input.search) {
    params.push(`%${escapeLike(input.search)}%`);
    const idx = params.length;
    conditions.push(
      `(d.code ILIKE $${idx} ESCAPE '\\' OR COALESCE(d.description, '') ILIKE $${idx} ESCAPE '\\')`,
    );
  }
  if (input.status) {
    params.push(input.status);
    conditions.push(`d.status = $${params.length}`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const countParams = [...params];
  const dataParams = [...params, input.pagination.pageSize, input.pagination.offset];
  const [rows, count] = await Promise.all([
    pool.query<Record<string, unknown>>(
      `SELECT d.*, m.name AS campaign_name
         FROM discount_codes d
         LEFT JOIN marketing_campaigns m ON m.id = d.campaign_id
         ${where}
         ORDER BY d.created_at DESC
         LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams,
    ),
    pool.query<{ total: string | number }>(
      `SELECT COUNT(*)::bigint AS total FROM discount_codes d ${where}`,
      countParams,
    ),
  ]);
  return {
    total: Number(count.rows[0]?.total ?? 0),
    items: rows.rows.map((row) => {
      const type = String(row.discount_type) === "fixed" ? "fixed" : "percent";
      const valueBps = Number(row.value_bps ?? 0);
      return {
        id: String(row.id),
        code: String(row.code),
        description: row.description ? String(row.description) : null,
        discountType: type,
        valueBps,
        maxDiscountPaise:
          row.max_discount_paise !== null && row.max_discount_paise !== undefined
            ? Number(row.max_discount_paise)
            : null,
        minOrderPaise: Number(row.min_order_paise ?? 0),
        usageLimit:
          row.usage_limit !== null && row.usage_limit !== undefined
            ? Number(row.usage_limit)
            : null,
        usedCount: Number(row.used_count ?? 0),
        validFrom: row.valid_from ? String(row.valid_from).slice(0, 10) : null,
        validUntil: row.valid_until ? String(row.valid_until).slice(0, 10) : null,
        status: String(row.status),
        campaignId: row.campaign_id ? String(row.campaign_id) : null,
        campaignName: row.campaign_name ? String(row.campaign_name) : null,
        createdAt: new Date(row.created_at as string).toISOString(),
        valueLabel:
          type === "percent"
            ? `${percentLabel(valueBps)}%`
            : `₹${(valueBps / 100).toFixed(2)}`,
      };
    }),
  };
}

function discountInput(input: Record<string, unknown>, partial = false) {
  const data: Record<string, unknown> = {};
  if (input.code !== undefined || !partial) {
    if (typeof input.code !== "string") throw new AdminError("Discount code is required.", 400);
    data.code = input.code.trim().toUpperCase();
  }
  if (input.discountType !== undefined || !partial) {
    data.discountType = input.discountType === "fixed" ? "fixed" : "percent";
  }
  if (input.valueBps !== undefined || !partial) {
    const value = Number(input.valueBps);
    if (!Number.isInteger(value)) throw new AdminError("Discount value must be a whole number.", 400);
    data.valueBps = value;
  }
  if (input.maxDiscountPaise !== undefined || !partial) {
    if (input.maxDiscountPaise === null || input.maxDiscountPaise === "" || input.maxDiscountPaise === undefined) {
      data.maxDiscountPaise = null;
    } else {
      const max = Number(input.maxDiscountPaise);
      if (!Number.isInteger(max) || max < 0) {
        throw new AdminError("Maximum discount must be a valid amount.", 400);
      }
      data.maxDiscountPaise = max;
    }
  }
  if (input.minOrderPaise !== undefined || !partial) {
    const min = Number(input.minOrderPaise ?? 0);
    if (!Number.isInteger(min) || min < 0) throw new AdminError("Minimum order is invalid.", 400);
    data.minOrderPaise = min;
  }
  if (input.usageLimit !== undefined || !partial) {
    if (input.usageLimit === null || input.usageLimit === "" || input.usageLimit === undefined) {
      data.usageLimit = null;
    } else {
      const limit = Number(input.usageLimit);
      if (!Number.isInteger(limit) || limit < 1) {
        throw new AdminError("Usage limit must be at least 1.", 400);
      }
      data.usageLimit = limit;
    }
  }
  if (input.validFrom !== undefined || !partial) data.validFrom = parseDateOnly(input.validFrom);
  if (input.validUntil !== undefined || !partial) data.validUntil = parseDateOnly(input.validUntil);
  if (input.status !== undefined || !partial) {
    const status = input.status ?? "active";
    if (!isOneOf(status, DISCOUNT_STATUSES)) throw new AdminError("Invalid discount status.", 400);
    data.status = status;
  }
  if (input.campaignId !== undefined || !partial) {
    data.campaignId = isUuid(input.campaignId) ? input.campaignId : null;
  }
  if (input.description !== undefined || !partial) {
    data.description =
      typeof input.description === "string" && input.description.trim()
        ? input.description.trim().slice(0, 1000)
        : null;
  }
  if (!partial) {
    const check = validateDiscountCode({
      code: String(data.code),
      discountType: data.discountType as "percent" | "fixed",
      valueBps: Number(data.valueBps),
      maxDiscountPaise: (data.maxDiscountPaise as number | null) ?? null,
      minOrderPaise: Number(data.minOrderPaise),
      usageLimit: (data.usageLimit as number | null) ?? null,
      validFrom: (data.validFrom as string | null) ?? null,
      validUntil: (data.validUntil as string | null) ?? null,
    });
    if (!check.ok) throw new AdminError(check.error, 400);
  }
  return data;
}

export async function createDiscountCode(input: Record<string, unknown>, actorEmail: string) {
  const d = discountInput(input);
  try {
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO discount_codes (
         code, description, discount_type, value_bps, max_discount_paise,
         min_order_paise, usage_limit, valid_from, valid_until, status,
         campaign_id, created_by
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING id`,
      [
        d.code,
        d.description,
        d.discountType,
        d.valueBps,
        d.maxDiscountPaise,
        d.minOrderPaise,
        d.usageLimit,
        d.validFrom,
        d.validUntil,
        d.status,
        d.campaignId,
        actorEmail,
      ],
    );
    await writeAuditLog({
      actorEmail,
      action: "create_discount_code",
      entityType: "discount_code",
      entityId: inserted.rows[0].id,
      details: { code: d.code },
    });
    return { id: inserted.rows[0].id };
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new AdminError("A discount code with this code already exists.", 409, "DUPLICATE_CODE");
    }
    throw error;
  }
}

export async function updateDiscountCode(
  discountId: string,
  input: Record<string, unknown>,
  actorEmail: string,
) {
  const d = discountInput(input, true);
  const columnMap: Record<string, string> = {
    code: "code",
    description: "description",
    discountType: "discount_type",
    valueBps: "value_bps",
    maxDiscountPaise: "max_discount_paise",
    minOrderPaise: "min_order_paise",
    usageLimit: "usage_limit",
    validFrom: "valid_from",
    validUntil: "valid_until",
    status: "status",
    campaignId: "campaign_id",
  };
  const keys = Object.keys(d).filter((key) => columnMap[key]);
  if (keys.length === 0) return { id: discountId };
  const sets: string[] = [];
  const params: unknown[] = [discountId];
  for (const key of keys) {
    params.push(d[key]);
    sets.push(`${columnMap[key]} = $${params.length}`);
  }
  sets.push("updated_at = NOW()");
  try {
    const result = await pool.query(
      `UPDATE discount_codes SET ${sets.join(", ")} WHERE id = $1 RETURNING id`,
      params,
    );
    if (!result.rowCount) throw new AdminError("Discount code not found.", 404, "NOT_FOUND");
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new AdminError("A discount code with this code already exists.", 409, "DUPLICATE_CODE");
    }
    throw error;
  }
  await writeAuditLog({
    actorEmail,
    action: "update_discount_code",
    entityType: "discount_code",
    entityId: discountId,
    details: { changedFields: keys },
  });
  return { id: discountId };
}

export async function deleteDiscountCode(discountId: string, actorEmail: string) {
  const result = await pool.query(`DELETE FROM discount_codes WHERE id = $1`, [discountId]);
  if (!result.rowCount) throw new AdminError("Discount code not found.", 404, "NOT_FOUND");
  await writeAuditLog({
    actorEmail,
    action: "delete_discount_code",
    entityType: "discount_code",
    entityId: discountId,
  });
  return { id: discountId };
}

export async function listReferrals(input: {
  search?: string | null;
  status?: string | null;
  pagination: AdminPagination;
}) {
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (input.search) {
    params.push(`%${escapeLike(input.search)}%`);
    const idx = params.length;
    conditions.push(
      `(r.referred_name ILIKE $${idx} ESCAPE '\\' OR r.referred_phone ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(c.name, '') ILIKE $${idx} ESCAPE '\\')`,
    );
  }
  if (input.status) {
    params.push(input.status);
    conditions.push(`r.status = $${params.length}`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const countParams = [...params];
  const dataParams = [...params, input.pagination.pageSize, input.pagination.offset];
  const [rows, count] = await Promise.all([
    pool.query<Record<string, unknown>>(
      `SELECT r.*, c.name AS referrer_name, c.phone AS referrer_phone, m.name AS campaign_name
         FROM referrals r
         LEFT JOIN customers c ON c.id = r.referrer_customer_id
         LEFT JOIN marketing_campaigns m ON m.id = r.campaign_id
         ${where}
         ORDER BY r.created_at DESC
         LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams,
    ),
    pool.query<{ total: string | number }>(
      `SELECT COUNT(*)::bigint AS total
         FROM referrals r LEFT JOIN customers c ON c.id = r.referrer_customer_id ${where}`,
      countParams,
    ),
  ]);
  return {
    total: Number(count.rows[0]?.total ?? 0),
    items: rows.rows.map((row) => ({
      id: String(row.id),
      referrerCustomerId: row.referrer_customer_id ? String(row.referrer_customer_id) : null,
      referrerName: row.referrer_name ? String(row.referrer_name) : null,
      referrerPhone: row.referrer_phone ? String(row.referrer_phone) : null,
      referredName: String(row.referred_name),
      referredPhone: String(row.referred_phone),
      status: String(row.status),
      rewardPaise: Number(row.reward_paise ?? 0),
      campaignId: row.campaign_id ? String(row.campaign_id) : null,
      campaignName: row.campaign_name ? String(row.campaign_name) : null,
      notes: row.notes ? String(row.notes) : null,
      createdAt: new Date(row.created_at as string).toISOString(),
    })),
  };
}

export async function createReferral(input: Record<string, unknown>) {
  const name = requireString(input.referredName, { field: "Referred name", min: 2, max: 160 });
  if (!name.ok) throw new AdminError(name.error, 400);
  const phone = requireString(input.referredPhone, { field: "Referred phone", min: 7, max: 20 });
  if (!phone.ok) throw new AdminError(phone.error, 400);
  const reward = requireInteger(input.rewardPaise ?? 0, { field: "Reward", min: 0 });
  if (!reward.ok) throw new AdminError(reward.error, 400);
  const status = isOneOf(input.status, REFERRAL_STATUSES) ? input.status : "invited";
  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO referrals (
       referrer_customer_id, referred_name, referred_phone, status,
       reward_paise, campaign_id, notes
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [
      isUuid(input.referrerCustomerId) ? input.referrerCustomerId : null,
      name.value,
      (phone.value ?? "").replace(/[^\d+]/g, "").slice(0, 20),
      status,
      reward.value,
      isUuid(input.campaignId) ? input.campaignId : null,
      typeof input.notes === "string" && input.notes.trim()
        ? input.notes.trim().slice(0, 2000)
        : null,
    ],
  );
  return { id: inserted.rows[0].id };
}

export async function updateReferral(
  referralId: string,
  input: Record<string, unknown>,
  actorEmail: string,
) {
  const sets: string[] = [];
  const params: unknown[] = [referralId];
  if (input.status !== undefined) {
    if (!isOneOf(input.status, REFERRAL_STATUSES)) {
      throw new AdminError("Invalid referral status.", 400);
    }
    params.push(input.status);
    sets.push(`status = $${params.length}`);
  }
  if (input.rewardPaise !== undefined) {
    const reward = requireInteger(input.rewardPaise, { field: "Reward", min: 0 });
    if (!reward.ok) throw new AdminError(reward.error, 400);
    params.push(reward.value);
    sets.push(`reward_paise = $${params.length}`);
  }
  if (input.notes !== undefined) {
    params.push(
      typeof input.notes === "string" && input.notes.trim()
        ? input.notes.trim().slice(0, 2000)
        : null,
    );
    sets.push(`notes = $${params.length}`);
  }
  if (sets.length === 0) return { id: referralId };
  sets.push("updated_at = NOW()");
  const result = await pool.query(
    `UPDATE referrals SET ${sets.join(", ")} WHERE id = $1 RETURNING id`,
    params,
  );
  if (!result.rowCount) throw new AdminError("Referral not found.", 404, "NOT_FOUND");
  await writeAuditLog({
    actorEmail,
    action: "update_referral",
    entityType: "referral",
    entityId: referralId,
    details: { fields: Object.keys(input) },
  });
  return { id: referralId };
}

export async function listCampaignOptions() {
  const result = await pool.query<{ id: string; name: string }>(
    `SELECT id, name FROM marketing_campaigns ORDER BY name ASC LIMIT 200`,
  );
  return result.rows;
}

export async function getMarketingSummary() {
  const row = (
    await pool.query(
      `SELECT
         (SELECT COUNT(*)::int FROM marketing_campaigns WHERE status = 'active') AS active_campaigns,
         (SELECT COUNT(*)::int FROM discount_codes WHERE status = 'active') AS active_codes,
         (SELECT COALESCE(SUM(budget_paise), 0)::bigint FROM marketing_campaigns WHERE status IN ('active','completed')) AS spend_paise,
         (SELECT COUNT(*)::int FROM referrals WHERE status = 'converted') AS converted_referrals,
         (SELECT COUNT(*)::int FROM enquiries WHERE campaign_id IS NOT NULL) AS attributed_leads`,
    )
  ).rows[0];
  return {
    activeCampaigns: Number(row?.active_campaigns ?? 0),
    activeCodes: Number(row?.active_codes ?? 0),
    spendPaise: Number(row?.spend_paise ?? 0),
    convertedReferrals: Number(row?.converted_referrals ?? 0),
    attributedLeads: Number(row?.attributed_leads ?? 0),
  };
}

export function normalizeMarketingDate(value: unknown) {
  return parseIsoDate(value);
}
