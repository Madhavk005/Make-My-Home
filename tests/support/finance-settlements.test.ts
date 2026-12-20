import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { config as loadDotenv } from "dotenv";
import { Client, type Pool } from "pg";

loadDotenv({ path: [".env.local", ".env"] });

const baseUrl = process.env.TEST_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim();
const schema = `mmh_settle_test_${randomUUID().replace(/-/g, "").slice(0, 20)}`;

type FinanceActor = import("../../src/lib/admin/finance-actor").FinanceActor;
type BankAccountsModule = typeof import("../../src/lib/admin/bank-accounts");
type SettlementsModule = typeof import("../../src/lib/admin/settlements");
type ReconciliationModule = typeof import("../../src/lib/admin/reconciliation");

let pool: Pool;
let bankAccounts: BankAccountsModule;
let settlements: SettlementsModule;
let reconciliation: ReconciliationModule;
let schemaCreated = false;

const ACCOUNT_INPUT = {
  label: "Proposed SBI collections",
  bankName: "State Bank of India",
  accountHolderName: "Test Account Holder",
  accountNumber: "912345678901",
  ifscCode: "TEST0000001",
  accountType: "savings",
  upiVpa: "merchant@okaxis",
};

function actor(email: string, permissions: string[] | "all", isSuperAdmin = false): FinanceActor {
  return {
    email,
    permissions: new Set(permissions === "all" ? [] : (permissions as never[])),
    isSuperAdmin: isSuperAdmin || permissions === "all",
  };
}

async function scalar<T = number>(sql: string, params: unknown[] = []): Promise<T> {
  const result = await pool.query(sql, params);
  const row = result.rows[0] as Record<string, unknown> | undefined;
  return (row ? Object.values(row)[0] : undefined) as T;
}

async function seedPaidPayment(amountPaise = 100000): Promise<{
  paymentId: string;
  providerPaymentId: string;
}> {
  const enquiryId = randomUUID();
  const orderId = randomUUID();
  const paymentId = randomUUID();
  const providerPaymentId = `pay_${randomUUID()}`;
  const rupees = (amountPaise / 100).toFixed(2);
  await pool.query(
    `INSERT INTO enquiries (id, customer_name, customer_phone, status, quote_amount, quote_token)
     VALUES ($1, 'Settlement Test', '9999999999', 'converted', $2, $3)`,
    [enquiryId, rupees, randomUUID()],
  );
  await pool.query(
    `INSERT INTO orders (id, enquiry_id, amount, status)
     VALUES ($1, $2, $3, 'confirmed')`,
    [orderId, enquiryId, rupees],
  );
  await pool.query(
    `INSERT INTO payments (
       id, order_id, provider, provider_payment_id, amount, amount_paise,
       status, method, utr, confirmed_by, confirmed_at
     )
     VALUES ($1, $2, 'youpi', $3, $4, $5, 'paid', 'MANUAL_UPI', $6, 'seed@example.com', NOW())`,
    [paymentId, orderId, providerPaymentId, rupees, amountPaise, `UTR-${providerPaymentId.slice(-8)}`],
  );
  return { paymentId, providerPaymentId };
}

before(async () => {
  if (!baseUrl) return;
  const admin = new Client({ connectionString: baseUrl });
  await admin.connect();
  try {
    await admin.query(`CREATE SCHEMA ${schema}`);
    schemaCreated = true;
    await admin.query(`SET search_path TO ${schema}, public`);
    const migrationsDir = path.join(process.cwd(), "database", "migrations");
    const files = (await readdir(migrationsDir)).filter((file) => file.endsWith(".sql")).sort();
    for (const file of files) {
      const sql = await readFile(path.join(migrationsDir, file), "utf8");
      await admin.query(sql);
    }
  } finally {
    await admin.end();
  }

  const databaseUrl = new URL(baseUrl);
  databaseUrl.searchParams.set("options", `-c search_path=${schema},public`);
  process.env.DATABASE_URL = databaseUrl.toString();
  process.env.FINANCIAL_ENCRYPTION_KEY =
    "test-financial-encryption-key-that-is-long-enough-for-aes-256";
  process.env.YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED = "false";
  (process.env as Record<string, string | undefined>).NODE_ENV =
    process.env.NODE_ENV || "test";

  const db = await import("../../src/lib/db");
  pool = db.pool;
  bankAccounts = await import("../../src/lib/admin/bank-accounts");
  settlements = await import("../../src/lib/admin/settlements");
  reconciliation = await import("../../src/lib/admin/reconciliation");
});

