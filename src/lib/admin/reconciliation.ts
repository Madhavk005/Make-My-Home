import "server-only";

import { pool } from "@/lib/db";
import { AdminError } from "@/lib/admin/errors";
import { writeAuditLog } from "@/lib/admin/audit";
import { escapeLike, isUuid, type AdminPagination } from "@/lib/admin/core";
import { assertFinancePermission, type FinanceActor } from "@/lib/admin/finance-actor";
import {
  buildReconciliationFindings,
  type ReconciliationBankCredit,
  type ReconciliationLineItem,
  type ReconciliationPayment,
  type ReconciliationSettlement,
} from "@/lib/reconciliation-core";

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

function validDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime());
}

export type ReconciliationSummary = {
  paymentsChecked: number;
  settlementsChecked: number;
  bankCreditsChecked: number;
  findingsCount: number;
  matchedCount: number;
  exceptionsCreated: number;
  exceptionsUpdated: number;
  autoResolvedCount?: number;
  byType: Record<string, number>;
};

export type ReconciliationRunView = {
  id: string;
  rangeFrom: string;
  rangeTo: string;
  status: string;
  summary: ReconciliationSummary;
  createdBy: string;
  createdAt: string;
};

export type SettlementExceptionView = {
  id: string;
  dedupeKey: string;
  exceptionType: string;
  severity: string;
  status: string;
  title: string;
  description: string;
  paymentId: string | null;
  settlementId: string | null;
  lineItemId: string | null;
  bankCreditId: string | null;
  bankAccountId: string | null;
  expectedAmountPaise: number | null;
  actualAmountPaise: number | null;
  differencePaise: number | null;
  details: Record<string, unknown>;
  resolutionAction: string | null;
  resolutionNotes: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

function mapException(row: Record<string, unknown>): SettlementExceptionView {
  const numberOrNull = (value: unknown) =>
    value === null || value === undefined ? null : Number(value);
  return {
    id: String(row.id),
    dedupeKey: String(row.dedupe_key),
    exceptionType: String(row.exception_type),
    severity: String(row.severity),
    status: String(row.status),
    title: String(row.title),
    description: String(row.description),
    paymentId: row.payment_id ? String(row.payment_id) : null,
    settlementId: row.settlement_id ? String(row.settlement_id) : null,
    lineItemId: row.line_item_id ? String(row.line_item_id) : null,
    bankCreditId: row.bank_credit_id ? String(row.bank_credit_id) : null,
    bankAccountId: row.bank_account_id ? String(row.bank_account_id) : null,
    expectedAmountPaise: numberOrNull(row.expected_amount_paise),
    actualAmountPaise: numberOrNull(row.actual_amount_paise),
    differencePaise: numberOrNull(row.difference_paise),
    details: (row.details ?? {}) as Record<string, unknown>,
    resolutionAction: row.resolution_action ? String(row.resolution_action) : null,
    resolutionNotes: row.resolution_notes ? String(row.resolution_notes) : null,
    resolvedBy: row.resolved_by ? String(row.resolved_by) : null,
    resolvedAt: iso(row.resolved_at),
    createdAt: iso(row.created_at) ?? new Date().toISOString(),
    updatedAt: iso(row.updated_at) ?? new Date().toISOString(),
  };
}

function mapRun(row: Record<string, unknown>): ReconciliationRunView {
  const rawSummary = (row.summary ?? {}) as Partial<ReconciliationSummary>;
  return {
    id: String(row.id),
    rangeFrom: isoDate(row.range_from) ?? "",
    rangeTo: isoDate(row.range_to) ?? "",
    status: String(row.status),
    summary: {
      paymentsChecked: Number(rawSummary.paymentsChecked ?? 0),
      settlementsChecked: Number(rawSummary.settlementsChecked ?? 0),
      bankCreditsChecked: Number(rawSummary.bankCreditsChecked ?? 0),
      findingsCount: Number(rawSummary.findingsCount ?? 0),
      matchedCount: Number(rawSummary.matchedCount ?? 0),
      exceptionsCreated: Number(rawSummary.exceptionsCreated ?? 0),
      exceptionsUpdated: Number(rawSummary.exceptionsUpdated ?? 0),
      autoResolvedCount: Number(rawSummary.autoResolvedCount ?? 0),
      byType: (rawSummary.byType ?? {}) as Record<string, number>,
    },
    createdBy: String(row.created_by),
    createdAt: iso(row.created_at) ?? new Date().toISOString(),
  };
}

export async function runReconciliation(input: {
  from: string;
  to: string;
  actor: FinanceActor;
}): Promise<{ run: ReconciliationRunView; summary: ReconciliationSummary }> {
  assertFinancePermission(input.actor, "reconciliation:resolve");
  if (!validDate(input.from) || !validDate(input.to)) {
    throw new AdminError("Reconciliation requires valid from and to dates (YYYY-MM-DD).", 400, "INVALID_RANGE");
  }
  if (input.from > input.to) {
    throw new AdminError("From date cannot be after to date.", 400, "INVALID_RANGE");
  }

  const [
    paymentsResult,
    settlementsResult,
    lineItemsResult,
    creditsResult,
    activeAccountResult,
  ] = await Promise.all([
    pool.query(
      `SELECT id, provider_payment_id, amount_paise, status, utr
         FROM payments
        WHERE status IN ('paid', 'refunded')
          AND COALESCE(confirmed_at, created_at) < $1::date + INTERVAL '1 day'
        ORDER BY created_at ASC`,
      [input.to],
    ),
    pool.query(
      `SELECT id, settlement_reference, provider, status, gross_amount_paise,
              fee_paise, tax_paise, net_amount_paise,
              destination_bank_account_id, bank_credit_id, settled_at
         FROM gateway_settlements
        WHERE created_at < $1::date + INTERVAL '1 day'
        ORDER BY created_at ASC`,
      [input.to],
    ),
    pool.query(
      `SELECT li.id, li.settlement_id, gs.settlement_reference,
              gs.status AS settlement_status,
              gs.gross_amount_paise AS settlement_gross_paise,
              gs.fee_paise AS settlement_fee_paise,
              gs.tax_paise AS settlement_tax_paise,
              gs.net_amount_paise AS settlement_net_paise,
              gs.bank_credit_id AS settlement_bank_credit_id,
              gs.destination_bank_account_id AS settlement_bank_account_id,
              li.payment_id, li.gateway_payment_id, li.amount_paise,
              li.fee_paise, li.tax_paise, li.net_paise
         FROM settlement_line_items li
         JOIN gateway_settlements gs ON gs.id = li.settlement_id
        WHERE gs.created_at < $1::date + INTERVAL '1 day'`,
      [input.to],
    ),
    pool.query(
      // Reconciliation is cumulative "as of" the end of the range so older
      // exceptions are never auto-resolved merely because a narrow window was
      // selected.
      `SELECT id, bank_account_id, credit_reference, amount_paise, credited_at
         FROM bank_credits
        WHERE credited_at < $1::date + INTERVAL '1 day'
        ORDER BY credited_at ASC`,
      [input.to],
    ),
    pool.query(
      `SELECT id FROM bank_accounts
        WHERE settlement_status = 'active'
        ORDER BY settlement_activated_at DESC NULLS LAST
        LIMIT 1`,
    ),
  ]);

  const payments: ReconciliationPayment[] = paymentsResult.rows.map((row) => ({
    id: String(row.id),
    providerPaymentId: row.provider_payment_id ? String(row.provider_payment_id) : null,
    amountPaise: Number(row.amount_paise ?? 0),
    status: String(row.status),
    utr: row.utr ? String(row.utr) : null,
  }));
  const settlements: ReconciliationSettlement[] = settlementsResult.rows.map((row) => ({
    id: String(row.id),
    settlementReference: String(row.settlement_reference),
    provider: String(row.provider),
    status: String(row.status),
    grossAmountPaise: Number(row.gross_amount_paise ?? 0),
    feePaise: Number(row.fee_paise ?? 0),
    taxPaise: Number(row.tax_paise ?? 0),
    netAmountPaise: Number(row.net_amount_paise ?? 0),
    destinationBankAccountId: row.destination_bank_account_id
      ? String(row.destination_bank_account_id)
      : null,
    bankCreditId: row.bank_credit_id ? String(row.bank_credit_id) : null,
    settledAt: iso(row.settled_at),
  }));
  const lineItems: ReconciliationLineItem[] = lineItemsResult.rows.map((row) => ({
    id: String(row.id),
    settlementId: String(row.settlement_id),
    settlementReference: String(row.settlement_reference),
    settlementStatus: String(row.settlement_status),
    settlementGrossPaise: Number(row.settlement_gross_paise ?? 0),
    settlementFeePaise: Number(row.settlement_fee_paise ?? 0),
    settlementTaxPaise: Number(row.settlement_tax_paise ?? 0),
    settlementNetPaise: Number(row.settlement_net_paise ?? 0),
    settlementBankCreditId: row.settlement_bank_credit_id
      ? String(row.settlement_bank_credit_id)
      : null,
    settlementBankAccountId: row.settlement_bank_account_id
      ? String(row.settlement_bank_account_id)
      : null,
    paymentId: row.payment_id ? String(row.payment_id) : null,
    gatewayPaymentId: row.gateway_payment_id ? String(row.gateway_payment_id) : null,
    amountPaise: Number(row.amount_paise ?? 0),
    feePaise: Number(row.fee_paise ?? 0),
    taxPaise: Number(row.tax_paise ?? 0),
    netPaise: Number(row.net_paise ?? 0),
  }));
  const bankCredits: ReconciliationBankCredit[] = creditsResult.rows.map((row) => ({
    id: String(row.id),
    bankAccountId: String(row.bank_account_id),
    creditReference: String(row.credit_reference),
    amountPaise: Number(row.amount_paise ?? 0),
    creditedAt: iso(row.credited_at) ?? "",
  }));
  const activeSettlementAccountId = activeAccountResult.rows[0]
    ? String(activeAccountResult.rows[0].id)
    : null;

  const findings = buildReconciliationFindings({
    payments,
    lineItems,
    settlements,
    bankCredits,
    activeSettlementAccountId,
  });

  const byType: Record<string, number> = {};
  for (const finding of findings) {
    byType[finding.exceptionType] = (byType[finding.exceptionType] ?? 0) + 1;
  }

  const linePaymentIds = new Set(
    lineItems.map((item) => item.paymentId).filter((id): id is string => Boolean(id)),
  );
  const matchedPayments = payments.filter((payment) => linePaymentIds.has(payment.id)).length;
  const matchedCredits = bankCredits.filter((credit) =>
    settlements.some((settlement) => settlement.bankCreditId === credit.id),
  ).length;

  const client = await pool.connect();
  let exceptionsCreated = 0;
  let exceptionsUpdated = 0;
  let autoResolvedCount = 0;
  try {
    await client.query("BEGIN");
    // Serialise reconciliation runs so concurrent invocations cannot race the
    // open-exception dedupe index or create duplicate records.
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('mmh_reconciliation_run'))`);
    const runResult = await client.query(
      `INSERT INTO reconciliation_runs (range_from, range_to, status, summary, created_by)
       VALUES ($1, $2, 'running', '{}'::jsonb, $3)
       RETURNING *`,
      [input.from, input.to, input.actor.email],
    );
    const runId = String(runResult.rows[0].id);

    for (const finding of findings) {
      const recordStatus =
        finding.exceptionType === "duplicate_settlement_reference"
          ? "duplicate"
          : finding.exceptionType === "unmatched_bank_credit" && !finding.settlementId
            ? "unmatched"
            : "discrepancy";
      await client.query(
        `INSERT INTO reconciliation_records (
           run_id, reconciliation_type, status, payment_id, settlement_id,
           line_item_id, bank_credit_id, bank_account_id,
           expected_amount_paise, actual_amount_paise, difference_paise, details
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb)`,
        [
          runId,
          finding.exceptionType,
          recordStatus,
          finding.paymentId ?? null,
          finding.settlementId ?? null,
          finding.lineItemId ?? null,
          finding.bankCreditId ?? null,
          finding.bankAccountId ?? null,
          finding.expectedAmountPaise ?? null,
          finding.actualAmountPaise ?? null,
          finding.differencePaise ?? null,
          JSON.stringify({ ...finding.details, title: finding.title, severity: finding.severity }),
        ],
      );

      const existing = await client.query(
        `SELECT id FROM settlement_exceptions
          WHERE dedupe_key = $1 AND status IN ('open', 'under_review')
          LIMIT 1`,
        [finding.dedupeKey],
      );
      if (existing.rowCount) {
        exceptionsUpdated += 1;
        await client.query(
          `UPDATE settlement_exceptions
              SET severity = $2,
                  title = $3,
                  description = $4,
                  expected_amount_paise = $5,
                  actual_amount_paise = $6,
                  difference_paise = $7,
                  details = $8::jsonb,
                  updated_at = NOW()
            WHERE id = $1`,
          [
            existing.rows[0].id,
            finding.severity,
            finding.title,
            finding.description,
            finding.expectedAmountPaise ?? null,
            finding.actualAmountPaise ?? null,
            finding.differencePaise ?? null,
            JSON.stringify(finding.details),
          ],
        );
      } else {
        exceptionsCreated += 1;
        const inserted = await client.query(
          `INSERT INTO settlement_exceptions (
             dedupe_key, exception_type, severity, status, title, description,
             payment_id, settlement_id, line_item_id, bank_credit_id, bank_account_id,
             expected_amount_paise, actual_amount_paise, difference_paise, details, created_by
           )
           VALUES ($1, $2, $3, 'open', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, $15)
           RETURNING id`,
          [
            finding.dedupeKey,
            finding.exceptionType,
            finding.severity,
            finding.title,
            finding.description,
            finding.paymentId ?? null,
            finding.settlementId ?? null,
            finding.lineItemId ?? null,
            finding.bankCreditId ?? null,
            finding.bankAccountId ?? null,
            finding.expectedAmountPaise ?? null,
            finding.actualAmountPaise ?? null,
            finding.differencePaise ?? null,
            JSON.stringify(finding.details),
            input.actor.email,
          ],
        );
        await client.query(
          `INSERT INTO settlement_exception_events (exception_id, event_type, actor_email, notes)
           VALUES ($1, 'created', $2, $3)`,
          [inserted.rows[0].id, input.actor.email, finding.description],
        );
      }
    }

    // Close previously open exceptions whose condition is no longer detected.
    // Exceptions under active human review are left to the reviewer, and
    // exceptions created after this run's "as of" date are never touched by a
    // historical run.
    const activeKeys = new Set(findings.map((finding) => finding.dedupeKey));
    const stale = await client.query(
      `SELECT id, dedupe_key, exception_type FROM settlement_exceptions
        WHERE status = 'open'
          AND created_at < $1::date + INTERVAL '1 day'
        FOR UPDATE`,
      [input.to],
    );
    for (const row of stale.rows) {
      if (activeKeys.has(String(row.dedupe_key))) continue;
      autoResolvedCount += 1;
      await client.query(
        `UPDATE settlement_exceptions
            SET status = 'resolved',
                resolution_action = 'condition_cleared_on_reconciliation',
                resolution_notes = 'Reconciliation re-run no longer detected this discrepancy.',
                resolved_by = 'system:reconciliation',
                resolved_at = NOW(),
                updated_at = NOW()
          WHERE id = $1`,
        [row.id],
      );
      await client.query(
        `INSERT INTO settlement_exception_events (exception_id, event_type, actor_email, notes)
         VALUES ($1, 'auto_resolved', $2, $3)`,
        [
          row.id,
          input.actor.email,
          'Reconciliation re-run no longer detected this discrepancy.',
        ],
      );
      await writeAuditLog(
        {
          actorEmail: input.actor.email,
          action: "reconciliation.exception_auto_resolved",
          entityType: "settlement_exception",
          entityId: String(row.id),
          details: {
            exceptionType: String(row.exception_type),
            dedupeKey: String(row.dedupe_key),
            resolutionAction: "condition_cleared_on_reconciliation",
          },
        },
        client,
      );
    }

    // Record matched pairs so the run itself is auditable.
    const matchedCreditsRows = bankCredits.filter((credit) =>
      settlements.some(
        (settlement) =>
          settlement.bankCreditId === credit.id &&
          !findings.some(
            (finding) =>
              finding.settlementId === settlement.id &&
              finding.bankCreditId === credit.id,
          ),
      ),
    );
    for (const credit of matchedCreditsRows) {
      const settlement = settlements.find((item) => item.bankCreditId === credit.id);
      if (!settlement) continue;
      await client.query(
        `INSERT INTO reconciliation_records (
           run_id, reconciliation_type, status, settlement_id, bank_credit_id,
           bank_account_id, expected_amount_paise, actual_amount_paise, difference_paise, details
         )
         VALUES ($1, 'settlement_bank_match', 'matched', $2, $3, $4, $5, $6, $7, $8::jsonb)`,
        [
          runId,
          settlement.id,
          credit.id,
          credit.bankAccountId,
          settlement.netAmountPaise,
          credit.amountPaise,
          credit.amountPaise - settlement.netAmountPaise,
          JSON.stringify({ settlementReference: settlement.settlementReference }),
        ],
      );
    }

    const summary: ReconciliationSummary = {
      paymentsChecked: payments.length,
      settlementsChecked: settlements.length,
      bankCreditsChecked: bankCredits.length,
      findingsCount: findings.length,
      matchedCount: matchedPayments + matchedCredits,
      exceptionsCreated,
      exceptionsUpdated,
      autoResolvedCount,
      byType,
    };

    const updatedRun = await client.query(
      `UPDATE reconciliation_runs
          SET status = 'completed', summary = $2::jsonb
        WHERE id = $1
        RETURNING *`,
      [runId, JSON.stringify(summary)],
    );

    await writeAuditLog(
      {
        actorEmail: input.actor.email,
        action: "reconciliation.run_completed",
        entityType: "reconciliation_run",
        entityId: runId,
        details: { rangeFrom: input.from, rangeTo: input.to, summary },
      },
      client,
    );

    await client.query("COMMIT");
    return { run: mapRun(updatedRun.rows[0]), summary };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function listReconciliationRuns(limit = 20): Promise<ReconciliationRunView[]> {
  const result = await pool.query(
    `SELECT * FROM reconciliation_runs
      ORDER BY created_at DESC
      LIMIT $1`,
    [Math.min(Math.max(limit, 1), 100)],
  );
  return result.rows.map(mapRun);
}

export async function listSettlementExceptions(input: {
  status?: string | null;
  type?: string | null;
  severity?: string | null;
  search?: string | null;
  pagination: AdminPagination;
}): Promise<{
  items: SettlementExceptionView[];
  total: number;
  counts: { open: number; under_review: number; resolved: number };
}> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (input.status) {
    params.push(input.status);
    conditions.push(`status = $${params.length}`);
  }
  if (input.type) {
    params.push(input.type);
    conditions.push(`exception_type = $${params.length}`);
  }
  if (input.severity) {
    params.push(input.severity);
    conditions.push(`severity = $${params.length}`);
  }
  if (input.search) {
    params.push(`%${escapeLike(input.search)}%`);
    const idx = params.length;
    conditions.push(
      `(title ILIKE $${idx} ESCAPE '\\' OR description ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(dedupe_key, '') ILIKE $${idx} ESCAPE '\\')`,
    );
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const countParams = [...params];
  const dataParams = [...params, input.pagination.pageSize, input.pagination.offset];
  const [rows, count, counts] = await Promise.all([
    pool.query(
      `SELECT * FROM settlement_exceptions
        ${where}
        ORDER BY CASE status WHEN 'open' THEN 0 WHEN 'under_review' THEN 1 ELSE 2 END,
                 CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
                 created_at DESC
        LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams,
    ),
    pool.query(`SELECT COUNT(*)::bigint AS total FROM settlement_exceptions ${where}`, countParams),
    pool.query(
      `SELECT COUNT(*) FILTER (WHERE status = 'open')::int AS open,
              COUNT(*) FILTER (WHERE status = 'under_review')::int AS under_review,
              COUNT(*) FILTER (WHERE status = 'resolved')::int AS resolved
         FROM settlement_exceptions`,
    ),
  ]);
  const c = counts.rows[0] ?? {};
  return {
    total: Number(count.rows[0]?.total ?? 0),
    items: rows.rows.map(mapException),
    counts: {
      open: Number(c.open ?? 0),
      under_review: Number(c.under_review ?? 0),
      resolved: Number(c.resolved ?? 0),
    },
  };
}

