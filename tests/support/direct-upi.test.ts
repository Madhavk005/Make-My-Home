import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { config as loadDotenv } from "dotenv";
import { Client, type Pool } from "pg";

loadDotenv({ path: [".env.local", ".env"] });

const baseUrl = process.env.TEST_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim();
const schema = `mmh_dupi_test_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
const TEST_VPA = "merchant@okaxis";
const TEST_PAYEE = "Make My Home";

type FinanceActor = import("../../src/lib/admin/finance-actor").FinanceActor;
type DirectUpiModule = typeof import("../../src/lib/direct-upi");
type QuotePaymentsModule = typeof import("../../src/lib/quote-payments");
type FinanceModule = typeof import("../../src/lib/finance");

let pool: Pool;
let directUpi: DirectUpiModule;
let quotePayments: QuotePaymentsModule;
let finance: FinanceModule;
let schemaCreated = false;
let utrCounter = 0;

const FINANCE_ACTOR: FinanceActor = {
  email: "finance@example.com",
  permissions: new Set(["payments:read", "payments:verify"]),
  isSuperAdmin: false,
} as FinanceActor;

function actor(email: string, permissions: string[] = [], isSuperAdmin = false): FinanceActor {
  return {
    email,
    permissions: new Set(permissions),
    isSuperAdmin,
  } as FinanceActor;
}

function applyUpiEnv(vpa: string = TEST_VPA, payee: string = TEST_PAYEE): void {
  process.env.NEXT_PUBLIC_UPI_VPA = vpa;
  process.env.NEXT_PUBLIC_UPI_PAYEE_NAME = payee;
}

function clearUpiEnv(): void {
  delete process.env.NEXT_PUBLIC_UPI_VPA;
  delete process.env.NEXT_PUBLIC_UPI_PAYEE_NAME;
}

function uniqueUtr(prefix = "UTR"): string {
  utrCounter += 1;
  return `${prefix}${Date.now().toString(36).toUpperCase()}${String(utrCounter).padStart(3, "0")}${randomUUID()
    .replace(/-/g, "")
    .slice(0, 8)
    .toUpperCase()}`;
}

function uniqueBankRef(prefix = "SBI"): string {
  return `${prefix}/${randomUUID().replace(/-/g, "").slice(0, 16).toUpperCase()}`;
}

function todayIso(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

async function scalar<T = number>(sql: string, params: unknown[] = []): Promise<T> {
  const result = await pool.query(sql, params);
  const row = result.rows[0] as Record<string, unknown> | undefined;
  return (row ? Object.values(row)[0] : undefined) as T;
}

async function seedQuote(amountPaise = 100_000): Promise<{
  enquiryId: string;
  quoteToken: string;
  amountPaise: number;
}> {
  const enquiryId = randomUUID();
  const quoteToken = randomUUID();
  const amount = (amountPaise / 100).toFixed(2);
  await pool.query(
    `INSERT INTO enquiries (
       id, customer_name, customer_phone, status, quote_amount, quote_token, quote_approved_at
     )
     VALUES ($1, 'Direct UPI Test Customer', '9999999999', 'quoted', $2, $3, NOW())`,
    [enquiryId, amount, quoteToken],
  );
  return { enquiryId, quoteToken, amountPaise };
}

async function loadQuote(quoteToken: string) {
  const quote = await quotePayments.loadQuoteByToken(quoteToken);
  assert.ok(quote, "expected seeded quote to load");
  return quote;
}

async function startAttempt(amountPaise = 100_000) {
  const seeded = await seedQuote(amountPaise);
  const quote = await loadQuote(seeded.quoteToken);
  const attempt = await directUpi.startDirectUpiPayment({ quote });
  return { ...seeded, quote, attempt };
}

async function startAttemptWithUtr(amountPaise = 100_000) {
  const started = await startAttempt(amountPaise);
  const utr = uniqueUtr();
  const submitted = await directUpi.submitDirectUpiReference({
    token: started.quoteToken,
    paymentId: started.attempt.paymentId,
    utr,
  });
  return { ...started, utr, submitted };
}

function evidenceFor(
  utr: string,
  amountPaise: number,
  overrides: Partial<{
    creditedAmountPaise: number;
    bankTransactionReference: string;
    transactionDate: string;
    statementReference: string;
    evidenceType: string;
    notes: string | null;
  }> = {},
) {
  return {
    utr,
    creditedAmountPaise: amountPaise,
    bankTransactionReference: uniqueBankRef(),
    transactionDate: todayIso(),
    statementReference: `SBI statement ${todayIso()} row 1`,
    evidenceType: "bank_statement",
    ...overrides,
  };
}

async function verifyPayment(
  payment: { paymentId: string },
  utr: string,
  amountPaise: number,
  overrides: Parameters<typeof evidenceFor>[2] = {},
) {
  return directUpi.verifyDirectUpiPayment({
    paymentId: payment.paymentId,
    actor: FINANCE_ACTOR,
    ...evidenceFor(utr, amountPaise, overrides),
  });
}

async function expectDirectUpiError(
  promise: Promise<unknown>,
  code: string,
  httpStatus?: number,
): Promise<Error> {
  let captured: Error | undefined;
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof directUpi.DirectUpiError);
    const directError = error as InstanceType<typeof directUpi.DirectUpiError>;
    assert.equal(directError.code, code);
    if (httpStatus !== undefined) assert.equal(directError.httpStatus, httpStatus);
    captured = directError;
    return true;
  });
  return captured as Error;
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
  process.env.PAYMENTS_ENABLED = "true";
  process.env.RESEND_API_KEY = "";
  process.env.YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED = "false";
  applyUpiEnv();
  (process.env as Record<string, string | undefined>).NODE_ENV =
    process.env.NODE_ENV || "test";

  const db = await import("../../src/lib/db");
  pool = db.pool;
  directUpi = await import("../../src/lib/direct-upi");
  quotePayments = await import("../../src/lib/quote-payments");
  finance = await import("../../src/lib/finance");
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

test("regression 1: correct UPI URI is generated from the persisted milestone amount", async () => {
  const { attempt, quoteToken, enquiryId } = await startAttempt(123_450);
  assert.ok(attempt.upiUri);
  const params = new URLSearchParams(attempt.upiUri.slice("upi://pay?".length));
  assert.equal(params.get("pa"), TEST_VPA);
  assert.equal(params.get("pn"), TEST_PAYEE);
  assert.equal(params.get("am"), "1234.50");
  assert.equal(params.get("cu"), "INR");
  assert.equal(params.get("tr"), attempt.paymentReference);
  assert.ok(params.get("tn")?.startsWith("Payment "));
  assert.equal(attempt.upiUri.includes("+"), false);
  assert.equal(attempt.amountPaise, 123_450);
  assert.equal(attempt.status, "PENDING");
  assert.equal(attempt.rawStatus, "pending");
  assert.equal(attempt.upiVpa, TEST_VPA);
  assert.equal(attempt.payeeName, TEST_PAYEE);

  const row = (
    await pool.query<Record<string, unknown>>(`SELECT * FROM payments WHERE id = $1`, [
      attempt.paymentId,
    ])
  ).rows[0];
  assert.equal(row.provider, "direct_upi");
  assert.equal(row.method, "UPI_INTENT");
  assert.equal(Number(row.amount_paise), 123_450);
  assert.equal(Number(row.amount), 1234.5);
  assert.equal(row.currency, "INR");
  assert.equal(row.checkout_url, attempt.upiUri);
  assert.equal(row.provider_order_id, attempt.paymentReference);
  assert.equal(row.upi_vpa, TEST_VPA);
  assert.equal(row.upi_payee_name, TEST_PAYEE);

  const audit = await pool.query(
    `SELECT action FROM audit_logs WHERE entity_type = 'payment' AND entity_id = $1`,
    [attempt.paymentId],
  );
  assert.ok(audit.rows.some((item) => item.action === "start_direct_upi_payment"));
  assert.ok(audit.rows.length === 1);

  // The quote payment summary exposes the same attempt and logical PENDING state.
  const refreshed = await loadQuote(quoteToken);
  assert.equal(refreshed.payment?.id, attempt.paymentId);
  assert.equal(refreshed.payment?.logicalState, "PENDING");
  assert.equal(refreshed.payment?.provider, "direct_upi");
  assert.equal(refreshed.payment?.directUpi?.paymentReference, attempt.paymentReference);
  assert.equal(
    await scalar<number>(`SELECT COUNT(*)::int FROM orders WHERE enquiry_id = $1`, [enquiryId]),
    1,
  );
});

test("regression 2: incorrect UPI ID or payee configuration rejects payment start", async () => {
  const { quoteToken } = await startAttempt();
  try {
    applyUpiEnv("merchant@okaxis&pa=attacker@bank", TEST_PAYEE);
    assert.equal(directUpi.isDirectUpiAvailable(), false);
    assert.equal(directUpi.getPublicDirectUpiConfig(), null);
    const config = directUpi.getDirectUpiConfig();
    assert.equal(config.ok, false);
    if (!config.ok) assert.equal(config.code, "INVALID_UPI_VPA");

    const quote = await loadQuote(quoteToken);
    await expectDirectUpiError(
      directUpi.startDirectUpiPayment({ quote }),
      "INVALID_UPI_VPA",
      503,
    );

    applyUpiEnv(TEST_VPA, "Make My Home\n&am=1.00");
    await expectDirectUpiError(
      directUpi.startDirectUpiPayment({ quote }),
      "INVALID_UPI_PAYEE_NAME",
      503,
    );
  } finally {
    applyUpiEnv();
  }
});

test("regression 3: altered amounts are rejected and the client cannot supply an amount", async () => {
  const { attempt, quote, quoteToken } = await startAttempt(100_000);
  assert.equal(
    new URLSearchParams(attempt.upiUri!.slice("upi://pay?".length)).get("am"),
    "1000.00",
  );

  // A stale quote snapshot is rejected if the milestone amount changes underneath it.
  await pool.query(`UPDATE payment_schedules SET amount_paise = 90_000 WHERE id = $1`, [
    attempt.scheduleId,
  ]);
  await expectDirectUpiError(
    directUpi.startDirectUpiPayment({ quote }),
    "SCHEDULE_CHANGED",
    409,
  );

  const utr = uniqueUtr();
  await directUpi.submitDirectUpiReference({
    token: quoteToken,
    paymentId: attempt.paymentId,
    utr,
  });
  // Even with matching evidence, the payment amount no longer matches the milestone.
  await expectDirectUpiError(
    verifyPayment(attempt, utr, 100_000),
    "SCHEDULE_MISMATCH",
    409,
  );
  assert.equal(
    await scalar<string>(`SELECT status FROM payments WHERE id = $1`, [attempt.paymentId]),
    "review",
  );
});

test("regression 4: missing merchant configuration hides and blocks direct UPI", async () => {
  const { quote } = await startAttempt();
  try {
    clearUpiEnv();
    assert.equal(directUpi.isDirectUpiAvailable(), false);
    assert.equal(directUpi.getPublicDirectUpiConfig(), null);
    const config = directUpi.getDirectUpiConfig();
    assert.equal(config.ok, false);
    if (!config.ok) assert.equal(config.code, "UPI_NOT_CONFIGURED");

    await expectDirectUpiError(
      directUpi.startDirectUpiPayment({ quote }),
      "UPI_NOT_CONFIGURED",
      503,
    );

    process.env.NEXT_PUBLIC_UPI_VPA = TEST_VPA;
    await expectDirectUpiError(
      directUpi.startDirectUpiPayment({ quote }),
      "UPI_NOT_CONFIGURED",
      503,
    );
  } finally {
    applyUpiEnv();
  }
});

test("regression 5: duplicate payment starts resume one attempt and retries get new references", async () => {
  const seeded = await seedQuote();
  const quote = await loadQuote(seeded.quoteToken);

  const first = await directUpi.startDirectUpiPayment({ quote });
  const second = await directUpi.startDirectUpiPayment({ quote });
  assert.equal(second.paymentId, first.paymentId);
  assert.equal(second.paymentReference, first.paymentReference);
  assert.equal(second.upiUri, first.upiUri);

  // Concurrent starts are serialised by the advisory lock and partial unique
  // open-attempt index: still exactly one attempt row.
  const [concurrentA, concurrentB] = await Promise.all([
    directUpi.startDirectUpiPayment({ quote }),
    directUpi.startDirectUpiPayment({ quote }),
  ]);
  assert.equal(concurrentA.paymentId, first.paymentId);
  assert.equal(concurrentB.paymentId, first.paymentId);
  assert.equal(
    await scalar<number>(`SELECT COUNT(*)::int FROM payments WHERE order_id = $1`, [
      first.orderId,
    ]),
    1,
  );

  const cancelled = await directUpi.cancelDirectUpiPayment({
    token: seeded.quoteToken,
    paymentId: first.paymentId,
  });
  assert.equal(cancelled.status, "CANCELLED");

  const retry = await directUpi.startDirectUpiPayment({ quote });
  assert.notEqual(retry.paymentId, first.paymentId);
  assert.notEqual(retry.paymentReference, first.paymentReference);
  assert.notEqual(retry.upiUri, first.upiUri);
  assert.equal(retry.status, "PENDING");
  assert.equal(
    await scalar<number>(`SELECT COUNT(*)::int FROM payments WHERE order_id = $1`, [
      first.orderId,
    ]),
    2,
  );
});

test("regression 6: duplicate UTR submission is rejected globally and stays consumed", async () => {
  const a = await startAttempt();
  const utr = uniqueUtr();
  const submitted = await directUpi.submitDirectUpiReference({
    token: a.quoteToken,
    paymentId: a.attempt.paymentId,
    utr,
  });
  assert.equal(submitted.status, "PENDING_VERIFICATION");
  assert.equal(submitted.rawStatus, "review");
  assert.equal(submitted.utr, utr);

  // Same-payment repeat without clarification is refused.
  await expectDirectUpiError(
    directUpi.submitDirectUpiReference({
      token: a.quoteToken,
      paymentId: a.attempt.paymentId,
      utr,
    }),
    "UTR_ALREADY_SUBMITTED",
    409,
  );

  // Another payment cannot reuse the UTR.
  const b = await startAttempt();
  await expectDirectUpiError(
    directUpi.submitDirectUpiReference({
      token: b.quoteToken,
      paymentId: b.attempt.paymentId,
      utr,
    }),
    "DUPLICATE_UTR",
    409,
  );
  assert.equal(
    await scalar<string>(`SELECT status FROM payments WHERE id = $1`, [b.attempt.paymentId]),
    "pending",
  );
  assert.equal(
    await scalar<string | null>(`SELECT utr FROM payments WHERE id = $1`, [b.attempt.paymentId]),
    null,
  );

  // Clarification allows a corrected UTR, but the replaced UTR remains consumed.
  await directUpi.requestDirectUpiClarification({
    paymentId: a.attempt.paymentId,
    actor: FINANCE_ACTOR,
    note: "Please recheck the UTR from your UPI app.",
  });
  const corrected = uniqueUtr("COR");
  const resubmitted = await directUpi.submitDirectUpiReference({
    token: a.quoteToken,
    paymentId: a.attempt.paymentId,
    utr: corrected,
  });
  assert.equal(resubmitted.utr, corrected);
  assert.equal(resubmitted.clarificationRequestedAt, null);
  assert.equal(resubmitted.status, "PENDING_VERIFICATION");

  const c = await startAttempt();
  await expectDirectUpiError(
    directUpi.submitDirectUpiReference({
      token: c.quoteToken,
      paymentId: c.attempt.paymentId,
      utr,
    }),
    "DUPLICATE_UTR",
    409,
  );
});

test("regression 7: wrong amount or mismatched evidence cannot verify a payment", async () => {
  const { attempt, utr } = await startAttemptWithUtr(100_000);

  await expectDirectUpiError(
    verifyPayment(attempt, utr, 99_999),
    "AMOUNT_MISMATCH",
    409,
  );
  await expectDirectUpiError(
    verifyPayment(attempt, utr, 100_001),
    "AMOUNT_MISMATCH",
    409,
  );
  await expectDirectUpiError(
    verifyPayment(attempt, uniqueUtr(), 100_000),
    "UTR_MISMATCH",
    409,
  );
  await expectDirectUpiError(
    verifyPayment(attempt, utr, 100_000, { statementReference: "" }),
    "INVALID_STATEMENT_EVIDENCE",
    400,
  );
  await expectDirectUpiError(
    verifyPayment(attempt, utr, 100_000, { bankTransactionReference: "x" }),
    "INVALID_BANK_REFERENCE",
    400,
  );
  await expectDirectUpiError(
    verifyPayment(attempt, utr, 100_000, { transactionDate: "2999-01-01" }),
    "FUTURE_TRANSACTION_DATE",
    400,
  );

  assert.equal(
    await scalar<string>(`SELECT status FROM payments WHERE id = $1`, [attempt.paymentId]),
    "review",
  );
  assert.equal(
    await scalar<number>(
      `SELECT COUNT(*)::int FROM direct_upi_bank_credits WHERE payment_id = $1`,
      [attempt.paymentId],
    ),
    0,
  );
  assert.equal(
    await scalar<number>(`SELECT COUNT(*)::int FROM invoices WHERE payment_id = $1`, [
      attempt.paymentId,
    ]),
    0,
  );
});

test("regression 8: unauthorized operators cannot verify direct UPI payments", async () => {
  const { attempt, utr } = await startAttemptWithUtr(100_000);
  const evidence = evidenceFor(utr, 100_000);

  await assert.rejects(
    directUpi.verifyDirectUpiPayment({
      paymentId: attempt.paymentId,
      actor: actor("viewer@example.com", ["payments:read"]),
      ...evidence,
    }),
    /permission/i,
  );
  await assert.rejects(
    directUpi.verifyDirectUpiPayment({
      paymentId: attempt.paymentId,
      actor: actor("nobody@example.com", []),
      ...evidence,
    }),
    /permission/i,
  );
  await assert.rejects(
    directUpi.verifyDirectUpiPayment({
      paymentId: attempt.paymentId,
      actor: actor("", ["payments:verify"]),
      ...evidence,
    }),
    /authenticated admin/i,
  );
  await assert.rejects(
    directUpi.rejectDirectUpiPayment({
      paymentId: attempt.paymentId,
      actor: actor("viewer@example.com", ["payments:read"]),
      reason: "Not authorised to reject",
    }),
    /permission/i,
  );

  assert.equal(
    await scalar<string>(`SELECT status FROM payments WHERE id = $1`, [attempt.paymentId]),
    "review",
  );
  assert.equal(
    await scalar<number>(
      `SELECT COUNT(*)::int FROM direct_upi_bank_credits WHERE payment_id = $1`,
      [attempt.paymentId],
    ),
    0,
  );
});

test("regression 9: concurrent verifications settle once and one bank credit settles one order", async () => {
  const { attempt, utr } = await startAttemptWithUtr(100_000);
  const evidence = evidenceFor(utr, 100_000);
  const results = await Promise.all([
    directUpi.verifyDirectUpiPayment({
      paymentId: attempt.paymentId,
      actor: FINANCE_ACTOR,
      ...evidence,
    }),
    directUpi.verifyDirectUpiPayment({
      paymentId: attempt.paymentId,
      actor: FINANCE_ACTOR,
      ...evidence,
    }),
  ]);
  assert.equal(results.filter((item) => item.idempotent === false).length, 1);
  assert.equal(results.filter((item) => item.idempotent === true).length, 1);
  assert.equal(results[0].creditId, results[1].creditId);
  assert.equal(
    await scalar<number>(
      `SELECT COUNT(*)::int FROM direct_upi_bank_credits WHERE payment_id = $1`,
      [attempt.paymentId],
    ),
    1,
  );
  assert.equal(
    await scalar<number>(`SELECT COUNT(*)::int FROM invoices WHERE payment_id = $1`, [
      attempt.paymentId,
    ]),
    1,
  );
  assert.equal(
    await scalar<number>(
      `SELECT COUNT(*)::int FROM audit_logs WHERE entity_id = $1 AND action = 'verify_direct_upi_payment'`,
      [attempt.paymentId],
    ),
    1,
  );
  assert.equal(
    await scalar<string>(`SELECT status FROM payments WHERE id = $1`, [attempt.paymentId]),
    "paid",
  );

  // Two different orders cannot share the same SBI bank transaction reference
  // even when verified at the same time.
  const first = await startAttemptWithUtr(100_000);
  const second = await startAttemptWithUtr(100_000);
  const sharedBankReference = uniqueBankRef();
  const settled = await Promise.allSettled([
    verifyPayment(first.attempt, first.utr, 100_000, {
      bankTransactionReference: sharedBankReference,
    }),
    verifyPayment(second.attempt, second.utr, 100_000, {
      bankTransactionReference: sharedBankReference,
    }),
  ]);
  const fulfilled = settled.filter((item) => item.status === "fulfilled");
  const rejected = settled.filter((item) => item.status === "rejected");
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  const rejection = (rejected[0] as PromiseRejectedResult).reason as {
    code?: string;
  };
  assert.equal(rejection.code, "DUPLICATE_BANK_REFERENCE");
  assert.equal(
    await scalar<number>(
      `SELECT COUNT(*)::int FROM direct_upi_bank_credits WHERE UPPER(sbi_transaction_reference) = $1`,
      [sharedBankReference],
    ),
    1,
  );
  assert.equal(
    await scalar<number>(
      `SELECT COUNT(*)::int FROM payments WHERE id IN ($1, $2) AND status = 'paid'`,
      [first.attempt.paymentId, second.attempt.paymentId],
    ),
    1,
  );
});

test("regression 10: browser return or customer UTR cannot mark direct UPI paid", async () => {
  const { attempt, quoteToken, utr } = await startAttemptWithUtr(100_000);

  // The legacy gateway-style confirmation helper is gone; the only settlement
  // path is the evidence-backed direct UPI verification queue.
  assert.equal("confirmPayment" in quotePayments, false);

  // Even an authenticated operator cannot settle from the customer's UTR alone.
  await expectDirectUpiError(
    directUpi.verifyDirectUpiPayment({
      paymentId: attempt.paymentId,
      actor: FINANCE_ACTOR,
      utr,
      creditedAmountPaise: 100_000,
      bankTransactionReference: "",
      transactionDate: todayIso(),
      statementReference: "",
      evidenceType: "bank_statement",
    }),
    "INVALID_BANK_REFERENCE",
    400,
  );

  assert.equal(
    await scalar<string>(`SELECT status FROM payments WHERE id = $1`, [attempt.paymentId]),
    "review",
  );
  assert.equal(
    await scalar<number>(
      `SELECT COUNT(*)::int FROM direct_upi_bank_credits WHERE payment_id = $1`,
      [attempt.paymentId],
    ),
    0,
  );
  assert.equal(
    await scalar<number>(`SELECT COUNT(*)::int FROM invoices WHERE payment_id = $1`, [
      attempt.paymentId,
    ]),
    0,
  );

  const quote = await loadQuote(quoteToken);
  assert.equal(quote.payment?.status, "review");
  assert.equal(quote.payment?.logicalState, "PENDING_VERIFICATION");
  assert.equal(quote.payment?.utr, utr);
  assert.equal(quote.payment?.confirmedAt, null);
  assert.equal(quote.outstandingPaise, 100_000);

  // Even after the UTR is submitted, the pending attempt cannot be cancelled
  // by the browser to rewrite history.
  await expectDirectUpiError(
    directUpi.cancelDirectUpiPayment({ token: quoteToken, paymentId: attempt.paymentId }),
    "PAYMENT_REFERENCE_SUBMITTED",
    409,
  );
});


test("regression 11: cancelled UPI payment stays failed/cancelled and cannot be verified", async () => {
  const { attempt, quote, quoteToken } = await startAttempt(100_000);
  const cancelled = await directUpi.cancelDirectUpiPayment({
    token: quoteToken,
    paymentId: attempt.paymentId,
  });
  assert.equal(cancelled.status, "CANCELLED");
  assert.equal(cancelled.rawStatus, "failed");
  assert.ok(cancelled.cancelledAt);
  assert.equal(cancelled.upiUri, attempt.upiUri);

  // Cancelling again is idempotent and returns the same closed attempt.
  const again = await directUpi.cancelDirectUpiPayment({
    token: quoteToken,
    paymentId: attempt.paymentId,
  });
  assert.equal(again.paymentId, attempt.paymentId);
  assert.equal(again.status, "CANCELLED");

  const utr = uniqueUtr();
  await expectDirectUpiError(
    directUpi.submitDirectUpiReference({ token: quoteToken, paymentId: attempt.paymentId, utr }),
    "PAYMENT_CLOSED",
    409,
  );
  await expectDirectUpiError(
    verifyPayment(attempt, utr, 100_000),
    "PAYMENT_CLOSED",
    409,
  );
  assert.equal(
    await scalar<number>(
      `SELECT COUNT(*)::int FROM direct_upi_bank_credits WHERE payment_id = $1`,
      [attempt.paymentId],
    ),
    0,
  );

  const quoteSummary = await loadQuote(quoteToken);
  assert.equal(quoteSummary.payment?.logicalState, "CANCELLED");

  const retry = await directUpi.startDirectUpiPayment({ quote });
  assert.notEqual(retry.paymentId, attempt.paymentId);
  assert.equal(retry.status, "PENDING");
});

test("regression 12: rejected/failed UPI payment closes the attempt and consumes the UTR", async () => {
  const { attempt, utr, quoteToken } = await startAttemptWithUtr(100_000);

  await assert.rejects(
    directUpi.rejectDirectUpiPayment({
      paymentId: attempt.paymentId,
      actor: FINANCE_ACTOR,
      reason: "no",
    }),
    /rejection reason/i,
  );

  const rejected = await directUpi.rejectDirectUpiPayment({
    paymentId: attempt.paymentId,
    actor: FINANCE_ACTOR,
    reason: "No matching credit found in the SBI statement.",
  });
  assert.equal(rejected.status, "FAILED");
  assert.equal(rejected.rawStatus, "failed");
  assert.equal(rejected.cancelledAt, null);
  assert.equal(rejected.failureReason, "No matching credit found in the SBI statement.");

  const evidence = evidenceFor(utr, 100_000);
  await expectDirectUpiError(
    directUpi.verifyDirectUpiPayment({
      paymentId: attempt.paymentId,
      actor: FINANCE_ACTOR,
      ...evidence,
    }),
    "PAYMENT_CLOSED",
    409,
  );

  // The rejected UTR remains on the payment row and cannot be recycled on a
  // fresh attempt for another order.
  const next = await startAttempt();
  await expectDirectUpiError(
    directUpi.submitDirectUpiReference({
      token: next.quoteToken,
      paymentId: next.attempt.paymentId,
      utr,
    }),
    "DUPLICATE_UTR",
    409,
  );

  const refreshed = await loadQuote(quoteToken);
  assert.equal(refreshed.payment?.logicalState, "FAILED");
  assert.ok(
    (
      await pool.query(
        `SELECT 1 FROM audit_logs WHERE entity_id = $1 AND action = 'reject_direct_upi_payment'`,
        [attempt.paymentId],
      )
    ).rowCount,
  );
});

test("regression 13: refunds require explicit bank evidence and never auto-complete", async () => {
  const { attempt, utr, quoteToken } = await startAttemptWithUtr(100_000);
  const verified = await verifyPayment(attempt, utr, 100_000);
  assert.equal(verified.status, "paid");
  assert.equal(verified.idempotent, false);

  const request = await finance.requestPaymentRefund({
    paymentId: attempt.paymentId,
    amountPaise: 100_000,
    reason: "Customer cancelled the work before installation",
    actorEmail: "requester@example.com",
  });
  assert.equal(
    await scalar<string>(`SELECT status FROM payments WHERE id = $1`, [attempt.paymentId]),
    "paid",
  );
  const pendingQuote = await loadQuote(quoteToken);
  assert.equal(pendingQuote.payment?.logicalState, "REFUND_PENDING");
  assert.equal(pendingQuote.payment?.status, "paid");

  // Same operator cannot process their own request; bank evidence is required.
  await assert.rejects(
    finance.processPaymentRefund({
      paymentId: attempt.paymentId,
      refundId: request.refundId,
      bankReference: "SBI/REFUND/001",
      actorEmail: "requester@example.com",
    }),
    /different authorized operator/i,
  );
  await assert.rejects(
    finance.processPaymentRefund({
      paymentId: attempt.paymentId,
      refundId: request.refundId,
      actorEmail: "reviewer@example.com",
    }),
    /refund reference is required/i,
  );
  assert.equal(
    await scalar<string>(`SELECT status FROM payments WHERE id = $1`, [attempt.paymentId]),
    "paid",
  );

  const processed = await finance.processPaymentRefund({
    paymentId: attempt.paymentId,
    refundId: request.refundId,
    bankReference: "SBI/REFUND/001",
    actorEmail: "reviewer@example.com",
  });
  assert.equal(processed.fullyRefunded, true);
  assert.equal(
    await scalar<string>(`SELECT status FROM payments WHERE id = $1`, [attempt.paymentId]),
    "refunded",
  );
  assert.equal(
    await scalar<string>(`SELECT status FROM payment_refunds WHERE id = $1`, [
      request.refundId,
    ]),
    "processed",
  );
  assert.equal(
    await scalar<string>(`SELECT status FROM payment_schedules WHERE id = $1`, [
      attempt.scheduleId,
    ]),
    "pending",
  );
  assert.equal(
    await scalar<number>(
      `SELECT COUNT(*)::int FROM direct_upi_bank_credits WHERE payment_id = $1`,
      [attempt.paymentId],
    ),
    1,
  );

  const refundedQuote = await loadQuote(quoteToken);
  assert.equal(refundedQuote.payment?.logicalState, "REFUNDED");
  const history = await directUpi.loadDirectUpiHistory(attempt.paymentId);
  assert.equal(history.credit?.utr, utr);
  assert.equal(history.payment.status, "REFUNDED");
});

test("regression 14: ledger, receipt, project and audit records stay consistent and immutable", async () => {
  const { attempt, utr, enquiryId } = await startAttemptWithUtr(100_000);
  const bankReference = uniqueBankRef();
  const verified = await verifyPayment(attempt, utr, 100_000, {
    bankTransactionReference: bankReference,
    statementReference: "SBI statement page 2 row 7",
    evidenceType: "bank_statement",
    notes: "Matched against SBI statement",
  });
  assert.equal(verified.idempotent, false);
  assert.ok(verified.creditId);

  const credit = (
    await pool.query<Record<string, unknown>>(
      `SELECT * FROM direct_upi_bank_credits WHERE payment_id = $1`,
      [attempt.paymentId],
    )
  ).rows[0];
  assert.equal(Number(credit.expected_amount_paise), 100_000);
  assert.equal(Number(credit.credited_amount_paise), 100_000);
  assert.equal(credit.currency, "INR");
  assert.equal(credit.utr, utr);
  assert.equal(credit.sbi_transaction_reference, bankReference);
  assert.equal(credit.statement_reference, "SBI statement page 2 row 7");
  assert.equal(credit.evidence_type, "bank_statement");
  assert.equal(credit.verified_by, "finance@example.com");
  assert.equal(String(credit.order_id), attempt.orderId);

  assert.equal(
    await scalar<number>(`SELECT COUNT(*)::int FROM invoices WHERE payment_id = $1`, [
      attempt.paymentId,
    ]),
    1,
  );
  assert.equal(
    await scalar<number>(`SELECT COUNT(*)::int FROM projects WHERE order_id = $1`, [
      attempt.orderId,
    ]),
    1,
  );
  assert.equal(
    await scalar<string>(`SELECT status FROM payment_schedules WHERE id = $1`, [
      attempt.scheduleId,
    ]),
    "paid",
  );
  assert.equal(
    await scalar<string>(`SELECT status FROM orders WHERE id = $1`, [attempt.orderId]),
    "confirmed",
  );
  assert.equal(
    await scalar<string>(`SELECT status FROM enquiries WHERE id = $1`, [enquiryId]),
    "converted",
  );
  const actions = (
    await pool.query<{ action: string }>(
      `SELECT action FROM audit_logs WHERE entity_id = $1 ORDER BY created_at ASC`,
      [attempt.paymentId],
    )
  ).rows.map((row) => row.action);
  for (const expected of [
    "start_direct_upi_payment",
    "submit_direct_upi_utr",
    "verify_direct_upi_payment",
    "settle_payment",
  ]) {
    assert.ok(actions.includes(expected), `missing audit action ${expected}`);
  }

  // The bank-credit evidence is append-only: no update or delete.
  await assert.rejects(
    pool.query(`UPDATE direct_upi_bank_credits SET notes = 'tampered' WHERE payment_id = $1`, [
      attempt.paymentId,
    ]),
    /immutable financial history/i,
  );
  await assert.rejects(
    pool.query(`DELETE FROM direct_upi_bank_credits WHERE payment_id = $1`, [
      attempt.paymentId,
    ]),
    /immutable financial history/i,
  );

  // Database constraints independently enforce exact amount, one credit per
  // payment, unique UTR/bank reference and INR currency.
  const other = await startAttempt();
  await assert.rejects(
    pool.query(
      `INSERT INTO direct_upi_bank_credits (
         payment_id, order_id, expected_amount_paise, credited_amount_paise, currency, utr,
         sbi_transaction_reference, transaction_date, statement_reference, verified_by
       )
       VALUES ($1, $2, 100000, 99999, 'INR', $3, $4, $5::date, 'statement', 'x@example.com')`,
      [
        other.attempt.paymentId,
        other.attempt.orderId,
        uniqueUtr(),
        uniqueBankRef(),
        todayIso(),
      ],
    ),
    /exact_amount_chk|check constraint/i,
  );
  // Unique UTR constraint also holds at the table level.
  await assert.rejects(
    pool.query(
      `INSERT INTO direct_upi_bank_credits (
         payment_id, order_id, expected_amount_paise, credited_amount_paise, currency, utr,
         sbi_transaction_reference, transaction_date, statement_reference, verified_by
       )
       VALUES ($1, $2, 100000, 100000, 'INR', $3, $4, $5::date, 'statement', 'x@example.com')`,
      [
        other.attempt.paymentId,
        other.attempt.orderId,
        utr,
        uniqueBankRef(),
        todayIso(),
      ],
    ),
    /idx_direct_upi_bank_credits_utr|duplicate key/i,
  );
});

test("regression 15: order/payment/milestone associations are enforced across tokens", async () => {
  const a = await startAttempt();
  const b = await startAttempt();

  // Payment belongs to A's order and A's selected milestone only.
  assert.equal(
    await scalar<string>(
      `SELECT id FROM orders WHERE enquiry_id = $1`,
      [a.enquiryId],
    ),
    a.attempt.orderId,
  );
  assert.equal(a.attempt.scheduleId, a.quote.schedules[0].id);
  const paymentRow = (
    await pool.query<{ order_id: string; schedule_id: string }>(
      `SELECT order_id, schedule_id FROM payments WHERE id = $1`,
      [a.attempt.paymentId],
    )
  ).rows[0];
  assert.equal(paymentRow.order_id, a.attempt.orderId);
  assert.equal(paymentRow.schedule_id, a.attempt.scheduleId);
  assert.notEqual(a.attempt.orderId, b.attempt.orderId);
  assert.notEqual(a.attempt.scheduleId, b.attempt.scheduleId);

  // A quote token from another quotation cannot operate A's payment.
  const utr = uniqueUtr();
  await expectDirectUpiError(
    directUpi.submitDirectUpiReference({
      token: b.quoteToken,
      paymentId: a.attempt.paymentId,
      utr,
    }),
    "NOT_FOUND",
    404,
  );
  await expectDirectUpiError(
    directUpi.cancelDirectUpiPayment({
      token: b.quoteToken,
      paymentId: a.attempt.paymentId,
    }),
    "NOT_FOUND",
    404,
  );

  // A milestone from another quotation cannot be selected for A.
  await expectDirectUpiError(
    directUpi.startDirectUpiPayment({
      quote: a.quote,
      scheduleId: b.attempt.scheduleId,
    }),
    "SCHEDULE_NOT_PAYABLE",
    409,
  );

  // Verification is only via the payment id and only affects A's order.
  await directUpi.submitDirectUpiReference({
    token: a.quoteToken,
    paymentId: a.attempt.paymentId,
    utr,
  });
  const verified = await verifyPayment(a.attempt, utr, 100_000);
  assert.equal(verified.paymentId, a.attempt.paymentId);
  assert.equal(
    await scalar<string>(`SELECT status FROM orders WHERE id = $1`, [a.attempt.orderId]),
    "confirmed",
  );
  assert.equal(
    await scalar<string>(`SELECT status FROM orders WHERE id = $1`, [b.attempt.orderId]),
    "pending",
  );
  assert.equal(
    await scalar<string>(`SELECT status FROM payments WHERE id = $1`, [b.attempt.paymentId]),
    "pending",
  );
});

test("regression 16: QR fallback is generated from the stored UPI URI for an attempt", async () => {
  const { attempt } = await startAttempt(100_000);
  const qr = await directUpi.generateUpiQrDataUrl(attempt.upiUri!);
  assert.ok(qr.startsWith("data:image/png;base64,"));
  const png = Buffer.from(qr.slice("data:image/png;base64,".length), "base64");
  assert.deepEqual([...png.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
  assert.equal(await directUpi.generateUpiQrDataUrl(attempt.upiUri!), qr);
});

test("regression 17: checkout status exposes the direct UPI attempt and hides it when unconfigured", async () => {
  const { attempt, quoteToken } = await startAttempt(100_000);
  const quote = await loadQuote(quoteToken);
  assert.equal(quote.payment?.provider, "direct_upi");
  assert.equal(quote.payment?.logicalState, "PENDING");
  assert.equal(quote.payment?.checkoutUrl, attempt.upiUri);
  assert.equal(quote.payment?.paymentReference, attempt.paymentReference);
  assert.equal(quote.payment?.directUpi?.status, "PENDING");
  assert.equal(quote.payment?.directUpi?.scheduleId, attempt.scheduleId);

  try {
    clearUpiEnv();
    assert.equal(directUpi.isDirectUpiAvailable(), false);
    assert.equal(directUpi.getPublicDirectUpiConfig(), null);
  } finally {
    applyUpiEnv();
  }
  assert.equal(directUpi.isDirectUpiAvailable(), true);
  assert.deepEqual(directUpi.getPublicDirectUpiConfig(), {
    vpa: TEST_VPA,
    payeeName: TEST_PAYEE,
  });
});