after(async () => {
  if (pool) await pool.end();
  if (schemaCreated && baseUrl) {
    const admin = new Client({ connectionString: baseUrl });
    await admin.connect();
    try {
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    } finally {
      await admin.end();
    }
  }
});

test("bank account creation encrypts numbers, masks responses and blocks unauthorised creation", async () => {
  const allPermissions = actor("finance@example.com", "all");
  const viewer = actor("viewer@example.com", ["bank_accounts:view"]);

  await assert.rejects(() => bankAccounts.createBankAccount(ACCOUNT_INPUT, viewer), /permission/i);

  const created = await bankAccounts.createBankAccount(ACCOUNT_INPUT, allPermissions);
  assert.equal(created.accountNumberMasked, "••••••8901");
  assert.equal(created.accountNumberLast4, "8901");
  assert.equal(created.verificationStatus, "unverified");
  assert.equal(created.settlementStatus, "not_configured");
  assert.equal(JSON.stringify(created).includes("912345678901"), false);

  const stored = await pool.query<{ account_number_encrypted: string }>(
    `SELECT account_number_encrypted FROM bank_accounts WHERE id = $1`,
    [created.id],
  );
  assert.equal(stored.rows[0].account_number_encrypted.includes("912345678901"), false);

  const audits = await pool.query<{ details: string }>(
    `SELECT details::text AS details FROM bank_account_audit_logs WHERE bank_account_id = $1`,
    [created.id],
  );
  assert.ok(audits.rowCount && audits.rowCount > 0);
  assert.equal(audits.rows.some((row) => row.details.includes("912345678901")), false);

  await assert.rejects(
    () => bankAccounts.createBankAccount(ACCOUNT_INPUT, allPermissions),
    /already exists/i,
  );
});

test("verification is independent, production activation is locked and activation requires verified account", async () => {
  const creator = actor("creator@example.com", "all");
  const verifier = actor("verifier@example.com", "all");
  const created = await bankAccounts.createBankAccount(
    { ...ACCOUNT_INPUT, accountNumber: "912345678902" },
    creator,
  );

  await assert.rejects(
    () =>
      bankAccounts.recordBankAccountVerification(
        created.id,
        { status: "verified", method: "penny_drop", evidenceReference: "BANK-REF-1" },
        creator,
      ),
    /creator cannot verify/i,
  );

  await assert.rejects(
    () =>
      bankAccounts.activateSettlementAccount(
        created.id,
        { confirm: true, gatewayReceivingAccountRef: "merchant@okaxis" },
        verifier,
      ),
    /verification/i,
  );

  const verified = await bankAccounts.recordBankAccountVerification(
    created.id,
    {
      status: "verified",
      method: "penny_drop",
      evidenceReference: "BANK-REF-1",
      verifierName: "Bank Confirmation",
    },
    verifier,
  );
  assert.equal(verified.verificationStatus, "verified");
  assert.equal(verified.verifiedBy, "verifier@example.com");
  assert.ok(verified.verifiedAt);

  await assert.rejects(
    () =>
      bankAccounts.recordBankAccountVerification(
        created.id,
        {
          status: "verified",
          method: "penny_drop",
          evidenceReference: "BANK-REF-2",
        },
        verifier,
      ),
    /already verified/i,
  );

  const previousEnv = process.env.NODE_ENV;
  (process.env as Record<string, string | undefined>).NODE_ENV = "production";
  await assert.rejects(
    () =>
      bankAccounts.activateSettlementAccount(
        created.id,
        { confirm: true, gatewayReceivingAccountRef: "merchant@okaxis" },
        verifier,
      ),
    /locked/i,
  );
  (process.env as Record<string, string | undefined>).NODE_ENV = previousEnv;

  await assert.rejects(
    () =>
      bankAccounts.activateSettlementAccount(
        created.id,
        { confirm: false, gatewayReceivingAccountRef: "merchant@okaxis" },
        verifier,
      ),
    /confirmation/i,
  );

  const activated = await bankAccounts.activateSettlementAccount(
    created.id,
    { confirm: true, gatewayReceivingAccountRef: "merchant@okaxis" },
    verifier,
  );
  assert.equal(activated.settlementStatus, "active");
  assert.equal(activated.gatewayReceivingAccountRef, "merchant@okaxis");

  const history = await bankAccounts.getBankAccountHistory(created.id);
  assert.ok(history.verifications.length >= 1);
  assert.ok(history.auditLogs.some((row) => row.action === "settlement_activated"));

  await assert.rejects(() => bankAccounts.changePrimaryBankAccount(
    created.id,
    { confirm: true, confirmationLast4: "9999" },
    verifier,
  ), /last 4/i);
  const primary = await bankAccounts.changePrimaryBankAccount(
    created.id,
    { confirm: true, confirmationLast4: "8902" },
    verifier,
  );
  assert.equal(primary.isPrimary, true);
});

