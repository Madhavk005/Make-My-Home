# Make My Home — Database Change Plan

> **Historical document — 2026-12-21:** The YOUPI-PG gateway integration described here was removed on 2026-12-21. Direct SBI UPI with manual bank-credit verification is now the only online payment path. See [DIRECT_SBI_UPI_IMPLEMENTATION.md](./DIRECT_SBI_UPI_IMPLEMENTATION.md) and [BANK_ACCOUNTS_AND_SETTLEMENT_RECONCILIATION.md](./BANK_ACCOUNTS_AND_SETTLEMENT_RECONCILIATION.md) for current behavior. The `YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED` activation gate keeps its legacy name and remains in force.


**Companion to:** `ARCHITECTURE_AUDIT.md`, `PAYMENT_INTEGRATION_PLAN.md`  
**Authority:** raw SQL migrations in `database/migrations/`, applied by `scripts/migrate.ts`. Prisma mirrors only.

---

## 1. Rules

1. Every change is **additive** and wrapped in `IF NOT EXISTS` where PostgreSQL supports it.
2. No existing column is dropped or renamed in this plan.
3. New money columns are `BIGINT` **paise**. Existing `NUMERIC(12,2)` columns remain until a later cleanup.
4. Every financial state change runs in one transaction with row locks.
5. Historical financial records are never deleted. Corrections are new rows.
6. Each migration is recorded in `schema_migrations`, so it must be safe to re-run only once; use idempotent SQL for safety during development.

---

## 2. Existing schema snapshot

| Table | Key columns | Notes |
|---|---|---|
| `enquiries` | `quote_amount NUMERIC(12,2)`, `quote_token UUID UNIQUE`, `quote_approved_at`, `customer_email` | Quotation is overwritten on re-quote |
| `orders` | `enquiry_id`, `amount NUMERIC(12,2)`, `gateway_order_id`, `status` | No unique constraint on `enquiry_id` |
| `payments` | `order_id`, `provider`, `provider_payment_id UNIQUE`, `amount NUMERIC(12,2)`, `status` | Status check: pending/review/paid/failed/refunded |
| `payment_webhook_events` | `delivery_id PK`, `payload JSONB` | Dedupe + raw evidence |
| `audit_logs` | `actor_email`, `action`, `entity_type`, `entity_id`, `details` | Reusable for payment audit |

---

## 3. Migration 008 — payment core extensions

**File:** `database/migrations/008_payment_core.sql`

### 3.1 Extend `payments`

```sql
ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS amount_paise BIGINT,
  ADD COLUMN IF NOT EXISTS currency CHAR(3) NOT NULL DEFAULT 'INR',
  ADD COLUMN IF NOT EXISTS provider_order_id TEXT,
  ADD COLUMN IF NOT EXISTS schedule_id UUID,
  ADD COLUMN IF NOT EXISTS settlement_state TEXT,
  ADD COLUMN IF NOT EXISTS observed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reconciled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reconciled_by TEXT,
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

-- Backfill paise from the existing numeric amount.
UPDATE payments
   SET amount_paise = ROUND(amount * 100)::BIGINT
 WHERE amount_paise IS NULL;

-- Only enforce NOT NULL after the backfill.
ALTER TABLE payments
  ALTER COLUMN amount_paise SET NOT NULL;

ALTER TABLE payments
  ADD CONSTRAINT payments_amount_paise_positive
  CHECK (amount_paise > 0) NOT VALID;

ALTER TABLE payments
  VALIDATE CONSTRAINT payments_amount_paise_positive;

CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_idempotency_key
  ON payments(idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_payments_schedule
  ON payments(schedule_id);
```

> `settlement_state` already exists from migration 007. `ADD COLUMN IF NOT EXISTS` keeps this safe.

### 3.2 Expand the status constraint

The current inline check is named `payments_status_check`. Drop and recreate with legacy + new values.

