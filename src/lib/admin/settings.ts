import "server-only";

import { pool } from "@/lib/db";
import { AdminError } from "@/lib/admin/api";
import { writeAuditLog } from "@/lib/admin/audit";
import {
  isLikelyEmail,
  isUuid,
  requireInteger,
  requireString,
  type AdminPagination,
} from "@/lib/admin/core";
import { updatePlatformSetting } from "@/lib/platform-settings";

export const BUSINESS_SETTING_KEYS = [
  "business_profile",
  "tax_settings",
  "notification_settings",
  "security_settings",
] as const;
export type BusinessSettingKey = (typeof BUSINESS_SETTING_KEYS)[number];

const DEFAULTS: Record<BusinessSettingKey, Record<string, unknown>> = {
  business_profile: {
    legalName: "Make My Home",
    gstin: "",
    pan: "",
    phone: "",
    email: "",
    address: "",
    city: "",
    state: "",
    pincode: "",
    website: "",
    supportEmail: "",
  },
  tax_settings: {
    defaultGstPercent: 18,
    pricesIncludeTax: false,
    gstin: "",
    invoicePrefix: "INV",
  },
  notification_settings: {
    newEnquiry: true,
    paymentReceived: true,
    quotationDecision: true,
    projectUpdates: true,
    supportTickets: true,
    emailEnabled: true,
  },
  security_settings: {
    requireTwoPersonRefunds: true,
    sessionTimeoutMinutes: 480,
    auditRetentionDays: 365,
    allowPublicSignUp: true,
  },
};

export async function getBusinessSettings(): Promise<{
  settings: Record<BusinessSettingKey, Record<string, unknown>>;
  updatedAt: Record<string, string | null>;
}> {
  const result = await pool.query<{
    key: string;
    value: Record<string, unknown>;
    updated_at: string | null;
  }>(
    `SELECT key, value, updated_at FROM platform_settings WHERE key = ANY($1::text[])`,
    [BUSINESS_SETTING_KEYS],
  );
  const stored = new Map(result.rows.map((row) => [row.key, row]));
  const settings = {} as Record<BusinessSettingKey, Record<string, unknown>>;
  const updatedAt: Record<string, string | null> = {};
  for (const key of BUSINESS_SETTING_KEYS) {
    const row = stored.get(key);
    settings[key] = {
      ...DEFAULTS[key],
      ...(row?.value && typeof row.value === "object" ? row.value : {}),
    };
    updatedAt[key] = row?.updated_at
      ? new Date(row.updated_at).toISOString()
      : null;
  }
  return { settings, updatedAt };
}