test("settlements map payments uniquely, reject duplicate references and reconcile separately from bank credits", async () => {
  const finance = actor("finance@example.com", "all");
  const first = await seedPaidPayment(100000);
  const second = await seedPaidPayment(50000);
  const accounts = await bankAccounts.listBankAccounts();
  const accountId = accounts[0].id;

  const createdSettlement = await settlements.createGatewaySettlement(
    {
      settlementReference: "YOUPI-SET-001",
      status: "completed",
      grossAmountPaise: 100000,
      feePaise: 0,
      taxPaise: 0,
      netAmountPaise: 100000,
      destinationBankAccountId: accountId,
      settledAt: "2026-12-18T10:00:00.000Z",
      reportSource: "youpi_merchant_admin",
      lineItems: [
        {
          paymentId: first.paymentId,
          gatewayPaymentId: first.providerPaymentId,
          amountPaise: 100000,
          feePaise: 0,
          taxPaise: 0,
        },
      ],
    },
    finance,
  );
  assert.equal(createdSettlement.netAmountPaise, 100000);
  assert.equal(createdSettlement.lineItemCount, 1);

  await assert.rejects(
    () =>
      settlements.createGatewaySettlement(
        {
          settlementReference: "youpi-set-001",
          status: "completed",
          grossAmountPaise: 1000,
          feePaise: 0,
          taxPaise: 0,
          netAmountPaise: 1000,
          lineItems: [],
        },
        finance,
      ),
    /already exists/i,
  );

  await assert.rejects(
    () =>
      settlements.createGatewaySettlement(
        {
          settlementReference: "YOUPI-SET-002",
          status: "completed",
          grossAmountPaise: 100000,
          feePaise: 0,
          taxPaise: 0,
          netAmountPaise: 100000,
          lineItems: [{ paymentId: first.paymentId, amountPaise: 100000 }],
        },
        finance,
      ),
    /already mapped/i,
  );

  // Actual bank credit is recorded separately.
  const credit = await settlements.recordBankCredit(
    {
      bankAccountId: accountId,
      creditReference: "SBIN-CR-001",
      amountPaise: 100000,
      creditedAt: "2026-12-18T12:00:00.000Z",
      source: "statement_import",
      statementReference: "SBI-STATEMENT-2026-12-18",
    },
    finance,
  );
  assert.equal(credit.amountPaise, 100000);

  // Before linking the credit, the settlement is completed but missing a bank credit match.
  let run = await reconciliation.runReconciliation({
    from: "2026-12-01",
    to: "2026-12-31",
    actor: finance,
  });
  assert.ok(run.summary.findingsCount >= 1);
  let list = await reconciliation.listSettlementExceptions({
    status: "open",
    pagination: { page: 1, pageSize: 100, offset: 0 },
  });
  assert.ok(list.items.some((item) => item.exceptionType === "unsettled_payment" && item.paymentId === second.paymentId));
  assert.ok(list.items.some((item) => item.exceptionType === "missing_settlement"));
  assert.ok(list.items.some((item) => item.exceptionType === "unmatched_bank_credit" && item.bankCreditId === credit.id));

  // Link the credit and reconcile again; matched credit exception updates.
  await settlements.linkSettlementBankCredit({
    settlementId: createdSettlement.id,
    bankCreditId: credit.id,
    actor: finance,
  });
  run = await reconciliation.runReconciliation({
    from: "2026-12-01",
    to: "2026-12-31",
    actor: finance,
  });
  assert.equal(run.summary.exceptionsCreated, 0);
  assert.ok(run.summary.exceptionsUpdated >= 1);

  list = await reconciliation.listSettlementExceptions({
    status: "open",
    pagination: { page: 1, pageSize: 100, offset: 0 },
  });
  const unmatched = list.items.find((item) => item.exceptionType === "unmatched_bank_credit");
  assert.equal(unmatched, undefined, "linked credit should no longer be unmatched");

  const unsettled = list.items.find((item) => item.exceptionType === "unsettled_payment");
  assert.ok(unsettled);
  const resolved = await reconciliation.updateSettlementException({
    id: unsettled.id,
    action: "resolve",
    resolutionAction: "bank_credit_recorded",
    notes: "Verified and tracked for separate settlement report",
    actor: finance,
  });
  assert.equal(resolved.status, "resolved");
  assert.equal(resolved.resolvedBy, "finance@example.com");
  const detail = await reconciliation.getSettlementException(unsettled.id);
  assert.ok(detail?.events.some((event) => event.eventType === "resolved"));

  const auditCount = await scalar<number>(
    `SELECT COUNT(*)::int FROM audit_logs WHERE action = 'reconciliation.exception_resolved'`,
  );
  assert.equal(auditCount, 1);

  const overview = await settlements.getFinancialOverview({
    from: "2026-12-01",
    to: "2026-12-31",
    preset: "custom",
  });
  assert.equal(overview.grossCollectionsPaise, 150000);
  assert.equal(overview.bankCreditsTotalPaise, 100000);
  assert.equal(overview.bankCreditsReconciledPaise, 100000);
  assert.equal(overview.bankCreditsUnmatchedCount, 0);

  const csv = await settlements.buildFinancialCsv({
    type: "settlements",
    from: "2026-12-01",
    to: "2026-12-31",
  });
  assert.equal(csv.content.includes("YOUPI-SET-001"), true);
  assert.equal(csv.content.includes("912345678901"), false);
  assert.equal(csv.content.includes("••••••8902"), true);
});

