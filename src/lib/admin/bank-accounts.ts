import "server-only";

import type { PoolClient } from "pg";
import { pool } from "@/lib/db";
import { AdminError } from "@/lib/admin/errors";
import { writeAuditLog } from "@/lib/admin/audit";
import { isUuid } from "@/lib/admin/core";
import { assertFinancePermission, type FinanceActor } from "@/lib/admin/finance-actor";
import {
  maskAccountNumber,
  normalizeAccountNumber,
  normalizeIfsc,
  validateBankAccountInput,
  type BankAccountInput,
  type BankVerificationStatus,
} from "@/lib/finance-security";
import {
  computeAccountFingerprint,
  decryptAccountNumber,
  encryptAccountNumber,
  getProductionActivationGate,
} from "@/lib/server-encryption";

export type BankAccountView = {
  id: string;
  label: string;
  bankName: string;
  accountHolderName: string;
  accountNumberMasked: string;
  accountNumberLast4: string;
  ifscCode: string;
  branchName: string | null;
  accountType: string;
  upiVpa: string | null;
  verificationStatus: BankVerificationStatus;
  verifiedAt: string | null;
  verifiedBy: string | null;
  verificationMethod: string | null;
  verificationReference: string | null;
  isEnabled: boolean;
  isPrimary: boolean;
  settlementStatus: "not_configured" | "active" | "inactive";
  settlementActivatedAt: string | null;
  settlementActivatedBy: string | null;
  gatewayReceivingAccountRef: string | null;
  notes: string | null;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
};

export type BankVerificationHistoryRow = {
  id: string;
  action: string;
  method: string;
  evidenceReference: string | null;
  notes: string | null;
  performedBy: string;
  verifierName: string | null;
  createdAt: string;
};

export type BankAuditLogRow = {
  id: string;
  actorEmail: string | null;
  action: string;
  details: Record<string, unknown>;
  createdAt: string;
};

type BankAccountRow = Record<string, unknown>;