function cleanText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export async function updateBusinessSetting(
  key: unknown,
  value: unknown,
  actorEmail: string,
) {
  if (!BUSINESS_SETTING_KEYS.includes(key as BusinessSettingKey)) {
    throw new AdminError("Unknown settings section.", 400);
  }
  const settingKey = key as BusinessSettingKey;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new AdminError("Settings must be a JSON object.", 400);
  }
  const input = value as Record<string, unknown>;
  let payload: Record<string, unknown>;

  if (key === "business_profile") {
    const legalName = cleanText(input.legalName, 180);
    if (legalName.length < 2) throw new AdminError("Legal business name is required.", 400);
    const email = cleanText(input.email, 200).toLowerCase();
    const supportEmail = cleanText(input.supportEmail, 200).toLowerCase();
    if (email && !isLikelyEmail(email)) throw new AdminError("Business email is invalid.", 400);
    if (supportEmail && !isLikelyEmail(supportEmail)) {
      throw new AdminError("Support email is invalid.", 400);
    }
    payload = {
      legalName,
      gstin: cleanText(input.gstin, 20).toUpperCase(),
      pan: cleanText(input.pan, 20).toUpperCase(),
      phone: cleanText(input.phone, 20),
      email,
      address: cleanText(input.address, 1000),
      city: cleanText(input.city, 80),
      state: cleanText(input.state, 80),
      pincode: cleanText(input.pincode, 12),
      website: cleanText(input.website, 200),
      supportEmail,
    };
  } else if (key === "tax_settings") {
    const gstNum = Number(input.defaultGstPercent);
    if (!Number.isFinite(gstNum) || gstNum < 0 || gstNum > 100) {
      throw new AdminError("Default GST must be between 0 and 100 percent.", 400);
    }
    const prefix = cleanText(input.invoicePrefix, 10).toUpperCase();
    if (!/^[A-Z]{1,10}$/.test(prefix)) {
      throw new AdminError("Invoice prefix must contain 1–10 letters.", 400);
    }
    payload = {
      defaultGstPercent: Math.round(gstNum * 100) / 100,
      pricesIncludeTax: input.pricesIncludeTax === true,
      gstin: cleanText(input.gstin, 20).toUpperCase(),
      invoicePrefix: prefix,
    };
  } else if (key === "notification_settings") {
    payload = {
      newEnquiry: input.newEnquiry !== false,
      paymentReceived: input.paymentReceived !== false,
      quotationDecision: input.quotationDecision !== false,
      projectUpdates: input.projectUpdates !== false,
      supportTickets: input.supportTickets !== false,
      emailEnabled: input.emailEnabled !== false,
    };
  } else {
    const session = requireInteger(input.sessionTimeoutMinutes ?? 480, {
      field: "Session timeout",
      min: 15,
      max: 10080,
    });
    if (!session.ok) throw new AdminError(session.error, 400);
    const retention = requireInteger(input.auditRetentionDays ?? 365, {
      field: "Audit retention",
      min: 30,
      max: 3650,
    });
    if (!retention.ok) throw new AdminError(retention.error, 400);
    payload = {
      requireTwoPersonRefunds: input.requireTwoPersonRefunds !== false,
      sessionTimeoutMinutes: session.value ?? 480,
      auditRetentionDays: retention.value ?? 365,
      allowPublicSignUp: input.allowPublicSignUp !== false,
    };
  }

  await updatePlatformSetting({ key: settingKey, value: payload, actorEmail });
  return { key: settingKey, value: payload };
}

// ---------------------------------------------------------------------------
// Branches
// ---------------------------------------------------------------------------

export type BranchRow = {
  id: string;
  name: string;
  code: string;
  address: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  phone: string | null;
  email: string | null;
  managerName: string | null;
  isActive: boolean;
  createdAt: string;
};

export async function listBranches(pagination?: AdminPagination): Promise<{
  items: BranchRow[];
  total: number;
}> {
  const [rows, count] = await Promise.all([
    pool.query<Record<string, unknown>>(
      `SELECT id, name, code, address, city, state, pincode, phone, email,
              manager_name, is_active, created_at
         FROM branches
        ORDER BY is_active DESC, name ASC
        LIMIT $1 OFFSET $2`,
      [pagination?.pageSize ?? 100, pagination?.offset ?? 0],
    ),
    pool.query<{ total: string | number }>(`SELECT COUNT(*)::bigint AS total FROM branches`),
  ]);
  return {
    total: Number(count.rows[0]?.total ?? 0),
    items: rows.rows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      code: String(row.code),
      address: row.address ? String(row.address) : null,
      city: row.city ? String(row.city) : null,
      state: row.state ? String(row.state) : null,
      pincode: row.pincode ? String(row.pincode) : null,
      phone: row.phone ? String(row.phone) : null,
      email: row.email ? String(row.email) : null,
      managerName: row.manager_name ? String(row.manager_name) : null,
      isActive: Boolean(row.is_active),
      createdAt: new Date(row.created_at as string).toISOString(),
    })),
  };
}