test("settlement destinations must be independently verified and enabled", async () => {
  const finance = actor("finance@example.com", "all");
  const creator = actor("creator2@example.com", "all");
  const verifier = actor("verifier2@example.com", "all");
  const unverified = await bankAccounts.createBankAccount(
    { ...ACCOUNT_INPUT, label: "Unverified destination", accountNumber: "912345678903" },
    creator,
  );

  await assert.rejects(
    () =>
      settlements.createGatewaySettlement(
        {
          settlementReference: "YOUPI-UNVERIFIED-DEST",
          status: "completed",
          grossAmountPaise: 1000,
          feePaise: 0,
          taxPaise: 0,
          netAmountPaise: 1000,
          destinationBankAccountId: unverified.id,
          lineItems: [],
        },
        finance,
      ),
    /verified/i,
  );

  // Clear existing primary/active designations so the database CHECK
  // constraints (not the single-primary/active unique indexes) are exercised.
  await pool.query(
    `UPDATE bank_accounts
        SET is_primary = FALSE,
            settlement_status = CASE WHEN settlement_status = 'active' THEN 'inactive' ELSE settlement_status END
      WHERE is_primary = TRUE OR settlement_status = 'active'`,
  );

  await assert.rejects(
    () =>
      pool.query(
        `UPDATE bank_accounts SET settlement_status = 'active' WHERE id = $1`,
        [unverified.id],
      ),
    /active_settlement_verified_chk|check constraint/i,
  );
  await assert.rejects(
    () =>
      pool.query(`UPDATE bank_accounts SET is_primary = TRUE WHERE id = $1`, [unverified.id]),
    /primary_verified_enabled_chk|check constraint/i,
  );

  await bankAccounts.recordBankAccountVerification(
    unverified.id,
    { status: "verified", method: "penny_drop", evidenceReference: "REF-903" },
    verifier,
  );
  await bankAccounts.setBankAccountEnabled(unverified.id, false, finance);
  await assert.rejects(
    () =>
      settlements.createGatewaySettlement(
        {
          settlementReference: "YOUPI-DISABLED-DEST",
          status: "completed",
          grossAmountPaise: 1000,
          feePaise: 0,
          taxPaise: 0,
          netAmountPaise: 1000,
          destinationBankAccountId: unverified.id,
          lineItems: [],
        },
        finance,
      ),
    /disabled/i,
  );
  const reenabled = await bankAccounts.setBankAccountEnabled(unverified.id, true, finance);
  assert.equal(reenabled.isEnabled, true);
});