```sql
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_status_check;

ALTER TABLE payments
  ADD CONSTRAINT payments_status_check
  CHECK (status IN (
    -- legacy values kept for existing rows
    'pending', 'review', 'paid', 'failed', 'refunded',
    -- new lifecycle
    'created', 'observed_success', 'reconciliation_pending',
    'reconciled', 'expired', 'refund_pending'
  ));
```

Application rule: `paid` is a legacy alias. New code writes `reconciled` and renders it as "Paid / Reconciled".

### 3.3 Order uniqueness and integrity

Before adding the unique index, detect duplicates:

```sql
-- Pre-flight (run manually). Must return zero rows.
SELECT enquiry_id, COUNT(*)
  FROM orders
 WHERE enquiry_id IS NOT NULL
 GROUP BY enquiry_id
HAVING COUNT(*) > 1;
```

Then:

```sql
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_one_per_enquiry
  ON orders(enquiry_id)
  WHERE enquiry_id IS NOT NULL;
```

If duplicates exist, do **not** delete rows. Merge them in an audited data-fix migration after finance review.

### 3.4 Quotation versions (immutable snapshots)

```sql
CREATE TABLE IF NOT EXISTS quotation_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enquiry_id UUID NOT NULL REFERENCES enquiries(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK (version > 0),
  total_paise BIGINT NOT NULL CHECK (total_paise > 0),
  currency CHAR(3) NOT NULL DEFAULT 'INR',
  line_items JSONB NOT NULL DEFAULT '[]'::jsonb,
  terms TEXT,
  approved_at TIMESTAMPTZ,
  approved_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (enquiry_id, version)
);

CREATE INDEX IF NOT EXISTS idx_quotation_versions_enquiry
  ON quotation_versions(enquiry_id, version DESC);
```

Backfill one version per currently quoted enquiry:

```sql
INSERT INTO quotation_versions (enquiry_id, version, total_paise, approved_at, approved_by)
SELECT id, 1, ROUND(quote_amount * 100)::BIGINT, quote_approved_at, 'migration'
  FROM enquiries
 WHERE quote_amount IS NOT NULL
   AND quote_amount > 0
   AND quote_approved_at IS NOT NULL
ON CONFLICT (enquiry_id, version) DO NOTHING;
```

Future re-quotes insert version `MAX(version) + 1`; the previous version is never updated.

### 3.5 Payment schedules / milestones

```sql
CREATE TABLE IF NOT EXISTS payment_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  enquiry_id UUID NOT NULL REFERENCES enquiries(id) ON DELETE RESTRICT,
  sequence INTEGER NOT NULL CHECK (sequence > 0),
  milestone_key TEXT NOT NULL,
  label TEXT NOT NULL,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  currency CHAR(3) NOT NULL DEFAULT 'INR',
  due_date DATE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'partially_paid', 'paid', 'overdue', 'waived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (order_id, sequence),
  UNIQUE (order_id, milestone_key)
);

CREATE INDEX IF NOT EXISTS idx_payment_schedules_enquiry
  ON payment_schedules(enquiry_id, status);
CREATE INDEX IF NOT EXISTS idx_payment_schedules_due
  ON payment_schedules(due_date)
  WHERE status IN ('pending', 'partially_paid', 'overdue');

ALTER TABLE payments
  ADD CONSTRAINT payments_schedule_fk
  FOREIGN KEY (schedule_id) REFERENCES payment_schedules(id)
  ON DELETE RESTRICT;
```

Invariant: `SUM(payment_schedules.amount_paise) = quotation_versions.total_paise` for the active version. Enforce in application validation and a reconciliation report, not a database trigger (a partial schedule may be legitimate during setup).

Backfill a single full-payment schedule for existing orders:

```sql
INSERT INTO payment_schedules (order_id, enquiry_id, sequence, milestone_key, label, amount_paise)
SELECT o.id, o.enquiry_id, 1, 'full', 'Full quotation payment',
       ROUND(o.amount * 100)::BIGINT
  FROM orders o
 WHERE o.enquiry_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM payment_schedules s WHERE s.order_id = o.id)
ON CONFLICT (order_id, sequence) DO NOTHING;
```