function branchInput(input: Record<string, unknown>, partial = false) {
  const data: Record<string, unknown> = {};
  if (input.name !== undefined || !partial) {
    const name = requireString(input.name, { field: "Branch name", min: 2, max: 160 });
    if (!name.ok) throw new AdminError(name.error, 400);
    data.name = name.value;
  }
  if (input.code !== undefined || !partial) {
    const code = requireString(input.code, { field: "Branch code", min: 2, max: 40 });
    if (!code.ok) throw new AdminError(code.error, 400);
    const normalized = (code.value ?? "").toUpperCase().replace(/[^A-Z0-9_-]/g, "");
    if (normalized.length < 2) throw new AdminError("Branch code must use letters or numbers.", 400);
    data.code = normalized;
  }
  for (const [key, max] of [
    ["address", 1000],
    ["city", 80],
    ["state", 80],
    ["pincode", 12],
    ["phone", 20],
    ["email", 200],
    ["managerName", 120],
  ] as const) {
    if (input[key] !== undefined || !partial) {
      data[key] =
        typeof input[key] === "string" && (input[key] as string).trim()
          ? (input[key] as string).trim().slice(0, max)
          : null;
    }
  }
  if (typeof data.email === "string" && data.email && !isLikelyEmail(data.email)) {
    throw new AdminError("Branch email is invalid.", 400);
  }
  if (input.isActive !== undefined || !partial) data.isActive = input.isActive !== false;
  return data;
}

export async function createBranch(input: Record<string, unknown>, actorEmail: string) {
  const b = branchInput(input);
  try {
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO branches (
         name, code, address, city, state, pincode, phone, email, manager_name, is_active
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [
        b.name,
        b.code,
        b.address,
        b.city,
        b.state,
        b.pincode,
        b.phone,
        b.email,
        b.managerName,
        b.isActive,
      ],
    );
    await writeAuditLog({
      actorEmail,
      action: "create_branch",
      entityType: "branch",
      entityId: inserted.rows[0].id,
      details: { name: b.name, code: b.code },
    });
    return { id: inserted.rows[0].id };
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new AdminError("A branch with this code already exists.", 409, "DUPLICATE_BRANCH");
    }
    throw error;
  }
}

export async function updateBranch(
  branchId: string,
  input: Record<string, unknown>,
  actorEmail: string,
) {
  const b = branchInput(input, true);
  const columnMap: Record<string, string> = {
    name: "name",
    code: "code",
    address: "address",
    city: "city",
    state: "state",
    pincode: "pincode",
    phone: "phone",
    email: "email",
    managerName: "manager_name",
    isActive: "is_active",
  };
  const keys = Object.keys(b);
  if (keys.length === 0) return { id: branchId };
  const sets: string[] = [];
  const params: unknown[] = [branchId];
  for (const key of keys) {
    params.push(b[key]);
    sets.push(`${columnMap[key]} = $${params.length}`);
  }
  sets.push("updated_at = NOW()");
  try {
    const result = await pool.query(
      `UPDATE branches SET ${sets.join(", ")} WHERE id = $1 RETURNING id`,
      params,
    );
    if (!result.rowCount) throw new AdminError("Branch not found.", 404, "NOT_FOUND");
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new AdminError("A branch with this code already exists.", 409, "DUPLICATE_BRANCH");
    }
    throw error;
  }
  await writeAuditLog({
    actorEmail,
    action: "update_branch",
    entityType: "branch",
    entityId: branchId,
    details: { changedFields: keys },
  });
  return { id: branchId };
}

export async function deleteBranch(branchId: string, actorEmail: string) {
  if (!isUuid(branchId)) throw new AdminError("Branch not found.", 404, "NOT_FOUND");
  const result = await pool.query(`DELETE FROM branches WHERE id = $1`, [branchId]);
  if (!result.rowCount) throw new AdminError("Branch not found.", 404, "NOT_FOUND");
  await writeAuditLog({
    actorEmail,
    action: "delete_branch",
    entityType: "branch",
    entityId: branchId,
  });
  return { id: branchId };
}