test("bank credits reject duplicate transaction IDs and incorrect settlement links", async () => {
  const finance = actor("finance@example.com", "all");
  const creator = actor("creator3@example.com", "all");
  const verifier = actor("verifier3@example.com", "all");
  const accounts = await bankAccounts.listBankAccounts();
  const accountA = accounts.find((account) => account.accountNumberLast4 === "8902");
  assert.ok(accountA, "expected verified primary test account");
  const accountB = await bankAccounts.createBankAccount(
    { ...ACCOUNT_INPUT, label: "Second verified", accountNumber: "912345678904" },
    creator,
  );
  await bankAccounts.recordBankAccountVerification(
    accountB.id,
    { status: "verified", method: "penny_drop", evidenceReference: "REF-904" },
    verifier,
  );

  const creditA = await settlements.recordBankCredit(
    {
      bankAccountId: accountA.id,
      creditReference: "CR-TXN-001",
      bankTransactionId: "TXN-DUPLICATE-1",
      amountPaise: 1000,
      creditedAt: "2026-12-18T12:00:00.000Z",
    },
    finance,
  );
  await assert.rejects(
    () =>
      settlements.recordBankCredit(
        {
          bankAccountId: accountA.id,
          creditReference: "CR-TXN-002",
          bankTransactionId: "TXN-DUPLICATE-1",
          amountPaise: 1000,
          creditedAt: "2026-12-18T12:10:00.000Z",
        },
        finance,
      ),
    /transaction ID/i,
  );

  const wrongDestination = await settlements.createGatewaySettlement(
    {
      settlementReference: "YOUPI-WRONG-DEST-001",
      status: "completed",
      grossAmountPaise: 1000,
      feePaise: 0,
      taxPaise: 0,
      netAmountPaise: 1000,
      destinationBankAccountId: accountB.id,
      lineItems: [],
    },
    finance,
  );
  await assert.rejects(
    () =>
      settlements.linkSettlementBankCredit({
        settlementId: wrongDestination.id,
        bankCreditId: creditA.id,
        actor: finance,
      }),
    /different bank account/i,
  );

  const linkedSettlement = await settlements.createGatewaySettlement(
    {
      settlementReference: "YOUPI-LINK-A-001",
      status: "completed",
      grossAmountPaise: 1000,
      feePaise: 0,
      taxPaise: 0,
      netAmountPaise: 1000,
      destinationBankAccountId: accountA.id,
      lineItems: [],
    },
    finance,
  );
  await settlements.linkSettlementBankCredit({
    settlementId: linkedSettlement.id,
    bankCreditId: creditA.id,
    actor: finance,
  });
  // Idempotent re-link of the same pair succeeds.
  await settlements.linkSettlementBankCredit({
    settlementId: linkedSettlement.id,
    bankCreditId: creditA.id,
    actor: finance,
  });

  const secondSettlement = await settlements.createGatewaySettlement(
    {
      settlementReference: "YOUPI-LINK-A-002",
      status: "completed",
      grossAmountPaise: 1000,
      feePaise: 0,
      taxPaise: 0,
      netAmountPaise: 1000,
      destinationBankAccountId: accountA.id,
      lineItems: [],
    },
    finance,
  );
  await assert.rejects(
    () =>
      settlements.linkSettlementBankCredit({
        settlementId: secondSettlement.id,
        bankCreditId: creditA.id,
        actor: finance,
      }),
    /already matched/i,
  );

  const creditA2 = await settlements.recordBankCredit(
    {
      bankAccountId: accountA.id,
      creditReference: "CR-TXN-003",
      bankTransactionId: "TXN-DUPLICATE-2",
      amountPaise: 1000,
      creditedAt: "2026-12-18T12:20:00.000Z",
    },
    finance,
  );
  await assert.rejects(
    () =>
      settlements.linkSettlementBankCredit({
        settlementId: linkedSettlement.id,
        bankCreditId: creditA2.id,
        actor: finance,
      }),
    /already linked to a different/i,
  );

  const failedSettlement = await settlements.createGatewaySettlement(
    {
      settlementReference: "YOUPI-FAILED-LINK-001",
      status: "failed",
      grossAmountPaise: 1000,
      feePaise: 0,
      taxPaise: 0,
      netAmountPaise: 1000,
      destinationBankAccountId: accountA.id,
      lineItems: [],
    },
    finance,
  );
  await assert.rejects(
    () =>
      settlements.linkSettlementBankCredit({
        settlementId: failedSettlement.id,
        bankCreditId: creditA2.id,
        actor: finance,
      }),
    /completed/i,
  );
});

