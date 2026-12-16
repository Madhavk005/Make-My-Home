import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { config as loadDotenv } from "dotenv";
import { Client, type Pool, type PoolClient } from "pg";

loadDotenv({ path: [".env.local", ".env"] });

const baseUrl = process.env.TEST_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim();
const schema = `mmh_fin_test_${randomUUID().replace(/-/g, "").slice(0, 20)}`;

type FinanceModule = typeof import("../../src/lib/finance");
type QuotePaymentsModule = typeof import("../../src/lib/quote-payments");
type PaymentSchedulesModule = typeof import("../../src/lib/payment-schedules");
type ProjectsModule = typeof import("../../src/lib/projects");

let pool: Pool;
let finance: FinanceModule;
let quotePayments: QuotePaymentsModule;
let paymentSchedules: PaymentSchedulesModule;
let projects: ProjectsModule;
let schemaCreated = false;

type SeedOptions = {
  paymentStatus?: "pending" | "review" | "paid" | "failed" | "refunded";
  scheduleStatus?: "pending" | "paid";
  orderStatus?: "pending" | "confirmed" | "processing" | "fulfilled" | "cancelled" | "refunded";
  enquiryStatus?: "quoted" | "converted" | "cancelled";
  amountPaise?: number;
};

type SeededPayment = {
  enquiryId: string;
  orderId: string;
  scheduleId: string;
  paymentId: string;
  providerPaymentId: string;
  providerOrderId: string;
  amountPaise: number;
  quoteToken: string;
};

async function seedPayment(options: SeedOptions = {}): Promise<SeededPayment> {
  const amountPaise = options.amountPaise ?? 100_000;
  const paymentStatus = options.paymentStatus ?? "review";
  const scheduleStatus =
    options.scheduleStatus ?? (paymentStatus === "paid" ? "paid" : "pending");
  const orderStatus =
    options.orderStatus ?? (paymentStatus === "paid" ? "confirmed" : "pending");
  const enquiryStatus =
    options.enquiryStatus ?? (paymentStatus === "paid" ? "converted" : "quoted");

  const enquiryId = randomUUID();
  const orderId = randomUUID();
  const scheduleId = randomUUID();
  const paymentId = randomUUID();
  const providerPaymentId = `pay_${randomUUID()}`;
  const providerOrderId = `ord_${randomUUID()}`;
  const quoteToken = randomUUID();
  const amountRupees = (amountPaise / 100).toFixed(2);

  await pool.query(
    `INSERT INTO enquiries (
       id, customer_name, customer_phone, customer_email, status, quote_amount, quote_token
     )
     VALUES ($1, 'Financial Test Customer', '9999999999', NULL, $2, $3, $4)`,
    [enquiryId, enquiryStatus, amountRupees, quoteToken],
  );

  await pool.query(
    `INSERT INTO orders (id, enquiry_id, amount, status, gateway_order_id)
     VALUES ($1, $2, $3, $4, $5)`,
    [orderId, enquiryId, amountRupees, orderStatus, providerOrderId],
  );

  await pool.query(
    `INSERT INTO payment_schedules (
       id, enquiry_id, order_id, sequence, milestone_key, label, amount_paise,
       status, paid_at, enabled_at, enabled_by
     )
     VALUES ($1, $2, $3, 1, 'full', 'Full quotation payment', $4, $5, $6, NOW(), 'test')
    `,
    [
      scheduleId,
      enquiryId,
      orderId,
      amountPaise,
      scheduleStatus,
      scheduleStatus === "paid" ? new Date() : null,
    ],
  );

  await pool.query(
    `INSERT INTO payments (
       id, order_id, schedule_id, provider, provider_payment_id, provider_order_id,
       amount, amount_paise, currency, status, method, utr, confirmed_by, confirmed_at
     )
     VALUES ($1, $2, $3, 'youpi', $4, $5, $6, $7, 'INR', $8, 'MANUAL_UPI', $9, $10, $11)`,
    [
      paymentId,
      orderId,
      scheduleId,
      providerPaymentId,
      providerOrderId,
      amountRupees,
      amountPaise,
      paymentStatus,
      paymentStatus === "review" ? "UTR-TEST-123" : null,
      paymentStatus === "paid" ? "test@example.com" : null,
      paymentStatus === "paid" ? new Date() : null,
    ],
  );

  return {
    enquiryId,
    orderId,
    scheduleId,
    paymentId,
    providerPaymentId,
    providerOrderId,
    amountPaise,
    quoteToken,
  };
}