export async function getSettlementException(id: string): Promise<{
  exception: SettlementExceptionView;
  events: Array<{
    id: string;
    eventType: string;
    actorEmail: string;
    notes: string | null;
    details: Record<string, unknown>;
    createdAt: string;
  }>;
} | null> {
  if (!isUuid(id)) return null;
  const result = await pool.query(`SELECT * FROM settlement_exceptions WHERE id = $1`, [id]);
  if (!result.rowCount) return null;
  const events = await pool.query(
    `SELECT * FROM settlement_exception_events
      WHERE exception_id = $1
      ORDER BY created_at ASC`,
    [id],
  );
  return {
    exception: mapException(result.rows[0]),
    events: events.rows.map((row) => ({
      id: String(row.id),
      eventType: String(row.event_type),
      actorEmail: String(row.actor_email),
      notes: row.notes ? String(row.notes) : null,
      details: (row.details ?? {}) as Record<string, unknown>,
      createdAt: iso(row.created_at) ?? new Date().toISOString(),
    })),
  };
}

export async function updateSettlementException(input: {
  id: string;
  action: "start_review" | "resolve";
  resolutionAction?: string | null;
  notes?: string | null;
  actor: FinanceActor;
}): Promise<SettlementExceptionView> {
  assertFinancePermission(input.actor, "reconciliation:resolve");
  if (!isUuid(input.id)) throw new AdminError("Exception not found.", 404, "NOT_FOUND");
  const notes = typeof input.notes === "string" ? input.notes.trim() : "";
  if (input.action === "resolve" && notes.length < 3) {
    throw new AdminError(
      "Resolution notes are required to resolve a reconciliation exception.",
      400,
      "RESOLUTION_NOTES_REQUIRED",
    );
  }
  if (input.action === "start_review" && notes.length < 3) {
    throw new AdminError("Add a note explaining the review.", 400, "NOTES_REQUIRED");
  }
  const resolutionAction =
    typeof input.resolutionAction === "string" && input.resolutionAction.trim()
      ? input.resolutionAction.trim().slice(0, 80)
      : null;
  if (input.action === "resolve" && !resolutionAction) {
    throw new AdminError("Choose a resolution action.", 400, "RESOLUTION_ACTION_REQUIRED");
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existingResult = await client.query(
      `SELECT * FROM settlement_exceptions WHERE id = $1 FOR UPDATE`,
      [input.id],
    );
    if (!existingResult.rowCount) {
      throw new AdminError("Exception not found.", 404, "NOT_FOUND");
    }
    const existing = existingResult.rows[0];
    if (existing.status === "resolved") {
      throw new AdminError("This exception is already resolved.", 409, "ALREADY_RESOLVED");
    }

    const updated =
      input.action === "resolve"
        ? await client.query(
            `UPDATE settlement_exceptions
                SET status = 'resolved',
                    resolution_action = $2,
                    resolution_notes = $3,
                    resolved_by = $4,
                    resolved_at = NOW(),
                    updated_at = NOW()
              WHERE id = $1
              RETURNING *`,
            [input.id, resolutionAction, notes, input.actor.email],
          )
        : await client.query(
            `UPDATE settlement_exceptions
                SET status = 'under_review', updated_at = NOW()
              WHERE id = $1
              RETURNING *`,
            [input.id],
          );

    await client.query(
      `INSERT INTO settlement_exception_events (
         exception_id, event_type, actor_email, notes, details
       )
       VALUES ($1, $2, $3, $4, $5::jsonb)`,
      [
        input.id,
        input.action === "resolve" ? "resolved" : "review_started",
        input.actor.email,
        notes,
        JSON.stringify({ resolutionAction }),
      ],
    );
    await writeAuditLog(
      {
        actorEmail: input.actor.email,
        action:
          input.action === "resolve"
            ? "reconciliation.exception_resolved"
            : "reconciliation.exception_review_started",
        entityType: "settlement_exception",
        entityId: input.id,
        details: {
          exceptionType: String(existing.exception_type),
          dedupeKey: String(existing.dedupe_key),
          resolutionAction,
          notes,
          previousStatus: String(existing.status),
        },
      },
      client,
    );
    await client.query("COMMIT");
    return mapException(updated.rows[0]);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