test("changing account details resets verification, primary designation and settlement activation", async () => {
  const finance = actor("finance@example.com", "all");
  const verifier = actor("verifier3@example.com", "all");
  const accountB = (await bankAccounts.listBankAccounts()).find(
    (account) => account.accountNumberLast4 === "8904",
  );
  assert.ok(accountB);

  await bankAccounts.activateSettlementAccount(
    accountB.id,
    { confirm: true, gatewayReceivingAccountRef: "merchant@okaxis" },
    finance,
  );
  await bankAccounts.changePrimaryBankAccount(
    accountB.id,
    { confirm: true, confirmationLast4: "8904" },
    finance,
  );

  const updated = await bankAccounts.updateBankAccount(
    accountB.id,
    {
      label: accountB.label,
      bankName: accountB.bankName,
      accountHolderName: accountB.accountHolderName,
      accountNumber: "912345678905",
      ifscCode: accountB.ifscCode,
      branchName: accountB.branchName,
      accountType: accountB.accountType,
      upiVpa: accountB.upiVpa,
      notes: accountB.notes,
    },
    finance,
  );
  assert.equal(updated.accountNumberLast4, "8905");
  assert.equal(updated.verificationStatus, "unverified");
  assert.equal(updated.isPrimary, false);
  assert.notEqual(updated.settlementStatus, "active");
  assert.equal(updated.gatewayReceivingAccountRef, null);

  await assert.rejects(
    () =>
      bankAccounts.changePrimaryBankAccount(
        updated.id,
        { confirm: true, confirmationLast4: "8905" },
        verifier,
      ),
    /verified/i,
  );

  await bankAccounts.recordBankAccountVerification(
    updated.id,
    { status: "verified", method: "penny_drop", evidenceReference: "REF-905" },
    verifier,
  );
  await bankAccounts.changePrimaryBankAccount(
    updated.id,
    { confirm: true, confirmationLast4: "8905" },
    finance,
  );
});

