import "server-only";

import { pool } from "@/lib/db";
import { AdminError } from "@/lib/admin/errors";
import { writeAuditLog } from "@/lib/admin/audit";
import { escapeLike, isUuid, type AdminPagination } from "@/lib/admin/core";
import { assertFinancePermission, type FinanceActor } from "@/lib/admin/finance-actor";
import {
  validateBankCreditInput,
  validateSettlementInput,
  type BankCreditInput,
  type SettlementInput,
} from "@/lib/finance-security";
import { paiseToCsvRupees, toCsv } from "@/lib/reports-core";

function iso(value: unknown): string | null {
  if (!value) return null;
  const date = new Date(value as string);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function isoDate(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const text = String(value);
  return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : iso(value)?.slice(0, 10) ?? null;
}

export type SettlementLineItemView = {
  id: string;
  settlementId: string;
  paymentId: string | null;
  gatewayPaymentId: string | null;
  orderReference: string | null;
  utr: string | null;
  amountPaise: number;
  feePaise: number;
  taxPaise: number;
  netPaise: number;
  createdAt: string;
  payment?: {
    id: string;
    providerPaymentId: string | null;
    status: string;
    utr: string | null;
    amountPaise: number;
    confirmedAt: string | null;
    reconciliationStatus: string | null;
  } | null;
};

export type GatewaySettlementView = {
  id: string;
  provider: string;
  settlementReference: string;
  providerSettlementId: string | null;
  status: string;
  grossAmountPaise: number;
  feePaise: number;
  taxPaise: number;
  netAmountPaise: number;
  currency: string;
  destinationBankAccountId: string | null;
  destinationAccountMasked: string | null;
  expectedCreditDate: string | null;
  settledAt: string | null;
  failedAt: string | null;
  failureReason: string | null;
  reportSource: string | null;
  reportReference: string | null;
  bankCreditId: string | null;
  bankCreditReference: string | null;
  bankCreditAmountPaise: number | null;
  bankCreditCreditedAt: string | null;
  notes: string | null;
  lineItemCount: number;
  lineGrossPaise: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

function mapSettlement(row: Record<string, unknown>): GatewaySettlementView {
  const last4 = row.destination_last4 ? String(row.destination_last4) : null;
  return {
    id: String(row.id),
    provider: String(row.provider),
    settlementReference: String(row.settlement_reference),
    providerSettlementId: row.provider_settlement_id ? String(row.provider_settlement_id) : null,
    status: String(row.status),
    grossAmountPaise: Number(row.gross_amount_paise ?? 0),
    feePaise: Number(row.fee_paise ?? 0),
    taxPaise: Number(row.tax_paise ?? 0),
    netAmountPaise: Number(row.net_amount_paise ?? 0),
    currency: String(row.currency ?? "INR"),
    destinationBankAccountId: row.destination_bank_account_id
      ? String(row.destination_bank_account_id)
      : null,
    destinationAccountMasked:
      row.destination_masked_snapshot
        ? String(row.destination_masked_snapshot)
        : last4
          ? `••••••${last4}`
          : null,
    expectedCreditDate: isoDate(row.expected_credit_date),
    settledAt: iso(row.settled_at),
    failedAt: iso(row.failed_at),
    failureReason: row.failure_reason ? String(row.failure_reason) : null,
    reportSource: row.report_source ? String(row.report_source) : null,
    reportReference: row.report_reference ? String(row.report_reference) : null,
    bankCreditId: row.bank_credit_id ? String(row.bank_credit_id) : null,
    bankCreditReference: row.bank_credit_reference ? String(row.bank_credit_reference) : null,
    bankCreditAmountPaise:
      row.bank_credit_amount_paise === null || row.bank_credit_amount_paise === undefined
        ? null
        : Number(row.bank_credit_amount_paise),
    bankCreditCreditedAt: iso(row.bank_credit_credited_at),
    notes: row.notes ? String(row.notes) : null,
    lineItemCount: Number(row.line_item_count ?? 0),
    lineGrossPaise: Number(row.line_gross_paise ?? 0),
    createdBy: String(row.created_by),
    createdAt: iso(row.created_at) ?? new Date().toISOString(),
    updatedAt: iso(row.updated_at) ?? new Date().toISOString(),
  };
}

function mapLineItem(row: Record<string, unknown>): SettlementLineItemView {
  return {
    id: String(row.id),
    settlementId: String(row.settlement_id),
    paymentId: row.payment_id ? String(row.payment_id) : null,
    gatewayPaymentId: row.gateway_payment_id ? String(row.gateway_payment_id) : null,
    orderReference: row.order_reference ? String(row.order_reference) : null,
    utr: row.utr ? String(row.utr) : null,
    amountPaise: Number(row.amount_paise ?? 0),
    feePaise: Number(row.fee_paise ?? 0),
    taxPaise: Number(row.tax_paise ?? 0),
    netPaise: Number(row.net_paise ?? 0),
    createdAt: iso(row.created_at) ?? new Date().toISOString(),
    ...(row.payment_row_id
      ? {
          payment: {
            id: String(row.payment_row_id),
            providerPaymentId: row.payment_provider_payment_id
              ? String(row.payment_provider_payment_id)
              : null,
            status: String(row.payment_status ?? ""),
            utr: row.payment_utr ? String(row.payment_utr) : null,
            amountPaise: Number(row.payment_amount_paise ?? 0),
            confirmedAt: iso(row.payment_confirmed_at),
            reconciliationStatus: row.payment_reconciliation_status
              ? String(row.payment_reconciliation_status)
              : null,
          },
        }
      : {}),
  };
}

export async function createGatewaySettlement(
  input: Record<string, unknown>,
  actor: FinanceActor,
): Promise<GatewaySettlementView> {
  assertFinancePermission(actor, "settlements:manage");
  const parsed = validateSettlementInput(input as Partial<SettlementInput>);
  if (!parsed.ok) {
    throw new AdminError(parsed.errors[0] ?? "Invalid settlement details.", 400, "INVALID_SETTLEMENT");
  }
  const value = parsed.value;

  const destinationId =
    typeof value.destinationBankAccountId === "string" && value.destinationBankAccountId
      ? value.destinationBankAccountId
      : null;
  if (destinationId && !isUuid(destinationId)) {
    throw new AdminError("Destination bank account not found.", 404, "NOT_FOUND");
  }
  for (const line of value.lineItems) {
    if (line.paymentId && !isUuid(line.paymentId)) {
      throw new AdminError("A settlement line points to an invalid payment.", 400, "INVALID_PAYMENT");
    }
  }
  const paymentIds = value.lineItems
    .map((line) => line.paymentId)
    .filter((id): id is string => Boolean(id));
  if (new Set(paymentIds).size !== paymentIds.length) {
    throw new AdminError("A payment can only appear once in a settlement.", 400, "DUPLICATE_PAYMENT_LINE");
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    let destinationMasked: string | null = null;
    if (destinationId) {
      const account = await client.query(
        `SELECT account_number_last4, verification_status, is_enabled
           FROM bank_accounts WHERE id = $1`,
        [destinationId],
      );
      if (!account.rowCount) {
        throw new AdminError("Destination bank account not found.", 404, "NOT_FOUND");
      }
      if (account.rows[0].verification_status !== "verified") {
        throw new AdminError(
          "Destination bank account must be independently verified before it can receive settlement records.",
          409,
          "DESTINATION_NOT_VERIFIED",
        );
      }
      if (account.rows[0].is_enabled !== true) {
        throw new AdminError(
          "Destination bank account is disabled and cannot receive settlement records.",
          409,
          "DESTINATION_DISABLED",
        );
      }
      destinationMasked = `••••••${String(account.rows[0].account_number_last4)}`;
    }

    const duplicateRef = await client.query(
      `SELECT id FROM gateway_settlements
        WHERE provider = 'youpi' AND LOWER(settlement_reference) = LOWER($1)
        LIMIT 1`,
      [value.settlementReference],
    );
    if (duplicateRef.rowCount) {
      throw new AdminError(
        "A settlement with this reference already exists. Duplicate settlement references are rejected.",
        409,
        "DUPLICATE_SETTLEMENT_REFERENCE",
      );
    }

    if (paymentIds.length > 0) {
      const existingPayments = await client.query(
        `SELECT id FROM payments WHERE id = ANY($1::uuid[])`,
        [paymentIds],
      );
      if (existingPayments.rowCount !== paymentIds.length) {
        throw new AdminError(
          "One or more settlement line payments do not exist in MMH.",
          400,
          "UNKNOWN_PAYMENT",
        );
      }
    }

    let inserted;
    try {
      inserted = await client.query(
        `INSERT INTO gateway_settlements (
           provider, settlement_reference, provider_settlement_id, status,
           gross_amount_paise, fee_paise, tax_paise, net_amount_paise, currency,
           destination_bank_account_id, destination_masked_snapshot,
           expected_credit_date, settled_at,
           failed_at, failure_reason, report_source, report_reference, notes,
           created_by, updated_by
         )
         VALUES (
           'youpi', $1, $2, $3::varchar, $4, $5, $6, $7, 'INR',
           $8, $9, $10, $11,
           CASE WHEN $3::text = 'failed' THEN NOW() ELSE NULL END,
           $12, $13, $14, $15, $16, $16
         )
         RETURNING *`,
        [
          value.settlementReference,
          typeof input.providerSettlementId === "string" && input.providerSettlementId.trim()
            ? input.providerSettlementId.trim().slice(0, 160)
            : null,
          value.status,
          value.grossAmountPaise,
          value.feePaise,
          value.taxPaise,
          value.netAmountPaise,
          destinationId,
          destinationMasked,
          value.expectedCreditDate,
          value.settledAt,
          typeof input.failureReason === "string" && input.failureReason.trim()
            ? input.failureReason.trim().slice(0, 1000)
            : null,
          value.reportSource,
          value.reportReference,
          value.notes,
          actor.email,
        ],
      );
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        throw new AdminError(
          "A settlement with this reference already exists.",
          409,
          "DUPLICATE_SETTLEMENT_REFERENCE",
        );
      }
      throw error;
    }

    const settlementId = String(inserted.rows[0].id);
    for (const line of value.lineItems) {
      try {
        await client.query(
          `INSERT INTO settlement_line_items (
             settlement_id, payment_id, gateway_payment_id, order_reference, utr,
             amount_paise, fee_paise, tax_paise, net_paise
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            settlementId,
            line.paymentId ?? null,
            line.gatewayPaymentId ?? null,
            line.orderReference ?? null,
            line.utr ?? null,
            line.amountPaise,
            line.feePaise ?? 0,
            line.taxPaise ?? 0,
            line.netPaise ?? line.amountPaise,
          ],
        );
      } catch (error) {
        if ((error as { code?: string }).code === "23505") {
          throw new AdminError(
            "A payment or gateway transaction in this settlement is already mapped to another settlement.",
            409,
            "DUPLICATE_PAYMENT_SETTLEMENT",
          );
        }
        throw error;
      }
    }

    await writeAuditLog(
      {
        actorEmail: actor.email,
        action: "settlement.created",
        entityType: "gateway_settlement",
        entityId: settlementId,
        details: {
          settlementReference: value.settlementReference,
          status: value.status,
          grossAmountPaise: value.grossAmountPaise,
          feePaise: value.feePaise,
          taxPaise: value.taxPaise,
          netAmountPaise: value.netAmountPaise,
          destinationAccountMasked: destinationMasked,
          lineItemCount: value.lineItems.length,
        },
      },
      client,
    );

    await client.query("COMMIT");
    const view = await getGatewaySettlement(settlementId);
    if (!view) throw new AdminError("Settlement could not be loaded.", 500);
    return view;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function listGatewaySettlements(input: {
  search?: string | null;
  status?: string | null;
  bankAccountId?: string | null;
  from?: string | null;
  to?: string | null;
  pagination: AdminPagination;
}): Promise<{
  items: GatewaySettlementView[];
  total: number;
  totals: {
    grossPaise: number;
    feePaise: number;
    taxPaise: number;
    netPaise: number;
  };
}> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (input.search) {
    params.push(`%${escapeLike(input.search)}%`);
    const idx = params.length;
    conditions.push(
      `(gs.settlement_reference ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(gs.provider_settlement_id, '') ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(gs.report_reference, '') ILIKE $${idx} ESCAPE '\\')`,
    );
  }
  if (input.status) {
    params.push(input.status);
    conditions.push(`gs.status = $${params.length}`);
  }
  if (input.bankAccountId && isUuid(input.bankAccountId)) {
    params.push(input.bankAccountId);
    conditions.push(`gs.destination_bank_account_id = $${params.length}`);
  }
  if (input.from) {
    params.push(input.from);
    conditions.push(`COALESCE(gs.settled_at, gs.created_at) >= $${params.length}::date`);
  }
  if (input.to) {
    params.push(input.to);
    conditions.push(`COALESCE(gs.settled_at, gs.created_at) < $${params.length}::date + INTERVAL '1 day'`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const countParams = [...params];
  const dataParams = [...params, input.pagination.pageSize, input.pagination.offset];

  const [rows, count, totals] = await Promise.all([
    pool.query(
      `SELECT gs.*,
              ba.account_number_last4 AS destination_last4,
              bc.credit_reference AS bank_credit_reference,
              bc.amount_paise AS bank_credit_amount_paise,
              bc.credited_at AS bank_credit_credited_at,
              (SELECT COUNT(*)::int FROM settlement_line_items li WHERE li.settlement_id = gs.id) AS line_item_count,
              (SELECT COALESCE(SUM(li.amount_paise), 0)::bigint FROM settlement_line_items li WHERE li.settlement_id = gs.id) AS line_gross_paise
         FROM gateway_settlements gs
         LEFT JOIN bank_accounts ba ON ba.id = gs.destination_bank_account_id
         LEFT JOIN bank_credits bc ON bc.id = gs.bank_credit_id
         ${where}
         ORDER BY COALESCE(gs.settled_at, gs.expected_credit_date, gs.created_at) DESC, gs.created_at DESC
         LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams,
    ),
    pool.query(
      `SELECT COUNT(*)::bigint AS total FROM gateway_settlements gs ${where}`,
      countParams,
    ),
    pool.query(
      `SELECT COALESCE(SUM(gs.gross_amount_paise), 0)::bigint AS gross,
              COALESCE(SUM(gs.fee_paise), 0)::bigint AS fee,
              COALESCE(SUM(gs.tax_paise), 0)::bigint AS tax,
              COALESCE(SUM(gs.net_amount_paise), 0)::bigint AS net
         FROM gateway_settlements gs ${where}`,
      countParams,
    ),
  ]);

  return {
    items: rows.rows.map(mapSettlement),
    total: Number(count.rows[0]?.total ?? 0),
    totals: {
      grossPaise: Number(totals.rows[0]?.gross ?? 0),
      feePaise: Number(totals.rows[0]?.fee ?? 0),
      taxPaise: Number(totals.rows[0]?.tax ?? 0),
      netPaise: Number(totals.rows[0]?.net ?? 0),
    },
  };
}

export async function getGatewaySettlement(id: string): Promise<
  (GatewaySettlementView & { lineItems: SettlementLineItemView[] }) | null
> {
  if (!isUuid(id)) return null;
  const result = await pool.query(
    `SELECT gs.*,
            ba.account_number_last4 AS destination_last4,
            bc.credit_reference AS bank_credit_reference,
            bc.amount_paise AS bank_credit_amount_paise,
            bc.credited_at AS bank_credit_credited_at,
            (SELECT COUNT(*)::int FROM settlement_line_items li WHERE li.settlement_id = gs.id) AS line_item_count,
            (SELECT COALESCE(SUM(li.amount_paise), 0)::bigint FROM settlement_line_items li WHERE li.settlement_id = gs.id) AS line_gross_paise
       FROM gateway_settlements gs
       LEFT JOIN bank_accounts ba ON ba.id = gs.destination_bank_account_id
       LEFT JOIN bank_credits bc ON bc.id = gs.bank_credit_id
      WHERE gs.id = $1`,
    [id],
  );
  if (!result.rowCount) return null;
  const lines = await pool.query(
    `SELECT li.*,
            p.id AS payment_row_id,
            p.provider_payment_id AS payment_provider_payment_id,
            p.status AS payment_status,
            p.utr AS payment_utr,
            p.amount_paise AS payment_amount_paise,
            p.confirmed_at AS payment_confirmed_at,
            p.reconciliation_status AS payment_reconciliation_status
       FROM settlement_line_items li
       LEFT JOIN payments p ON p.id = li.payment_id
      WHERE li.settlement_id = $1
      ORDER BY li.created_at ASC`,
    [id],
  );
  return {
    ...mapSettlement(result.rows[0]),
    lineItems: lines.rows.map(mapLineItem),
  };
}

export type BankCreditView = {
  id: string;
  bankAccountId: string;
  bankAccountMasked: string;
  bankName: string;
  creditReference: string;
  bankTransactionId: string | null;
  amountPaise: number;
  creditedAt: string;
  valueDate: string | null;
  narration: string | null;
  source: string;
  statementReference: string | null;
  importedBy: string;
  matchedSettlementId: string | null;
  matchedSettlementReference: string | null;
  createdAt: string;
};

export async function recordBankCredit(
  input: Record<string, unknown>,
  actor: FinanceActor,
): Promise<BankCreditView> {
  assertFinancePermission(actor, "settlements:manage");
  const parsed = validateBankCreditInput(input as Partial<BankCreditInput>);
  if (!parsed.ok) {
    throw new AdminError(parsed.errors[0] ?? "Invalid bank credit.", 400, "INVALID_BANK_CREDIT");
  }
  const value = parsed.value;
  if (!isUuid(value.bankAccountId)) {
    throw new AdminError("Bank account not found.", 404, "NOT_FOUND");
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const account = await client.query(
      `SELECT id, bank_name, account_number_last4 FROM bank_accounts WHERE id = $1`,
      [value.bankAccountId],
    );
    if (!account.rowCount) {
      throw new AdminError("Bank account not found.", 404, "NOT_FOUND");
    }
    if (value.bankTransactionId) {
      const duplicateTxn = await client.query(
        `SELECT id FROM bank_credits
          WHERE bank_account_id = $1 AND bank_transaction_id = $2
          LIMIT 1`,
        [value.bankAccountId, value.bankTransactionId],
      );
      if (duplicateTxn.rowCount) {
        throw new AdminError(
          "A bank credit with this bank transaction ID already exists for this account.",
          409,
          "DUPLICATE_BANK_TRANSACTION",
        );
      }
    }
    let inserted;
    try {
      inserted = await client.query(
        `INSERT INTO bank_credits (
           bank_account_id, credit_reference, bank_transaction_id, amount_paise,
           credited_at, value_date, narration, source, statement_reference, imported_by
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING *`,
        [
          value.bankAccountId,
          value.creditReference,
          value.bankTransactionId ?? null,
          value.amountPaise,
          value.creditedAt,
          value.valueDate ?? null,
          value.narration ?? null,
          value.source ?? "manual_entry",
          value.statementReference ?? null,
          actor.email,
        ],
      );
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        throw new AdminError(
          "A bank credit with this reference or transaction ID already exists for this account.",
          409,
          "DUPLICATE_BANK_CREDIT",
        );
      }
      throw error;
    }
    const row = inserted.rows[0];
    await writeAuditLog(
      {
        actorEmail: actor.email,
        action: "bank_credit.recorded",
        entityType: "bank_credit",
        entityId: String(row.id),
        details: {
          bankAccountId: value.bankAccountId,
          creditReference: value.creditReference,
          amountPaise: value.amountPaise,
          creditedAt: value.creditedAt,
          source: value.source ?? "manual_entry",
        },
      },
      client,
    );
    await client.query("COMMIT");
    return {
      id: String(row.id),
      bankAccountId: value.bankAccountId,
      bankAccountMasked: `••••••${String(account.rows[0].account_number_last4 ?? "0000")}`,
      bankName: String(account.rows[0].bank_name ?? ""),
      creditReference: value.creditReference,
      bankTransactionId: value.bankTransactionId ?? null,
      amountPaise: value.amountPaise,
      creditedAt: iso(row.credited_at) ?? new Date().toISOString(),
      valueDate: isoDate(row.value_date),
      narration: value.narration ?? null,
      source: value.source ?? "manual_entry",
      statementReference: value.statementReference ?? null,
      importedBy: actor.email,
      matchedSettlementId: null,
      matchedSettlementReference: null,
      createdAt: iso(row.created_at) ?? new Date().toISOString(),
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function listBankCredits(input: {
  search?: string | null;
  bankAccountId?: string | null;
  from?: string | null;
  to?: string | null;
  pagination: AdminPagination;
}): Promise<{ items: BankCreditView[]; total: number }> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (input.search) {
    params.push(`%${escapeLike(input.search)}%`);
    const idx = params.length;
    conditions.push(
      `(bc.credit_reference ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(bc.bank_transaction_id, '') ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(bc.narration, '') ILIKE $${idx} ESCAPE '\\')`,
    );
  }
  if (input.bankAccountId && isUuid(input.bankAccountId)) {
    params.push(input.bankAccountId);
    conditions.push(`bc.bank_account_id = $${params.length}`);
  }
  if (input.from) {
    params.push(input.from);
    conditions.push(`bc.credited_at >= $${params.length}::date`);
  }
  if (input.to) {
    params.push(input.to);
    conditions.push(`bc.credited_at < $${params.length}::date + INTERVAL '1 day'`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const countParams = [...params];
  const dataParams = [...params, input.pagination.pageSize, input.pagination.offset];
  const [rows, count] = await Promise.all([
    pool.query(
      `SELECT bc.*,
              ba.account_number_last4, ba.bank_name,
              gs.id AS matched_settlement_id,
              gs.settlement_reference AS matched_settlement_reference
         FROM bank_credits bc
         JOIN bank_accounts ba ON ba.id = bc.bank_account_id
         LEFT JOIN gateway_settlements gs ON gs.bank_credit_id = bc.id
         ${where}
         ORDER BY bc.credited_at DESC, bc.created_at DESC
         LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams,
    ),
    pool.query(
      `SELECT COUNT(*)::bigint AS total FROM bank_credits bc ${where}`,
      countParams,
    ),
  ]);
  return {
    total: Number(count.rows[0]?.total ?? 0),
    items: rows.rows.map((row) => ({
      id: String(row.id),
      bankAccountId: String(row.bank_account_id),
      bankAccountMasked: `••••••${String(row.account_number_last4 ?? "0000")}`,
      bankName: String(row.bank_name ?? ""),
      creditReference: String(row.credit_reference),
      bankTransactionId: row.bank_transaction_id ? String(row.bank_transaction_id) : null,
      amountPaise: Number(row.amount_paise ?? 0),
      creditedAt: iso(row.credited_at) ?? new Date().toISOString(),
      valueDate: isoDate(row.value_date),
      narration: row.narration ? String(row.narration) : null,
      source: String(row.source),
      statementReference: row.statement_reference ? String(row.statement_reference) : null,
      importedBy: String(row.imported_by),
      matchedSettlementId: row.matched_settlement_id ? String(row.matched_settlement_id) : null,
      matchedSettlementReference: row.matched_settlement_reference
        ? String(row.matched_settlement_reference)
        : null,
      createdAt: iso(row.created_at) ?? new Date().toISOString(),
    })),
  };
}

export type FinancialOverview = {
  range: { from: string; to: string; preset: string };
  grossCollectionsPaise: number;
  refundedPaise: number;
  netCollectionsPaise: number;
  paidPaymentCount: number;
  gatewayFeesPaise: number;
  gatewayTaxesPaise: number;
  gatewayNetPaise: number;
  settledAmountPaise: number;
  pendingAmountPaise: number;
  pendingCount: number;
  completedCount: number;
  failedAmountPaise: number;
  failedCount: number;
  bankCreditsTotalPaise: number;
  bankCreditsCount: number;
  bankCreditsReconciledPaise: number;
  bankCreditsReconciledCount: number;
  bankCreditsUnmatchedPaise: number;
  bankCreditsUnmatchedCount: number;
  openExceptionsCount: number;
  latestActivity: Array<{
    id: string;
    type: "settlement" | "bank_credit";
    reference: string;
    amountPaise: number;
    status: string;
    date: string;
    destinationMasked: string | null;
  }>;
};

export async function getFinancialOverview(input: {
  from: string;
  to: string;
  preset: string;
}): Promise<FinancialOverview> {
  const { from, to } = input;
  const [
    collections,
    settlementTotals,
    settlementCounts,
    credits,
    exceptions,
    activity,
  ] = await Promise.all([
    pool.query(
      `SELECT
         (SELECT COUNT(*)::int FROM payments
           WHERE status IN ('paid','refunded')
             AND COALESCE(confirmed_at, created_at) >= $1::date
             AND COALESCE(confirmed_at, created_at) < $2::date + INTERVAL '1 day') AS paid_count,
         (SELECT COALESCE(SUM(amount_paise), 0)::bigint FROM payments
           WHERE status IN ('paid','refunded')
             AND COALESCE(confirmed_at, created_at) >= $1::date
             AND COALESCE(confirmed_at, created_at) < $2::date + INTERVAL '1 day') AS gross_collections,
         (SELECT COALESCE(SUM(amount_paise), 0)::bigint FROM payment_refunds
           WHERE status = 'processed'
             AND COALESCE(processed_at, created_at) >= $1::date
             AND COALESCE(processed_at, created_at) < $2::date + INTERVAL '1 day') AS refunded`,
      [from, to],
    ),
    pool.query(
      `SELECT COALESCE(SUM(gross_amount_paise), 0)::bigint AS gross,
              COALESCE(SUM(fee_paise), 0)::bigint AS fee,
              COALESCE(SUM(tax_paise), 0)::bigint AS tax,
              COALESCE(SUM(net_amount_paise), 0)::bigint AS net,
              COALESCE(SUM(CASE WHEN status = 'completed' THEN net_amount_paise ELSE 0 END), 0)::bigint AS settled,
              COALESCE(SUM(CASE WHEN status IN ('pending','processing') THEN net_amount_paise ELSE 0 END), 0)::bigint AS pending,
              COALESCE(SUM(CASE WHEN status = 'failed' THEN net_amount_paise ELSE 0 END), 0)::bigint AS failed
         FROM gateway_settlements
        WHERE COALESCE(settled_at, created_at) >= $1::date
          AND COALESCE(settled_at, created_at) < $2::date + INTERVAL '1 day'`,
      [from, to],
    ),
    pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE status IN ('pending','processing'))::int AS pending_count,
         COUNT(*) FILTER (WHERE status = 'completed')::int AS completed_count,
         COUNT(*) FILTER (WHERE status = 'failed')::int AS failed_count
       FROM gateway_settlements
       WHERE COALESCE(settled_at, created_at) >= $1::date
         AND COALESCE(settled_at, created_at) < $2::date + INTERVAL '1 day'`,
      [from, to],
    ),
    pool.query(
      `SELECT
         COALESCE(SUM(bc.amount_paise), 0)::bigint AS total,
         COUNT(*)::int AS total_count,
         COALESCE(SUM(CASE WHEN gs.id IS NOT NULL THEN bc.amount_paise ELSE 0 END), 0)::bigint AS reconciled,
         COUNT(*) FILTER (WHERE gs.id IS NOT NULL)::int AS reconciled_count,
         COALESCE(SUM(CASE WHEN gs.id IS NULL THEN bc.amount_paise ELSE 0 END), 0)::bigint AS unmatched,
         COUNT(*) FILTER (WHERE gs.id IS NULL)::int AS unmatched_count
       FROM bank_credits bc
       LEFT JOIN gateway_settlements gs ON gs.bank_credit_id = bc.id
       WHERE bc.credited_at >= $1::date
         AND bc.credited_at < $2::date + INTERVAL '1 day'`,
      [from, to],
    ),
    pool.query(
      `SELECT COUNT(*)::int AS open_count FROM settlement_exceptions
        WHERE status IN ('open','under_review')`,
    ),
    pool.query(
      `SELECT * FROM (
         SELECT gs.id, 'settlement'::text AS type, gs.settlement_reference AS reference,
                gs.net_amount_paise AS amount_paise, gs.status,
                COALESCE(gs.settled_at, gs.created_at) AS activity_at,
                gs.destination_masked_snapshot AS destination_masked
           FROM gateway_settlements gs
         UNION ALL
         SELECT bc.id, 'bank_credit'::text AS type, bc.credit_reference AS reference,
                bc.amount_paise, 'credited'::text AS status,
                bc.credited_at AS activity_at,
                ('••••••' || ba.account_number_last4) AS destination_masked
           FROM bank_credits bc
           JOIN bank_accounts ba ON ba.id = bc.bank_account_id
       ) activity
       WHERE activity.activity_at >= $1::date
         AND activity.activity_at < $2::date + INTERVAL '1 day'
       ORDER BY activity_at DESC
       LIMIT 10`,
      [from, to],
    ),
  ]);

  const c = collections.rows[0] ?? {};
  const totals = settlementTotals.rows[0] ?? {};
  const counts = settlementCounts.rows[0] ?? {};
  const cr = credits.rows[0] ?? {};
  const gross = Number(c.gross_collections ?? 0);
  const refunded = Number(c.refunded ?? 0);

  return {
    range: { from, to, preset: input.preset },
    grossCollectionsPaise: gross,
    refundedPaise: refunded,
    netCollectionsPaise: Math.max(0, gross - refunded),
    paidPaymentCount: Number(c.paid_count ?? 0),
    gatewayFeesPaise: Number(totals.fee ?? 0),
    gatewayTaxesPaise: Number(totals.tax ?? 0),
    gatewayNetPaise: Number(totals.net ?? 0),
    settledAmountPaise: Number(totals.settled ?? 0),
    pendingAmountPaise: Number(totals.pending ?? 0),
    pendingCount: Number(counts.pending_count ?? 0),
    completedCount: Number(counts.completed_count ?? 0),
    failedAmountPaise: Number(totals.failed ?? 0),
    failedCount: Number(counts.failed_count ?? 0),
    bankCreditsTotalPaise: Number(cr.total ?? 0),
    bankCreditsCount: Number(cr.total_count ?? 0),
    bankCreditsReconciledPaise: Number(cr.reconciled ?? 0),
    bankCreditsReconciledCount: Number(cr.reconciled_count ?? 0),
    bankCreditsUnmatchedPaise: Number(cr.unmatched ?? 0),
    bankCreditsUnmatchedCount: Number(cr.unmatched_count ?? 0),
    openExceptionsCount: Number(exceptions.rows[0]?.open_count ?? 0),
    latestActivity: activity.rows.map((row) => ({
      id: String(row.id),
      type: row.type === "bank_credit" ? "bank_credit" : "settlement",
      reference: String(row.reference),
      amountPaise: Number(row.amount_paise ?? 0),
      status: String(row.status),
      date: iso(row.activity_at) ?? new Date().toISOString(),
      destinationMasked: row.destination_masked ? String(row.destination_masked) : null,
    })),
  };
}

export type FinancialExportType =
  | "settlements"
  | "settlement-lines"
  | "bank-credits"
  | "reconciliation"
  | "exceptions";

/**
 * Builds a financial CSV and records the export in the append-only audit log.
 * Every export is an auditable event because the file contains financial data.
 */
export async function exportFinancialCsv(input: {
  type: FinancialExportType;
  from: string;
  to: string;
  preset?: string | null;
  actorEmail: string;
}): Promise<{ filename: string; content: string }> {
  const file = await buildFinancialCsv({
    type: input.type,
    from: input.from,
    to: input.to,
  });
  await writeAuditLog({
    actorEmail: input.actorEmail,
    action: "finance.exported",
    entityType: "finance_export",
    entityId: null,
    details: {
      type: input.type,
      from: input.from,
      to: input.to,
      preset: input.preset ?? null,
    },
  });
  return file;
}

export async function buildFinancialCsv(input: {
  type: FinancialExportType;
  from: string;
  to: string;
}): Promise<{ filename: string; content: string }> {
  const stamp = `${input.from}_${input.to}`;
  if (input.type === "settlements") {
    const result = await pool.query(
      `SELECT gs.settlement_reference, gs.status, gs.gross_amount_paise,
              gs.fee_paise, gs.tax_paise, gs.net_amount_paise,
              gs.expected_credit_date, gs.settled_at,
              COALESCE(gs.destination_masked_snapshot,
                CASE WHEN ba.account_number_last4 IS NOT NULL THEN '••••••' || ba.account_number_last4 END) AS destination_masked,
              gs.report_source, gs.report_reference,
              bc.credit_reference AS bank_credit_reference,
              gs.created_at
         FROM gateway_settlements gs
         LEFT JOIN bank_accounts ba ON ba.id = gs.destination_bank_account_id
         LEFT JOIN bank_credits bc ON bc.id = gs.bank_credit_id
        WHERE COALESCE(gs.settled_at, gs.created_at) >= $1::date
          AND COALESCE(gs.settled_at, gs.created_at) < $2::date + INTERVAL '1 day'
        ORDER BY gs.created_at DESC`,
      [input.from, input.to],
    );
    return {
      filename: `settlements_${stamp}.csv`,
      content: toCsv(
        [
          "Settlement Reference",
          "Status",
          "Gross (INR)",
          "Fee (INR)",
          "Tax (INR)",
          "Net (INR)",
          "Expected Credit Date",
          "Settled At",
          "Destination (Masked)",
          "Report Source",
          "Report Reference",
          "Bank Credit Reference",
          "Created At",
        ],
        result.rows.map((row) => [
          row.settlement_reference,
          row.status,
          paiseToCsvRupees(Number(row.gross_amount_paise)),
          paiseToCsvRupees(Number(row.fee_paise)),
          paiseToCsvRupees(Number(row.tax_paise)),
          paiseToCsvRupees(Number(row.net_amount_paise)),
          isoDate(row.expected_credit_date) ?? "",
          row.settled_at ? new Date(row.settled_at).toISOString() : "",
          row.destination_masked ?? "",
          row.report_source ?? "",
          row.report_reference ?? "",
          row.bank_credit_reference ?? "",
          new Date(row.created_at).toISOString(),
        ]),
      ),
    };
  }

  if (input.type === "settlement-lines") {
    const result = await pool.query(
      `SELECT gs.settlement_reference, gs.status AS settlement_status,
              li.payment_id, p.provider_payment_id, li.gateway_payment_id,
              li.order_reference, li.utr, li.amount_paise, li.fee_paise,
              li.tax_paise, li.net_paise, p.status AS payment_status,
              p.amount_paise AS payment_amount_paise, li.created_at
         FROM settlement_line_items li
         JOIN gateway_settlements gs ON gs.id = li.settlement_id
         LEFT JOIN payments p ON p.id = li.payment_id
        WHERE COALESCE(gs.settled_at, gs.created_at) >= $1::date
          AND COALESCE(gs.settled_at, gs.created_at) < $2::date + INTERVAL '1 day'
        ORDER BY gs.created_at DESC, li.created_at ASC`,
      [input.from, input.to],
    );
    return {
      filename: `settlement-line-items_${stamp}.csv`,
      content: toCsv(
        [
          "Settlement Reference",
          "Settlement Status",
          "MMH Payment ID",
          "Gateway Payment ID",
          "Line Gateway Payment ID",
          "Order Reference",
          "UTR",
          "Line Amount (INR)",
          "Line Fee (INR)",
          "Line Tax (INR)",
          "Line Net (INR)",
          "MMH Payment Status",
          "MMH Payment Amount (INR)",
          "Created At",
        ],
        result.rows.map((row) => [
          row.settlement_reference,
          row.settlement_status,
          row.payment_id ?? "",
          row.provider_payment_id ?? "",
          row.gateway_payment_id ?? "",
          row.order_reference ?? "",
          row.utr ?? "",
          paiseToCsvRupees(Number(row.amount_paise)),
          paiseToCsvRupees(Number(row.fee_paise)),
          paiseToCsvRupees(Number(row.tax_paise)),
          paiseToCsvRupees(Number(row.net_paise)),
          row.payment_status ?? "",
          row.payment_amount_paise === null ? "" : paiseToCsvRupees(Number(row.payment_amount_paise)),
          new Date(row.created_at).toISOString(),
        ]),
      ),
    };
  }

  if (input.type === "bank-credits") {
    const result = await pool.query(
      `SELECT bc.credit_reference, bc.bank_transaction_id, bc.amount_paise,
              bc.credited_at, bc.value_date, bc.narration, bc.source,
              bc.statement_reference, bc.imported_by,
              '••••••' || ba.account_number_last4 AS destination_masked,
              ba.bank_name, gs.settlement_reference AS matched_settlement_reference
         FROM bank_credits bc
         JOIN bank_accounts ba ON ba.id = bc.bank_account_id
         LEFT JOIN gateway_settlements gs ON gs.bank_credit_id = bc.id
        WHERE bc.credited_at >= $1::date
          AND bc.credited_at < $2::date + INTERVAL '1 day'
        ORDER BY bc.credited_at DESC`,
      [input.from, input.to],
    );
    return {
      filename: `bank-credits_${stamp}.csv`,
      content: toCsv(
        [
          "Credit Reference",
          "Bank Transaction ID",
          "Amount (INR)",
          "Credited At",
          "Value Date",
          "Narration",
          "Source",
          "Statement Reference",
          "Imported By",
          "Destination (Masked)",
          "Bank",
          "Matched Settlement Reference",
        ],
        result.rows.map((row) => [
          row.credit_reference,
          row.bank_transaction_id ?? "",
          paiseToCsvRupees(Number(row.amount_paise)),
          new Date(row.credited_at).toISOString(),
          isoDate(row.value_date) ?? "",
          row.narration ?? "",
          row.source,
          row.statement_reference ?? "",
          row.imported_by,
          row.destination_masked ?? "",
          row.bank_name ?? "",
          row.matched_settlement_reference ?? "",
        ]),
      ),
    };
  }

  if (input.type === "exceptions") {
    const result = await pool.query(
      `SELECT exception_type, severity, status, title, description,
              expected_amount_paise, actual_amount_paise, difference_paise,
              resolution_action, resolution_notes, resolved_by, resolved_at,
              created_at
         FROM settlement_exceptions
        WHERE created_at >= $1::date
          AND created_at < $2::date + INTERVAL '1 day'
        ORDER BY created_at DESC`,
      [input.from, input.to],
    );
    return {
      filename: `settlement-exceptions_${stamp}.csv`,
      content: toCsv(
        [
          "Exception Type",
          "Severity",
          "Status",
          "Title",
          "Description",
          "Expected (INR)",
          "Actual (INR)",
          "Difference (INR)",
          "Resolution Action",
          "Resolution Notes",
          "Resolved By",
          "Resolved At",
          "Created At",
        ],
        result.rows.map((row) => [
          row.exception_type,
          row.severity,
          row.status,
          row.title,
          row.description,
          row.expected_amount_paise === null ? "" : paiseToCsvRupees(Number(row.expected_amount_paise)),
          row.actual_amount_paise === null ? "" : paiseToCsvRupees(Number(row.actual_amount_paise)),
          row.difference_paise === null ? "" : paiseToCsvRupees(Number(row.difference_paise)),
          row.resolution_action ?? "",
          row.resolution_notes ?? "",
          row.resolved_by ?? "",
          row.resolved_at ? new Date(row.resolved_at).toISOString() : "",
          new Date(row.created_at).toISOString(),
        ]),
      ),
    };
  }

  const result = await pool.query(
    `SELECT rr.reconciliation_type, rr.status, rr.expected_amount_paise,
            rr.actual_amount_paise, rr.difference_paise, rr.details,
            rr.created_at, r.range_from, r.range_to, r.created_by
       FROM reconciliation_records rr
       JOIN reconciliation_runs r ON r.id = rr.run_id
      WHERE rr.created_at >= $1::date
        AND rr.created_at < $2::date + INTERVAL '1 day'
      ORDER BY rr.created_at DESC`,
    [input.from, input.to],
  );
  return {
    filename: `reconciliation_${stamp}.csv`,
    content: toCsv(
      [
        "Type",
        "Status",
        "Expected (INR)",
        "Actual (INR)",
        "Difference (INR)",
        "Run From",
        "Run To",
        "Run By",
        "Details",
        "Created At",
      ],
      result.rows.map((row) => [
        row.reconciliation_type,
        row.status,
        row.expected_amount_paise === null ? "" : paiseToCsvRupees(Number(row.expected_amount_paise)),
        row.actual_amount_paise === null ? "" : paiseToCsvRupees(Number(row.actual_amount_paise)),
        row.difference_paise === null ? "" : paiseToCsvRupees(Number(row.difference_paise)),
        isoDate(row.range_from) ?? "",
        isoDate(row.range_to) ?? "",
        row.created_by ?? "",
        JSON.stringify(row.details ?? {}),
        new Date(row.created_at).toISOString(),
      ]),
    ),
  };
}

export async function linkSettlementBankCredit(input: {
  settlementId: string;
  bankCreditId: string;
  actor: FinanceActor;
}): Promise<void> {
  assertFinancePermission(input.actor, "reconciliation:resolve");
  if (!isUuid(input.settlementId) || !isUuid(input.bankCreditId)) {
    throw new AdminError("Settlement or bank credit not found.", 404, "NOT_FOUND");
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const settlement = await client.query(
      `SELECT id, settlement_reference, net_amount_paise, status,
              destination_bank_account_id, bank_credit_id
         FROM gateway_settlements WHERE id = $1 FOR UPDATE`,
      [input.settlementId],
    );
    if (!settlement.rowCount) throw new AdminError("Settlement not found.", 404, "NOT_FOUND");
    const settlementRow = settlement.rows[0];
    if (settlementRow.status !== "completed") {
      throw new AdminError(
        "Only a completed settlement can be linked to an actual bank credit.",
        409,
        "SETTLEMENT_NOT_COMPLETED",
      );
    }
    if (settlementRow.bank_credit_id && String(settlementRow.bank_credit_id) === input.bankCreditId) {
      await client.query("COMMIT");
      return;
    }
    if (settlementRow.bank_credit_id) {
      throw new AdminError(
        "This settlement is already linked to a different bank credit.",
        409,
        "SETTLEMENT_ALREADY_LINKED",
      );
    }
    const credit = await client.query(
      `SELECT id, credit_reference, amount_paise, bank_account_id FROM bank_credits WHERE id = $1 FOR UPDATE`,
      [input.bankCreditId],
    );
    if (!credit.rowCount) throw new AdminError("Bank credit not found.", 404, "NOT_FOUND");
    const creditRow = credit.rows[0];
    if (
      settlementRow.destination_bank_account_id &&
      String(creditRow.bank_account_id) !== String(settlementRow.destination_bank_account_id)
    ) {
      throw new AdminError(
        "The selected bank credit belongs to a different bank account than the settlement destination.",
        409,
        "WRONG_DESTINATION_ACCOUNT",
      );
    }
    if (
      (await client.query(`SELECT 1 FROM gateway_settlements WHERE bank_credit_id = $1 AND id <> $2`, [
        input.bankCreditId,
        input.settlementId,
      ])).rowCount
    ) {
      throw new AdminError("This bank credit is already matched to another settlement.", 409, "BANK_CREDIT_ALREADY_MATCHED");
    }
    try {
      await client.query(
        `UPDATE gateway_settlements SET bank_credit_id = $2, updated_by = $3, updated_at = NOW() WHERE id = $1`,
        [input.settlementId, input.bankCreditId, input.actor.email],
      );
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        throw new AdminError(
          "This bank credit is already matched to another settlement.",
          409,
          "BANK_CREDIT_ALREADY_MATCHED",
        );
      }
      throw error;
    }
    await writeAuditLog(
      {
        actorEmail: input.actor.email,
        action: "settlement.bank_credit_linked",
        entityType: "gateway_settlement",
        entityId: input.settlementId,
        details: {
          settlementReference: settlementRow.settlement_reference,
          bankCreditId: input.bankCreditId,
          creditReference: creditRow.credit_reference,
          expectedAmountPaise: Number(settlementRow.net_amount_paise),
          actualAmountPaise: Number(creditRow.amount_paise),
          destinationBankAccountId: settlementRow.destination_bank_account_id ?? null,
          creditBankAccountId: creditRow.bank_account_id,
        },
      },
      client,
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
