import "server-only";

import { pool } from "@/lib/db";
import { resolvePublicSignUpSetting } from "@/lib/rbac-core";

export type RegistrationSetting = {
  allowPublicSignUp: boolean;
};

export type QuotationDefaultSettings = {
  defaultGstPercent: number;
  defaultValidityDays: number;
  defaultTerms: string;
};

const DEFAULT_QUOTATION_SETTINGS: QuotationDefaultSettings = {
  defaultGstPercent: 18,
  defaultValidityDays: 15,
  defaultTerms:
    "1. Prices are valid for the stated validity period.\n2. Work commences upon confirmation of the initial milestone payment.\n3. Standard GST applies as specified per line item.",
};

async function readSettingRow<T>(
  key: string,
): Promise<{ value: T; updatedBy: string | null; updatedAt: string | null } | null> {
  try {
    const result = await pool.query<{
      value: T;
      updated_by: string | null;
      updated_at: string | null;
    }>(
      `SELECT value, updated_by, updated_at FROM platform_settings WHERE key = $1 LIMIT 1`,
      [key],
    );
    if (!result.rowCount) return null;
    const row = result.rows[0];
    return {
      value: row.value,
      updatedBy: row.updated_by,
      updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
    };
  } catch {
    return null;
  }
}

export async function isPublicSignUpEnabled(): Promise<boolean> {
  const row = await readSettingRow<RegistrationSetting>("registration");
  return resolvePublicSignUpSetting({
    envValue: process.env.ALLOW_PUBLIC_SIGNUP,
    dbOverride:
      typeof row?.value?.allowPublicSignUp === "boolean"
        ? row.value.allowPublicSignUp
        : null,
    dbUpdatedBy: row?.updatedBy ?? null,
  });
}

export async function getRegistrationSetting(): Promise<{
  allowPublicSignUp: boolean;
  envValue: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
}> {
  const row = await readSettingRow<RegistrationSetting>("registration");
  const allowPublicSignUp = resolvePublicSignUpSetting({
    envValue: process.env.ALLOW_PUBLIC_SIGNUP,
    dbOverride:
      typeof row?.value?.allowPublicSignUp === "boolean"
        ? row.value.allowPublicSignUp
        : null,
    dbUpdatedBy: row?.updatedBy ?? null,
  });

  return {
    allowPublicSignUp,
    envValue: process.env.ALLOW_PUBLIC_SIGNUP?.trim() || null,
    updatedBy: row?.updatedBy ?? null,
    updatedAt: row?.updatedAt ?? null,
  };
}

export async function getQuotationDefaultSettings(): Promise<QuotationDefaultSettings> {
  const row = await readSettingRow<Partial<QuotationDefaultSettings>>("quotation_defaults");
  if (!row?.value) return DEFAULT_QUOTATION_SETTINGS;

  return {
    defaultGstPercent:
      typeof row.value.defaultGstPercent === "number" && row.value.defaultGstPercent >= 0
        ? row.value.defaultGstPercent
        : DEFAULT_QUOTATION_SETTINGS.defaultGstPercent,
    defaultValidityDays:
      typeof row.value.defaultValidityDays === "number" && row.value.defaultValidityDays >= 1
        ? row.value.defaultValidityDays
        : DEFAULT_QUOTATION_SETTINGS.defaultValidityDays,
    defaultTerms:
      typeof row.value.defaultTerms === "string" && row.value.defaultTerms.trim()
        ? row.value.defaultTerms
        : DEFAULT_QUOTATION_SETTINGS.defaultTerms,
  };
}

export async function updatePlatformSetting(input: {
  key: string;
  value: Record<string, unknown>;
  actorEmail: string;
}): Promise<void> {
  await pool.query(
    `INSERT INTO platform_settings (key, value, updated_by, updated_at)
     VALUES ($1, $2::jsonb, $3, NOW())
     ON CONFLICT (key)
     DO UPDATE SET
       value = EXCLUDED.value,
       updated_by = EXCLUDED.updated_by,
       updated_at = NOW()`,
    [input.key, JSON.stringify(input.value), input.actorEmail],
  );

  await pool.query(
    `INSERT INTO audit_logs (actor_email, action, entity_type, entity_id, details)
     VALUES ($1, 'update_platform_setting', 'platform_setting', $2, $3::jsonb)`,
    [input.actorEmail, input.key, JSON.stringify(input.value)],
  );
}