test("concurrent primary-account changes keep exactly one primary account", async () => {
  const finance = actor("finance@example.com", "all");
  const creator = actor("creator4@example.com", "all");
  const verifier = actor("verifier4@example.com", "all");

  async function verified(number: string, label: string) {
    const created = await bankAccounts.createBankAccount(
      { ...ACCOUNT_INPUT, label, accountNumber: number },
      creator,
    );
    await bankAccounts.recordBankAccountVerification(
      created.id,
      { status: "verified", method: "penny_drop", evidenceReference: `REF-${number}` },
      verifier,
    );
    return created;
  }

  const c = await verified("912345678906", "Concurrency C");
  const d = await verified("912345678907", "Concurrency D");
  const results = await Promise.allSettled([
    bankAccounts.changePrimaryBankAccount(
      c.id,
      { confirm: true, confirmationLast4: "8906" },
      finance,
    ),
    bankAccounts.changePrimaryBankAccount(
      d.id,
      { confirm: true, confirmationLast4: "8907" },
      finance,
    ),
  ]);
  assert.ok(results.every((result) => result.status === "fulfilled"));
  const primaryCount = await scalar<number>(
    `SELECT COUNT(*)::int FROM bank_accounts WHERE is_primary = TRUE`,
  );
  assert.equal(primaryCount, 1);
});

test("reconciliation is idempotent under concurrency and preserves exception auto-resolution history", async () => {
  const finance = actor("finance@example.com", "all");
  const [first, second] = await Promise.all([
    reconciliation.runReconciliation({
      from: "2026-12-01",
      to: "2026-12-31",
      actor: finance,
    }),
    reconciliation.runReconciliation({
      from: "2026-12-01",
      to: "2026-12-31",
      actor: finance,
    }),
  ]);
  assert.equal(first.run.status, "completed");
  assert.equal(second.run.status, "completed");

  const duplicates = await pool.query(
    `SELECT dedupe_key, COUNT(*)::int AS n
       FROM settlement_exceptions
      WHERE status IN ('open', 'under_review')
      GROUP BY dedupe_key
     HAVING COUNT(*) > 1`,
  );
  assert.equal(duplicates.rowCount, 0, "concurrent runs must not duplicate open exceptions");

  const future = await pool.query<{ id: string }>(
    `INSERT INTO settlement_exceptions (
       dedupe_key, exception_type, severity, status, title, description, created_by
     )
     VALUES ('unmatched_bank_credit:future-scope-test', 'unmatched_bank_credit',
             'medium', 'open', 'Future-dated exception', 'Scope test', 'test@example.com')
     RETURNING id`,
  );
  const futureId = future.rows[0].id;
  await pool.query(
    `INSERT INTO settlement_exception_events (exception_id, event_type, actor_email, notes)
     VALUES ($1, 'created', 'test@example.com', 'Scope test exception')`,
    [futureId],
  );

  // A historical reconciliation must not resolve an exception created after its
  // "as of" date.
  await reconciliation.runReconciliation({
    from: "2026-12-01",
    to: "2026-12-18",
    actor: finance,
  });
  const stillOpen = await pool.query<{ status: string }>(
    `SELECT status FROM settlement_exceptions WHERE id = $1`,
    [futureId],
  );
  assert.equal(stillOpen.rows[0].status, "open");

  await reconciliation.runReconciliation({
    from: "2026-12-01",
    to: "2026-12-31",
    actor: finance,
  });
  const resolved = await reconciliation.getSettlementException(futureId);
  assert.equal(resolved?.exception.status, "resolved");
  assert.equal(resolved?.exception.resolutionAction, "condition_cleared_on_reconciliation");
  assert.ok(resolved?.events.some((event) => event.eventType === "created"));
  assert.ok(resolved?.events.some((event) => event.eventType === "auto_resolved"));
});