async function inTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function issueInvoice(paymentId: string): Promise<string> {
  return inTransaction(async (client) => {
    const invoiceId = await finance.issueInvoiceForPayment(client, { paymentId });
    if (!invoiceId) throw new Error("invoice was not created");
    return invoiceId;
  });
}

async function ensureProject(seeded: SeededPayment): Promise<string> {
  return inTransaction(async (client) => {
    const projectId = await projects.ensureProjectForOrder(client, {
      orderId: seeded.orderId,
      actorEmail: "ops@example.com",
    });
    if (!projectId) throw new Error("project was not created");
    return projectId;
  });
}

async function scalar<T = number>(sql: string, params: unknown[] = []): Promise<T> {
  const result = await pool.query(sql, params);
  const row = result.rows[0] as Record<string, unknown> | undefined;
  return (row ? Object.values(row)[0] : undefined) as T;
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
    const files = (await readdir(migrationsDir))
      .filter((file) => file.endsWith(".sql"))
      .sort();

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

  // The child process only exercises local finance logic; never send email and
  // never select the mock provider through an inherited shell environment.
  process.env.PAYMENT_PROVIDER = "youpi";
  process.env.RESEND_API_KEY = "";
  (process.env as Record<string, string | undefined>).NODE_ENV =
    process.env.NODE_ENV || "test";

  const db = await import("../../src/lib/db");
  pool = db.pool;
  finance = await import("../../src/lib/finance");
  quotePayments = await import("../../src/lib/quote-payments");
  paymentSchedules = await import("../../src/lib/payment-schedules");
  projects = await import("../../src/lib/projects");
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

test("concurrent invoice issuance creates exactly one receipt", async () => {
  const seeded = await seedPayment({
    paymentStatus: "paid",
    orderStatus: "confirmed",
    enquiryStatus: "converted",
  });

  const first = await pool.connect();
  const second = await pool.connect();

  const issueOn = async (client: PoolClient): Promise<string> => {
    await client.query("BEGIN");
    try {
      const invoiceId = await finance.issueInvoiceForPayment(client, {
        paymentId: seeded.paymentId,
      });
      if (!invoiceId) throw new Error("invoice was not created");
      await client.query("COMMIT");
      return invoiceId;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  };

  try {
    const [firstId, secondId] = await Promise.all([issueOn(first), issueOn(second)]);
    assert.equal(firstId, secondId);
  } finally {
    first.release();
    second.release();
  }

  assert.equal(
    await scalar<number>(
      `SELECT COUNT(*)::int FROM invoices WHERE payment_id = $1`,
      [seeded.paymentId],
    ),
    1,
  );
});

test("duplicate webhook deliveries apply once and cannot reopen a refund", async () => {
  const seeded = await seedPayment({
    paymentStatus: "review",
    orderStatus: "pending",
    enquiryStatus: "quoted",
  });

  const payload: Parameters<typeof quotePayments.applyYoupiWebhook>[0] = {
    event: "MANUAL_REVIEW",
    paymentId: seeded.providerPaymentId,
    orderId: seeded.providerOrderId,
    method: "MANUAL_UPI",
    currency: "INR",
    amount: (seeded.amountPaise / 100).toFixed(2),
    amountPaise: seeded.amountPaise,
    utr: "UTR-WEBHOOK-1",
  };

  const first = await quotePayments.applyYoupiWebhook(payload, "delivery-1");
  assert.equal(first.duplicate, false);
  assert.equal(first.applied, true);

  const duplicate = await quotePayments.applyYoupiWebhook(payload, "delivery-1");
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.applied, false);

  assert.equal(
    await scalar<string>(`SELECT status FROM payments WHERE id = $1`, [seeded.paymentId]),
    "review",
  );
  assert.equal(
    await scalar<number>(`SELECT COUNT(*)::int FROM payment_webhook_events`),
    1,
  );

  await pool.query(`UPDATE payments SET status = 'refunded' WHERE id = $1`, [
    seeded.paymentId,
  ]);

  const afterRefund = await quotePayments.applyYoupiWebhook(
    { ...payload, event: "SUCCESS", utr: "UTR-WEBHOOK-2" },
    "delivery-2",
  );
  assert.equal(afterRefund.duplicate, false);
  assert.equal(afterRefund.applied, true);
  assert.equal(
    await scalar<string>(`SELECT status FROM payments WHERE id = $1`, [seeded.paymentId]),
    "refunded",
  );
});

test("a partial refund leaves the settled milestone and order in place", async () => {
  const seeded = await seedPayment({
    paymentStatus: "paid",
    orderStatus: "confirmed",
    enquiryStatus: "converted",
  });
  const invoiceId = await issueInvoice(seeded.paymentId);

  const request = await finance.requestPaymentRefund({
    paymentId: seeded.paymentId,
    amountPaise: 40_000,
    reason: "Partial scope reduction",
    actorEmail: "requester@example.com",
  });

  const result = await finance.processPaymentRefund({
    paymentId: seeded.paymentId,
    refundId: request.refundId,
    bankReference: "UTR-REFUND-PARTIAL",
    actorEmail: "reviewer@example.com",
  });

  assert.equal(result.fullyRefunded, false);
  assert.equal(
    await scalar<string>(`SELECT status FROM payments WHERE id = $1`, [seeded.paymentId]),
    "paid",
  );
  assert.equal(
    await scalar<string>(`SELECT status FROM payment_schedules WHERE id = $1`, [
      seeded.scheduleId,
    ]),
    "paid",
  );
  assert.equal(
    await scalar<string>(`SELECT status FROM orders WHERE id = $1`, [seeded.orderId]),
    "confirmed",
  );
  assert.equal(
    await scalar<string>(`SELECT status FROM enquiries WHERE id = $1`, [seeded.enquiryId]),
    "converted",
  );
  assert.equal(
    await scalar<string>(`SELECT status FROM payment_refunds WHERE id = $1`, [request.refundId]),
    "processed",
  );
  assert.equal(
    await scalar<number>(`SELECT COUNT(*)::int FROM invoices WHERE id = $1`, [invoiceId]),
    1,
  );
});

test("a full refund reverses the milestone, reopens the quote and cancels the project", async () => {
  const seeded = await seedPayment({
    paymentStatus: "paid",
    orderStatus: "confirmed",
    enquiryStatus: "converted",
  });
  await issueInvoice(seeded.paymentId);
  const projectId = await ensureProject(seeded);

  const request = await finance.requestPaymentRefund({
    paymentId: seeded.paymentId,
    amountPaise: seeded.amountPaise,
    reason: "Customer cancelled the work",
    actorEmail: "requester@example.com",
  });

  const result = await finance.processPaymentRefund({
    paymentId: seeded.paymentId,
    refundId: request.refundId,
    bankReference: "UTR-REFUND-FULL",
    actorEmail: "reviewer@example.com",
  });

  assert.equal(result.fullyRefunded, true);
  assert.equal(
    await scalar<string>(`SELECT status FROM payments WHERE id = $1`, [seeded.paymentId]),
    "refunded",
  );

  const schedule = await pool.query<{ status: string; paid_at: Date | null }>(
    `SELECT status, paid_at FROM payment_schedules WHERE id = $1`,
    [seeded.scheduleId],
  );
  assert.equal(schedule.rows[0].status, "pending");
  assert.equal(schedule.rows[0].paid_at, null);

  assert.equal(
    await scalar<string>(`SELECT status FROM orders WHERE id = $1`, [seeded.orderId]),
    "refunded",
  );
  assert.equal(
    await scalar<string>(`SELECT status FROM enquiries WHERE id = $1`, [seeded.enquiryId]),
    "quoted",
  );
  assert.equal(
    await scalar<string>(`SELECT status FROM projects WHERE id = $1`, [projectId]),
    "cancelled",
  );
  assert.equal(
    await scalar<number>(
      `SELECT COUNT(*)::int FROM project_status_history
        WHERE project_id = $1 AND to_status = 'cancelled'`,
      [projectId],
    ),
    1,
  );

  const summary = await paymentSchedules.loadScheduleSummary(
    seeded.enquiryId,
    seeded.amountPaise,
  );
  assert.equal(summary.paidPaise, 0);
  assert.equal(summary.outstandingPaise, seeded.amountPaise);

  assert.equal(
    await scalar<string>(
      `SELECT details->>'scheduleReversed' FROM audit_logs
        WHERE action = 'process_refund' AND entity_id = $1
        ORDER BY created_at DESC LIMIT 1`,
      [seeded.paymentId],
    ),
    "true",
  );
});

test("settlement rolls back completely when the project cannot be created", async () => {
  const seeded = await seedPayment({
    paymentStatus: "review",
    orderStatus: "pending",
    enquiryStatus: "quoted",
  });

  await pool.query(`
    CREATE FUNCTION fail_project_insert() RETURNS trigger AS $$
    BEGIN
      RAISE EXCEPTION 'forced project failure';
    END;
    $$ LANGUAGE plpgsql
  `);
  await pool.query(`
    CREATE TRIGGER fail_project_insert_trigger
    BEFORE INSERT ON projects
    FOR EACH ROW EXECUTE FUNCTION fail_project_insert()
  `);

  try {
    await assert.rejects(
      () =>
        quotePayments.confirmPayment({
          paymentId: seeded.paymentId,
          decision: "verified",
          actorEmail: "finance@example.com",
        }),
      /forced project failure/,
    );
  } finally {
    await pool.query(`DROP TRIGGER IF EXISTS fail_project_insert_trigger ON projects`);
    await pool.query(`DROP FUNCTION IF EXISTS fail_project_insert()`);
  }

  assert.equal(
    await scalar<string>(`SELECT status FROM payments WHERE id = $1`, [seeded.paymentId]),
    "review",
  );
  assert.equal(
    await scalar<string>(`SELECT status FROM payment_schedules WHERE id = $1`, [
      seeded.scheduleId,
    ]),
    "pending",
  );
  assert.equal(
    await scalar<number>(`SELECT COUNT(*)::int FROM invoices WHERE payment_id = $1`, [
      seeded.paymentId,
    ]),
    0,
  );
  assert.equal(
    await scalar<number>(`SELECT COUNT(*)::int FROM projects WHERE order_id = $1`, [
      seeded.orderId,
    ]),
    0,
  );
  assert.equal(
    await scalar<string>(`SELECT status FROM orders WHERE id = $1`, [seeded.orderId]),
    "pending",
  );
  assert.equal(
    await scalar<string>(`SELECT status FROM enquiries WHERE id = $1`, [seeded.enquiryId]),
    "quoted",
  );

  const confirmation = await quotePayments.confirmPayment({
    paymentId: seeded.paymentId,
    decision: "verified",
    actorEmail: "finance@example.com",
  });
  assert.equal(confirmation.status, "paid");

  assert.equal(
    await scalar<string>(`SELECT status FROM payment_schedules WHERE id = $1`, [
      seeded.scheduleId,
    ]),
    "paid",
  );
  assert.equal(
    await scalar<number>(`SELECT COUNT(*)::int FROM invoices WHERE payment_id = $1`, [
      seeded.paymentId,
    ]),
    1,
  );
  assert.equal(
    await scalar<number>(`SELECT COUNT(*)::int FROM projects WHERE order_id = $1`, [
      seeded.orderId,
    ]),
    1,
  );
  assert.equal(
    await scalar<string>(`SELECT status FROM orders WHERE id = $1`, [seeded.orderId]),
    "confirmed",
  );
  assert.equal(
    await scalar<string>(`SELECT status FROM enquiries WHERE id = $1`, [seeded.enquiryId]),
    "converted",
  );
  assert.equal(
    await scalar<string>(
      `SELECT reconciliation_status FROM payments WHERE id = $1`,
      [seeded.paymentId],
    ),
    "unreconciled",
  );
});

test("a payment cannot be marked matched without bank evidence", async () => {
  const seeded = await seedPayment({
    paymentStatus: "paid",
    orderStatus: "confirmed",
    enquiryStatus: "converted",
  });

  await assert.rejects(
    () =>
      finance.reconcilePayment({
        paymentId: seeded.paymentId,
        reconciliationStatus: "matched",
        bankReference: null,
        actorEmail: "finance@example.com",
      }),
    /bank or statement reference/i,
  );

  await finance.reconcilePayment({
    paymentId: seeded.paymentId,
    reconciliationStatus: "matched",
    bankReference: "NEFT-STATEMENT-42",
    actorEmail: "finance@example.com",
  });

  const row = await pool.query<{ reconciliation_status: string; bank_reference: string }>(
    `SELECT reconciliation_status, bank_reference FROM payments WHERE id = $1`,
    [seeded.paymentId],
  );
  assert.equal(row.rows[0].reconciliation_status, "matched");
  assert.equal(row.rows[0].bank_reference, "NEFT-STATEMENT-42");
});