### 3.6 Payment observations

```sql
CREATE TABLE IF NOT EXISTS payment_observations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id UUID REFERENCES payments(id) ON DELETE SET NULL,
  provider TEXT NOT NULL,
  provider_payment_id TEXT,
  provider_order_id TEXT,
  delivery_id TEXT,
  event TEXT NOT NULL,
  amount_paise BIGINT,
  currency CHAR(3) DEFAULT 'INR',
  utr TEXT,
  settlement_state TEXT,
  verification_level TEXT,
  source TEXT NOT NULL DEFAULT 'webhook',
  observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (provider, delivery_id)
);

CREATE INDEX IF NOT EXISTS idx_payment_observations_payment
  ON payment_observations(payment_id, observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_observations_utr
  ON payment_observations(utr)
  WHERE utr IS NOT NULL;
```

### 3.7 Bank statements and transactions

```sql
CREATE TABLE IF NOT EXISTS bank_statements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_label TEXT NOT NULL,
  source_filename TEXT NOT NULL,
  source_checksum TEXT NOT NULL,
  row_count INTEGER NOT NULL CHECK (row_count >= 0),
  period_start DATE,
  period_end DATE,
  imported_by TEXT NOT NULL,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (source_checksum)
);

CREATE TABLE IF NOT EXISTS bank_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  statement_id UUID NOT NULL REFERENCES bank_statements(id) ON DELETE RESTRICT,
  source_row INTEGER NOT NULL,
  value_date DATE NOT NULL,
  amount_paise BIGINT NOT NULL CHECK (amount_paise <> 0),
  direction TEXT NOT NULL CHECK (direction IN ('credit', 'debit')),
  reference TEXT,
  narration TEXT,
  counterparty TEXT,
  fingerprint TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (statement_id, source_row)
);

CREATE INDEX IF NOT EXISTS idx_bank_transactions_date
  ON bank_transactions(value_date DESC);
CREATE INDEX IF NOT EXISTS idx_bank_transactions_fingerprint
  ON bank_transactions(fingerprint);
```

A CSV is **operator-provided evidence**. Store `imported_by`, filename, checksum, and row numbers. Never label it "bank-verified" in the UI.

### 3.8 Reconciliation

```sql
CREATE TABLE IF NOT EXISTS payment_reconciliations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id UUID NOT NULL REFERENCES payments(id) ON DELETE RESTRICT,
  bank_transaction_id UUID NOT NULL REFERENCES bank_transactions(id) ON DELETE RESTRICT,
  state TEXT NOT NULL DEFAULT 'matched'
    CHECK (state IN ('matched', 'unmatched', 'reversed')),
  confidence NUMERIC(5,4),
  matched_by TEXT NOT NULL,
  matched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  notes TEXT,
  UNIQUE (payment_id, bank_transaction_id)
);

-- One active match per payment and per bank transaction.
CREATE UNIQUE INDEX IF NOT EXISTS idx_reconciliation_one_active_payment
  ON payment_reconciliations(payment_id)
  WHERE state = 'matched';
CREATE UNIQUE INDEX IF NOT EXISTS idx_reconciliation_one_active_transaction
  ON payment_reconciliations(bank_transaction_id)
  WHERE state = 'matched';
```

Unmatching sets `state = 'reversed'`, writes a reversal ledger entry, and preserves the row.

### 3.9 Refunds

```sql
CREATE TABLE IF NOT EXISTS payment_refunds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id UUID NOT NULL REFERENCES payments(id) ON DELETE RESTRICT,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'approved', 'sent', 'confirmed', 'rejected', 'failed')),
  requested_by TEXT NOT NULL,
  approved_by TEXT,
  provider_refund_id TEXT,
  independent_reference TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  confirmed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_payment_refunds_payment
  ON payment_refunds(payment_id, created_at DESC);
```