test("financial exports redact bank account numbers across every export type", async () => {
  const types = [
    "settlements",
    "settlement-lines",
    "bank-credits",
    "reconciliation",
    "exceptions",
  ] as const;
  for (const type of types) {
    const csv = await settlements.buildFinancialCsv({
      type,
      from: "2026-12-01",
      to: "2026-12-31",
    });
    assert.equal(csv.content.includes("9123456789"), false, `${type} must not contain full account numbers`);
    assert.equal(csv.content.includes("912345678901"), false);
    assert.equal(csv.content.includes("912345678902"), false);
  }

  const before = await scalar<number>(`SELECT COUNT(*)::int FROM audit_logs WHERE action = 'finance.exported'`);
  const exported = await settlements.exportFinancialCsv({
    type: "settlements",
    from: "2026-12-01",
    to: "2026-12-31",
    preset: "month",
    actorEmail: "finance@example.com",
  });
  assert.ok(exported.filename.startsWith("settlements_2026-12-01_2026-12-31"));
  const audits = await pool.query<{ actor_email: string; entity_type: string; details: Record<string, unknown> }>(
    `SELECT actor_email, entity_type, details FROM audit_logs
      WHERE action = 'finance.exported'
      ORDER BY created_at DESC LIMIT 1`,
  );
  assert.equal(audits.rowCount, 1);
  assert.equal(audits.rows[0].actor_email, "finance@example.com");
  assert.equal(audits.rows[0].entity_type, "finance_export");
  assert.equal(audits.rows[0].details.type, "settlements");
  assert.equal(audits.rows[0].details.from, "2026-12-01");
  assert.equal(audits.rows[0].details.to, "2026-12-31");
  const after = await scalar<number>(`SELECT COUNT(*)::int FROM audit_logs WHERE action = 'finance.exported'`);
  assert.equal(after, before + 1);
});

test("cross-role finance permissions are enforced across every sensitive operation", async () => {
  const readOnly = actor("readonly@example.com", ["bank_accounts:view", "settlements:view"]);
  const settlementManager = actor("settlements-manager@example.com", [
    "settlements:view",
    "settlements:manage",
  ]);
  const placeholderId = "00000000-0000-4000-8000-000000000000";

  await assert.rejects(
    () => bankAccounts.createBankAccount(ACCOUNT_INPUT, readOnly),
    /permission/i,
  );
  await assert.rejects(
    () => bankAccounts.updateBankAccount(placeholderId, {}, readOnly),
    /permission/i,
  );
  await assert.rejects(
    () => bankAccounts.setBankAccountEnabled(placeholderId, false, readOnly),
    /permission/i,
  );
  await assert.rejects(
    () =>
      bankAccounts.recordBankAccountVerification(
        placeholderId,
        { status: "verified", method: "penny_drop", evidenceReference: "REF" },
        readOnly,
      ),
    /permission/i,
  );
  await assert.rejects(
    () =>
      bankAccounts.activateSettlementAccount(
        placeholderId,
        { confirm: true, gatewayReceivingAccountRef: "merchant@okaxis" },
        readOnly,
      ),
    /permission/i,
  );
  await assert.rejects(
    () => bankAccounts.deactivateSettlementAccount(placeholderId, { reason: "test" }, readOnly),
    /permission/i,
  );
  await assert.rejects(
    () =>
      bankAccounts.changePrimaryBankAccount(
        placeholderId,
        { confirm: true, confirmationLast4: "8901" },
        readOnly,
      ),
    /permission/i,
  );
  await assert.rejects(
    () => settlements.createGatewaySettlement({}, readOnly),
    /permission/i,
  );
  await assert.rejects(
    () => settlements.recordBankCredit({}, readOnly),
    /permission/i,
  );
  await assert.rejects(
    () =>
      settlements.linkSettlementBankCredit({
        settlementId: placeholderId,
        bankCreditId: placeholderId,
        actor: readOnly,
      }),
    /permission/i,
  );
  await assert.rejects(
    () =>
      reconciliation.runReconciliation({
        from: "2026-12-01",
        to: "2026-12-31",
        actor: readOnly,
      }),
    /permission/i,
  );
  await assert.rejects(
    () =>
      reconciliation.updateSettlementException({
        id: placeholderId,
        action: "resolve",
        resolutionAction: "matched_correctly",
        notes: "Not authorised",
        actor: readOnly,
      }),
    /permission/i,
  );
  await assert.rejects(
    () =>
      reconciliation.runReconciliation({
        from: "2026-12-01",
        to: "2026-12-31",
        actor: settlementManager,
      }),
    /permission/i,
  );
});