function iso(value: unknown): string | null {
  if (!value) return null;
  const date = new Date(value as string);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function mapBankAccount(row: BankAccountRow): BankAccountView {
  const last4 = String(row.account_number_last4 ?? "0000");
  return {
    id: String(row.id),
    label: String(row.label),
    bankName: String(row.bank_name),
    accountHolderName: String(row.account_holder_name),
    accountNumberMasked: `••••••${last4}`,
    accountNumberLast4: last4,
    ifscCode: String(row.ifsc_code),
    branchName: row.branch_name ? String(row.branch_name) : null,
    accountType: String(row.account_type),
    upiVpa: row.upi_vpa ? String(row.upi_vpa) : null,
    verificationStatus: String(row.verification_status) as BankVerificationStatus,
    verifiedAt: iso(row.verified_at),
    verifiedBy: row.verified_by ? String(row.verified_by) : null,
    verificationMethod: row.verification_method ? String(row.verification_method) : null,
    verificationReference: row.verification_reference ? String(row.verification_reference) : null,
    isEnabled: Boolean(row.is_enabled),
    isPrimary: Boolean(row.is_primary),
    settlementStatus: String(row.settlement_status) as BankAccountView["settlementStatus"],
    settlementActivatedAt: iso(row.settlement_activated_at),
    settlementActivatedBy: row.settlement_activated_by
      ? String(row.settlement_activated_by)
      : null,
    gatewayReceivingAccountRef: row.gateway_receiving_account_ref
      ? String(row.gateway_receiving_account_ref)
      : null,
    notes: row.notes ? String(row.notes) : null,
    createdBy: String(row.created_by),
    createdAt: iso(row.created_at) ?? new Date().toISOString(),
    updatedBy: String(row.updated_by),
    updatedAt: iso(row.updated_at) ?? new Date().toISOString(),
  };
}

async function logBankAudit(
  client: PoolClient,
  input: {
    accountId: string;
    actorEmail: string;
    action: string;
    details: Record<string, unknown>;
  },
): Promise<void> {
  // Details are always built from masked data. Never pass a full account number.
  await client.query(
    `INSERT INTO bank_account_audit_logs (bank_account_id, actor_email, action, details)
     VALUES ($1, $2, $3, $4::jsonb)`,
    [input.accountId, input.actorEmail, input.action, JSON.stringify(input.details)],
  );
  await writeAuditLog(
    {
      actorEmail: input.actorEmail,
      action: `bank_account.${input.action}`,
      entityType: "bank_account",
      entityId: input.accountId,
      details: input.details,
    },
    client,
  );
}

export async function listBankAccounts(): Promise<BankAccountView[]> {
  const result = await pool.query(
    `SELECT * FROM bank_accounts
      ORDER BY is_primary DESC, created_at DESC`,
  );
  return result.rows.map(mapBankAccount);
}

export async function getBankAccount(id: string): Promise<BankAccountView | null> {
  if (!isUuid(id)) return null;
  const result = await pool.query(`SELECT * FROM bank_accounts WHERE id = $1`, [id]);
  return result.rowCount ? mapBankAccount(result.rows[0]) : null;
}

export async function createBankAccount(
  input: Record<string, unknown>,
  actor: FinanceActor,
): Promise<BankAccountView> {
  assertFinancePermission(actor, "bank_accounts:add");
  const parsed = validateBankAccountInput(input as Partial<BankAccountInput>);
  if (!parsed.ok) {
    throw new AdminError(parsed.errors[0] ?? "Invalid bank account details.", 400, "INVALID_BANK_ACCOUNT");
  }
  const value = parsed.value;

  let encrypted: string;
  let fingerprint: string;
  try {
    encrypted = encryptAccountNumber(value.accountNumber);
    fingerprint = computeAccountFingerprint({
      ifsc: value.ifscCode,
      accountNumber: value.accountNumber,
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes("FINANCIAL_ENCRYPTION_KEY")) {
      throw new AdminError(
        "Financial encryption is not configured. Set FINANCIAL_ENCRYPTION_KEY.",
        503,
        "ENCRYPTION_NOT_CONFIGURED",
      );
    }
    throw error;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    let inserted;
    try {
      inserted = await client.query(
        `INSERT INTO bank_accounts (
           label, bank_name, account_holder_name, account_number_encrypted,
           account_number_last4, account_number_fingerprint, ifsc_code, branch_name,
           account_type, upi_vpa, notes, created_by, updated_by
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12)
         RETURNING *`,
        [
          value.label,
          value.bankName,
          value.accountHolderName,
          encrypted,
          value.accountNumber.slice(-4).padStart(4, "0"),
          fingerprint,
          value.ifscCode,
          value.branchName ?? null,
          value.accountType ?? "savings",
          value.upiVpa ?? null,
          value.notes ?? null,
          actor.email,
        ],
      );
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        throw new AdminError(
          "A bank account with these account number and IFSC details already exists.",
          409,
          "DUPLICATE_BANK_ACCOUNT",
        );
      }
      throw error;
    }

    const row = inserted.rows[0];
    await logBankAudit(client, {
      accountId: String(row.id),
      actorEmail: actor.email,
      action: "created",
      details: {
        bankName: value.bankName,
        accountLast4: String(row.account_number_last4),
        ifscCode: value.ifscCode,
        verificationStatus: "unverified",
        settlementStatus: "not_configured",
      },
    });
    await client.query("COMMIT");
    return mapBankAccount(row);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function updateBankAccount(
  id: string,
  input: Record<string, unknown>,
  actor: FinanceActor,
): Promise<BankAccountView> {
  assertFinancePermission(actor, "bank_accounts:edit");
  if (!isUuid(id)) throw new AdminError("Bank account not found.", 404, "NOT_FOUND");

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existingResult = await client.query(
      `SELECT * FROM bank_accounts WHERE id = $1 FOR UPDATE`,
      [id],
    );
    if (!existingResult.rowCount) {
      throw new AdminError("Bank account not found.", 404, "NOT_FOUND");
    }
    const existing = existingResult.rows[0];
    const existingAccountNumber = decryptAccountNumber(String(existing.account_number_encrypted));

    const providedAccountNumber = normalizeAccountNumber(input.accountNumber);
    const nextAccountNumber = providedAccountNumber || existingAccountNumber;
    const nextIfsc = input.ifscCode !== undefined
      ? normalizeIfsc(input.ifscCode)
      : String(existing.ifsc_code);

    const parsed = validateBankAccountInput({
      label: input.label !== undefined ? input.label : existing.label,
      bankName: input.bankName !== undefined ? input.bankName : existing.bank_name,
      accountHolderName:
        input.accountHolderName !== undefined
          ? input.accountHolderName
          : existing.account_holder_name,
      accountNumber: nextAccountNumber,
      ifscCode: nextIfsc,
      branchName: input.branchName !== undefined ? input.branchName : existing.branch_name,
      accountType: input.accountType !== undefined ? input.accountType : existing.account_type,
      upiVpa: input.upiVpa !== undefined ? input.upiVpa : existing.upi_vpa,
      notes: input.notes !== undefined ? input.notes : existing.notes,
    });
    if (!parsed.ok) {
      throw new AdminError(parsed.errors[0] ?? "Invalid bank account details.", 400, "INVALID_BANK_ACCOUNT");
    }
    const value = parsed.value;

    const accountChanged =
      nextAccountNumber !== existingAccountNumber || nextIfsc !== String(existing.ifsc_code);

    if (accountChanged && existing.settlement_status === "active") {
      assertFinancePermission(actor, "bank_accounts:activate");
    }

    const encrypted = accountChanged
      ? encryptAccountNumber(value.accountNumber)
      : String(existing.account_number_encrypted);
    const fingerprint = accountChanged
      ? computeAccountFingerprint({ ifsc: value.ifscCode, accountNumber: value.accountNumber })
      : String(existing.account_number_fingerprint);

    let updated;
    try {
      updated = await client.query(
        `UPDATE bank_accounts
            SET label = $2,
                bank_name = $3,
                account_holder_name = $4,
                account_number_encrypted = $5,
                account_number_last4 = $6,
                account_number_fingerprint = $7,
                ifsc_code = $8,
                branch_name = $9,
                account_type = $10,
                upi_vpa = $11,
                notes = $12,
                verification_status = CASE WHEN $13 THEN 'unverified' ELSE verification_status END,
                verified_at = CASE WHEN $13 THEN NULL ELSE verified_at END,
                verified_by = CASE WHEN $13 THEN NULL ELSE verified_by END,
                verification_method = CASE WHEN $13 THEN NULL ELSE verification_method END,
                verification_reference = CASE WHEN $13 THEN NULL ELSE verification_reference END,
                settlement_status = CASE
                  WHEN $13 AND settlement_status = 'active' THEN 'inactive'
                  ELSE settlement_status
                END,
                is_primary = CASE WHEN $13 THEN FALSE ELSE is_primary END,
                settlement_activated_at = CASE
                  WHEN $13 AND settlement_status = 'active' THEN NULL
                  ELSE settlement_activated_at
                END,
                settlement_activated_by = CASE
                  WHEN $13 AND settlement_status = 'active' THEN NULL
                  ELSE settlement_activated_by
                END,
                gateway_receiving_account_ref = CASE
                  WHEN $13 AND settlement_status = 'active' THEN NULL
                  ELSE gateway_receiving_account_ref
                END,
                updated_by = $14,
                updated_at = NOW()
          WHERE id = $1
          RETURNING *`,
        [
          id,
          value.label,
          value.bankName,
          value.accountHolderName,
          encrypted,
          value.accountNumber.slice(-4).padStart(4, "0"),
          fingerprint,
          value.ifscCode,
          value.branchName ?? null,
          value.accountType ?? "savings",
          value.upiVpa ?? null,
          value.notes ?? null,
          accountChanged,
          actor.email,
        ],
      );
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        throw new AdminError(
          "Another bank account already uses these account number and IFSC details.",
          409,
          "DUPLICATE_BANK_ACCOUNT",
        );
      }
      throw error;
    }

    const row = updated.rows[0];
    await logBankAudit(client, {
      accountId: id,
      actorEmail: actor.email,
      action: accountChanged ? "details_changed_reset_verification" : "updated",
      details: {
        bankName: value.bankName,
        accountLast4: String(row.account_number_last4),
        ifscCode: value.ifscCode,
        accountChanged,
        primaryCleared: accountChanged && Boolean(existing.is_primary),
        verificationStatus: String(row.verification_status),
        settlementStatus: String(row.settlement_status),
      },
    });
    await client.query("COMMIT");
    return mapBankAccount(row);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function setBankAccountEnabled(
  id: string,
  enabled: boolean,
  actor: FinanceActor,
): Promise<BankAccountView> {
  assertFinancePermission(actor, "bank_accounts:edit");
  if (!isUuid(id)) throw new AdminError("Bank account not found.", 404, "NOT_FOUND");

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existingResult = await client.query(
      `SELECT * FROM bank_accounts WHERE id = $1 FOR UPDATE`,
      [id],
    );
    if (!existingResult.rowCount) throw new AdminError("Bank account not found.", 404, "NOT_FOUND");
    const existing = existingResult.rows[0];

    const wasActiveSettlement = existing.settlement_status === "active";
    if (!enabled && wasActiveSettlement) {
      assertFinancePermission(actor, "bank_accounts:activate");
    }

    const updated = await client.query(
      `UPDATE bank_accounts
          SET is_enabled = $2,
              settlement_status = CASE
                WHEN $2 = FALSE AND settlement_status = 'active' THEN 'inactive'
                ELSE settlement_status
              END,
              settlement_activated_at = CASE
                WHEN $2 = FALSE AND settlement_status = 'active' THEN NULL
                ELSE settlement_activated_at
              END,
              settlement_activated_by = CASE
                WHEN $2 = FALSE AND settlement_status = 'active' THEN NULL
                ELSE settlement_activated_by
              END,
              gateway_receiving_account_ref = CASE
                WHEN $2 = FALSE AND settlement_status = 'active' THEN NULL
                ELSE gateway_receiving_account_ref
              END,
              is_primary = CASE WHEN $2 = FALSE THEN FALSE ELSE is_primary END,
              updated_by = $3,
              updated_at = NOW()
        WHERE id = $1
        RETURNING *`,
      [id, enabled, actor.email],
    );
    const row = updated.rows[0];
    await logBankAudit(client, {
      accountId: id,
      actorEmail: actor.email,
      action: enabled ? "enabled" : "disabled",
      details: {
        accountLast4: String(row.account_number_last4),
        enabled,
        settlementDeactivated: !enabled && wasActiveSettlement,
      },
    });
    await client.query("COMMIT");
    return mapBankAccount(row);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function recordBankAccountVerification(
  id: string,
  input: {
    status?: unknown;
    method?: unknown;
    evidenceReference?: unknown;
    notes?: unknown;
    verifierName?: unknown;
  },
  actor: FinanceActor,
): Promise<BankAccountView> {
  assertFinancePermission(actor, "bank_accounts:verify");
  if (!isUuid(id)) throw new AdminError("Bank account not found.", 404, "NOT_FOUND");

  const status = input.status === "verified" || input.status === "rejected" ? input.status : null;
  if (!status) {
    throw new AdminError("Verification status must be verified or rejected.", 400, "INVALID_VERIFICATION");
  }
  const method = typeof input.method === "string" ? input.method.trim() : "";
  if (method.length < 2 || method.length > 40) {
    throw new AdminError("Verification method is required (e.g. penny_drop, bank_statement, callback).", 400, "INVALID_VERIFICATION");
  }
  const evidenceReference =
    typeof input.evidenceReference === "string" ? input.evidenceReference.trim() : "";
  if (evidenceReference.length < 3 || evidenceReference.length > 240) {
    throw new AdminError("An independent verification reference is required.", 400, "INVALID_VERIFICATION");
  }
  const notes = typeof input.notes === "string" ? input.notes.trim().slice(0, 2000) : null;
  const verifierName =
    typeof input.verifierName === "string" && input.verifierName.trim()
      ? input.verifierName.trim().slice(0, 160)
      : null;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existingResult = await client.query(
      `SELECT * FROM bank_accounts WHERE id = $1 FOR UPDATE`,
      [id],
    );
    if (!existingResult.rowCount) throw new AdminError("Bank account not found.", 404, "NOT_FOUND");
    const existing = existingResult.rows[0];

    if (String(existing.created_by).toLowerCase() === actor.email.toLowerCase()) {
      throw new AdminError(
        "Independent verification required: the account creator cannot verify the same bank account.",
        403,
        "INDEPENDENT_VERIFICATION_REQUIRED",
      );
    }
    if (status === existing.verification_status) {
      throw new AdminError(
        `Bank account verification status is already ${status}.`,
        409,
        "VERIFICATION_CONFLICT",
      );
    }

    await client.query(
      `INSERT INTO bank_account_verifications (
         bank_account_id, action, method, evidence_reference, notes, performed_by, verifier_name
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [id, status, method, evidenceReference, notes, actor.email, verifierName],
    );

    const updated = await client.query(
      `UPDATE bank_accounts
          SET verification_status = $2::varchar,
              verified_at = CASE WHEN $2::text = 'verified' THEN NOW() ELSE NULL END,
              verified_by = CASE WHEN $2::text = 'verified' THEN $3 ELSE NULL END,
              verification_method = $5,
              verification_reference = $4,
              settlement_status = CASE
                WHEN $2::text = 'rejected' AND settlement_status = 'active' THEN 'inactive'
                ELSE settlement_status
              END,
              is_primary = CASE
                WHEN $2::text = 'rejected' THEN FALSE
                ELSE is_primary
              END,
              updated_by = $3,
              updated_at = NOW()
        WHERE id = $1
        RETURNING *`,
      [id, status, actor.email, evidenceReference, method],
    );
    const row = updated.rows[0];
    await logBankAudit(client, {
      accountId: id,
      actorEmail: actor.email,
      action: status === "verified" ? "verification_recorded" : "verification_rejected",
      details: {
        accountLast4: String(row.account_number_last4),
        status,
        method,
        evidenceReference,
        verifierName,
        settlementDeactivated: status === "rejected" && existing.settlement_status === "active",
        primaryCleared: status === "rejected" && Boolean(existing.is_primary),
      },
    });
    await client.query("COMMIT");
    return mapBankAccount(row);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function activateSettlementAccount(
  id: string,
  input: {
    confirm?: unknown;
    gatewayReceivingAccountRef?: unknown;
    notes?: unknown;
  },
  actor: FinanceActor,
): Promise<BankAccountView> {
  assertFinancePermission(actor, "bank_accounts:activate");
  if (!isUuid(id)) throw new AdminError("Bank account not found.", 404, "NOT_FOUND");
  if (input.confirm !== true) {
    throw new AdminError(
      "Explicit confirmation is required to activate the settlement account.",
      400,
      "CONFIRMATION_REQUIRED",
    );
  }

  const gate = getProductionActivationGate();
  if (!gate.activationAllowed) {
    throw new AdminError(
      "Production settlement account activation is locked. Independently verify the account and YOUPI-PG merchant receiving configuration, then set YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED=true before activating.",
      409,
      "PRODUCTION_ACTIVATION_LOCKED",
    );
  }

  const gatewayRef =
    typeof input.gatewayReceivingAccountRef === "string"
      ? input.gatewayReceivingAccountRef.trim()
      : "";
  if (gatewayRef.length < 3 || gatewayRef.length > 200) {
    throw new AdminError(
      "Record the YOUPI-PG receiving account reference/UPI ID configured manually at the gateway.",
      400,
      "GATEWAY_REFERENCE_REQUIRED",
    );
  }
  const notes = typeof input.notes === "string" ? input.notes.trim().slice(0, 2000) : null;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Only one settlement destination may be active at a time; serialise
    // activation changes to keep the partial unique index race-free.
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('mmh_bank_account_settlement'))`);
    const existingResult = await client.query(
      `SELECT * FROM bank_accounts
        WHERE id = $1 OR settlement_status = 'active'
        ORDER BY id
        FOR UPDATE`,
      [id],
    );
    const existing = existingResult.rows.find((row) => String(row.id) === id);
    if (!existing) throw new AdminError("Bank account not found.", 404, "NOT_FOUND");

    if (existing.verification_status !== "verified") {
      throw new AdminError(
        "Settlement activation requires independent bank account verification first.",
        409,
        "ACCOUNT_NOT_VERIFIED",
      );
    }
    if (existing.is_enabled !== true) {
      throw new AdminError(
        "Enable the bank account before activating settlement.",
        409,
        "ACCOUNT_DISABLED",
      );
    }

    const previous = existingResult.rows.filter(
      (row) => String(row.id) !== id && row.settlement_status === "active",
    );
    try {
      await client.query(
        `UPDATE bank_accounts
            SET settlement_status = 'inactive',
                settlement_activated_at = NULL,
                settlement_activated_by = NULL,
                gateway_receiving_account_ref = NULL,
                updated_by = $2,
                updated_at = NOW()
          WHERE settlement_status = 'active' AND id <> $1`,
        [id, actor.email],
      );
      const updated = await client.query(
        `UPDATE bank_accounts
            SET settlement_status = 'active',
                settlement_activated_at = NOW(),
                settlement_activated_by = $2,
                gateway_receiving_account_ref = $3,
                notes = COALESCE($4, notes),
                updated_by = $2,
                updated_at = NOW()
          WHERE id = $1
          RETURNING *`,
        [id, actor.email, gatewayRef, notes],
      );
      const row = updated.rows[0];
      await logBankAudit(client, {
        accountId: id,
        actorEmail: actor.email,
        action: "settlement_activated",
        details: {
          accountLast4: String(row.account_number_last4),
          gatewayReceivingAccountRef: gatewayRef,
          previouslyActiveAccounts: previous.length,
          notes,
        },
      });
      await client.query("COMMIT");
      return mapBankAccount(row);
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        throw new AdminError(
          "Another settlement account was activated concurrently. Reload and confirm the active account.",
          409,
          "SETTLEMENT_ACTIVATION_CONFLICT",
        );
      }
      throw error;
    }
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function deactivateSettlementAccount(
  id: string,
  input: { reason?: unknown },
  actor: FinanceActor,
): Promise<BankAccountView> {
  assertFinancePermission(actor, "bank_accounts:activate");
  if (!isUuid(id)) throw new AdminError("Bank account not found.", 404, "NOT_FOUND");
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason.length < 3) {
    throw new AdminError("A reason is required to deactivate settlement.", 400, "REASON_REQUIRED");
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existingResult = await client.query(
      `SELECT * FROM bank_accounts WHERE id = $1 FOR UPDATE`,
      [id],
    );
    if (!existingResult.rowCount) throw new AdminError("Bank account not found.", 404, "NOT_FOUND");
    const existing = existingResult.rows[0];
    if (existing.settlement_status !== "active") {
      throw new AdminError(
        "This bank account is not currently active for gateway settlement.",
        409,
        "NOT_ACTIVE_SETTLEMENT_ACCOUNT",
      );
    }
    const updated = await client.query(
      `UPDATE bank_accounts
          SET settlement_status = CASE
                WHEN settlement_status = 'active' THEN 'inactive'
                ELSE settlement_status
              END,
              settlement_activated_at = CASE
                WHEN settlement_status = 'active' THEN NULL
                ELSE settlement_activated_at
              END,
              settlement_activated_by = CASE
                WHEN settlement_status = 'active' THEN NULL
                ELSE settlement_activated_by
              END,
              gateway_receiving_account_ref = CASE
                WHEN settlement_status = 'active' THEN NULL
                ELSE gateway_receiving_account_ref
              END,
              updated_by = $2,
              updated_at = NOW()
        WHERE id = $1
        RETURNING *`,
      [id, actor.email],
    );
    const row = updated.rows[0];
    await logBankAudit(client, {
      accountId: id,
      actorEmail: actor.email,
      action: "settlement_deactivated",
      details: {
        accountLast4: String(row.account_number_last4),
        reason,
        settlementStatus: String(row.settlement_status),
      },
    });
    await client.query("COMMIT");
    return mapBankAccount(row);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function changePrimaryBankAccount(
  id: string,
  input: { confirm?: unknown; confirmationLast4?: unknown },
  actor: FinanceActor,
): Promise<BankAccountView> {
  assertFinancePermission(actor, "bank_accounts:change_primary");
  if (!isUuid(id)) throw new AdminError("Bank account not found.", 404, "NOT_FOUND");
  if (input.confirm !== true) {
    throw new AdminError(
      "Explicit confirmation is required to change the primary bank account.",
      400,
      "CONFIRMATION_REQUIRED",
    );
  }
  const last4 = typeof input.confirmationLast4 === "string" ? input.confirmationLast4.trim() : "";
  if (!/^\d{4}$/.test(last4)) {
    throw new AdminError("Enter the account's last 4 digits to confirm.", 400, "CONFIRMATION_REQUIRED");
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Serialise primary-account changes so concurrent requests cannot race the
    // single-primary partial unique index or deadlock on row locks.
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('mmh_bank_account_primary'))`);
    const existingResult = await client.query(
      `SELECT * FROM bank_accounts WHERE id = $1 FOR UPDATE`,
      [id],
    );
    if (!existingResult.rowCount) throw new AdminError("Bank account not found.", 404, "NOT_FOUND");
    const existing = existingResult.rows[0];
    if (String(existing.account_number_last4) !== last4) {
      throw new AdminError("Last 4 digits do not match this account.", 400, "CONFIRMATION_MISMATCH");
    }
    if (existing.verification_status !== "verified") {
      throw new AdminError("Only independently verified accounts can become primary.", 409, "ACCOUNT_NOT_VERIFIED");
    }
    if (existing.is_enabled !== true) {
      throw new AdminError("Only an enabled account can become primary.", 409, "ACCOUNT_DISABLED");
    }

    const previous = await client.query(
      `SELECT id FROM bank_accounts WHERE is_primary = TRUE AND id <> $1`,
      [id],
    );
    try {
      await client.query(
        `UPDATE bank_accounts
            SET is_primary = FALSE,
                updated_by = $2,
                updated_at = NOW()
          WHERE is_primary = TRUE AND id <> $1`,
        [id, actor.email],
      );
      const updated = await client.query(
        `UPDATE bank_accounts
            SET is_primary = TRUE,
                updated_by = $2,
                updated_at = NOW()
          WHERE id = $1
          RETURNING *`,
        [id, actor.email],
      );
      const row = updated.rows[0];
      await logBankAudit(client, {
        accountId: id,
        actorEmail: actor.email,
        action: "primary_changed",
        details: {
          accountLast4: String(row.account_number_last4),
          previouslyPrimaryAccounts: previous.rowCount ?? 0,
          confirmedWithLast4: last4,
        },
      });
      await client.query("COMMIT");
      return mapBankAccount(row);
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        throw new AdminError(
          "Primary account was changed concurrently. Reload and confirm the primary account.",
          409,
          "PRIMARY_CHANGE_CONFLICT",
        );
      }
      throw error;
    }
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function getBankAccountHistory(id: string): Promise<{
  verifications: BankVerificationHistoryRow[];
  auditLogs: BankAuditLogRow[];
}> {
  if (!isUuid(id)) throw new AdminError("Bank account not found.", 404, "NOT_FOUND");
  const [verifications, audits] = await Promise.all([
    pool.query(
      `SELECT * FROM bank_account_verifications
        WHERE bank_account_id = $1
        ORDER BY created_at DESC`,
      [id],
    ),
    pool.query(
      `SELECT * FROM bank_account_audit_logs
        WHERE bank_account_id = $1
        ORDER BY created_at DESC
        LIMIT 200`,
      [id],
    ),
  ]);
  return {
    verifications: verifications.rows.map((row) => ({
      id: String(row.id),
      action: String(row.action),
      method: String(row.method),
      evidenceReference: row.evidence_reference ? String(row.evidence_reference) : null,
      notes: row.notes ? String(row.notes) : null,
      performedBy: String(row.performed_by),
      verifierName: row.verifier_name ? String(row.verifier_name) : null,
      createdAt: iso(row.created_at) ?? new Date().toISOString(),
    })),
    auditLogs: audits.rows.map((row) => ({
      id: String(row.id),
      actorEmail: row.actor_email ? String(row.actor_email) : null,
      action: String(row.action),
      details: (row.details ?? {}) as Record<string, unknown>,
      createdAt: iso(row.created_at) ?? new Date().toISOString(),
    })),
  };
}

export function describeMaskedAccount(last4: string): string {
  return maskAccountNumber(last4);
}