Rule: `SUM(refunds where status in ('approved','sent','confirmed')) <= payments.amount_paise`. Enforce in a transaction with a `SELECT ... FOR UPDATE` on the payment.

### 3.10 Immutable financial ledger

```sql
CREATE TABLE IF NOT EXISTS financial_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_no BIGSERIAL UNIQUE,
  payment_id UUID REFERENCES payments(id) ON DELETE RESTRICT,
  order_id UUID REFERENCES orders(id) ON DELETE RESTRICT,
  schedule_id UUID REFERENCES payment_schedules(id) ON DELETE RESTRICT,
  account TEXT NOT NULL CHECK (account IN (
    'customer_receivable', 'bank', 'revenue', 'refund_payable', 'adjustment'
  )),
  direction TEXT NOT NULL CHECK (direction IN ('debit', 'credit')),
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  currency CHAR(3) NOT NULL DEFAULT 'INR',
  source TEXT NOT NULL,
  source_ref TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by TEXT,
  UNIQUE (source, source_ref, account, direction)
);

CREATE INDEX IF NOT EXISTS idx_financial_ledger_payment
  ON financial_ledger(payment_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_financial_ledger_account
  ON financial_ledger(account, occurred_at);

CREATE OR REPLACE FUNCTION reject_ledger_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'financial_ledger is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS financial_ledger_no_update ON financial_ledger;
CREATE TRIGGER financial_ledger_no_update
  BEFORE UPDATE OR DELETE ON financial_ledger
  FOR EACH ROW EXECUTE FUNCTION reject_ledger_mutation();
```

Ledger entries are written only inside the transaction that confirms a payment, reconciles a match, or confirms a refund.

### 3.11 Audit

Reuse `audit_logs` with `entity_type = 'payment' | 'reconciliation' | 'refund' | 'schedule'`. No new table in v1.

Add indexes for finance queries:

```sql
CREATE INDEX IF NOT EXISTS idx_audit_logs_payment
  ON audit_logs(entity_id)
  WHERE entity_type IN ('payment', 'reconciliation', 'refund', 'schedule');
```

---

## 4. Migration 009 — concurrency and integrity hardening

Only after 008 is stable in staging.

```sql
-- One open attempt per schedule, not just per order.
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_one_open_per_schedule
  ON payments(schedule_id)
  WHERE status IN ('pending', 'review', 'created', 'observed_success', 'reconciliation_pending')
    AND schedule_id IS NOT NULL;

-- Fast lookup of the order the gateway thinks it is paying.
CREATE INDEX IF NOT EXISTS idx_orders_gateway_order_id
  ON orders(gateway_order_id);

-- Finance list performance.
CREATE INDEX IF NOT EXISTS idx_payments_created_at
  ON payments(created_at DESC);
```

---

## 5. Backfill and rollout order

1. Run pre-flight duplicate checks.
2. Apply `008_payment_core.sql` in staging.
3. Verify `amount_paise` matches `ROUND(amount*100)` for every row.
4. Verify one schedule per existing order and schedule total equals order amount.
5. Deploy code with `PAYMENT_CORE_V2=false` (writes legacy path only).
6. Enable mock-provider path in staging.
7. Enable `PAYMENT_CORE_V2=true` in production.
8. Apply `009` after one stable week.
9. Enable milestone UI only after schedules are verified.

---

## 6. Rollback

- Code: flip feature flags off. The legacy flow keeps using `payments.status` and `amount`.
- Schema: do **not** drop payment tables or columns in production. A rollback migration should only drop newly created indexes if they cause an incident, never financial data.
- Ledger: append a reversal entry; never update or delete.

---

## 7. Explicit non-goals in this plan

- No merge of the YOUPI database.
- No removal of `NUMERIC(12,2)` columns.
- No automatic bank API integration.
- No automatic marking of `RECONCILED` from a webhook.
- No hard deletion of payment, refund, statement, or ledger rows.
