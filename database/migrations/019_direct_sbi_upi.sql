-- Direct SBI UPI Intent payments: additive schema for direct-to-bank UPI
-- collection with manual bank-credit verification.
--
-- Design:
--   * Reuses payments/orders/payment_schedules/invoices/refunds/audit_logs.
--   * Provider = 'direct_upi', method = 'UPI_INTENT'.
--   * The UPI Intent URI is stored in payments.checkout_url; the unique attempt
--     reference (used as the UPI `tn`) is stored in provider_order_id.
--   * The merchant VPA/payee name are snapshotted on the attempt.
--   * A verification row in direct_upi_bank_credits is required to mark a
--     direct UPI payment paid. The table is append-only and enforces exact
--     amount, INR currency, one credit per payment and globally unique UTR and
--     SBI bank transaction reference.
--
-- This migration does not seed any bank account, VPA, merchant credentials or
-- activate production settlement. YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED
-- remains false.

ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS upi_vpa TEXT,
  ADD COLUMN IF NOT EXISTS upi_payee_name TEXT,
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS clarification_requested_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS clarification_note TEXT,
  ADD COLUMN IF NOT EXISTS utr_submitted_at TIMESTAMPTZ;

-- Direct-UPI attempts must carry the validated merchant snapshot and be INR.
-- NOT VALID keeps the migration safe if any pre-existing rows were hand-added,
-- while enforcing the contract on every new insert/update.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'payments_direct_upi_contract_chk'
       AND conrelid = 'payments'::regclass
  ) THEN
    ALTER TABLE payments
      ADD CONSTRAINT payments_direct_upi_contract_chk
      CHECK (
        provider <> 'direct_upi'
        OR (
          method = 'UPI_INTENT'
          AND currency = 'INR'
          AND upi_vpa IS NOT NULL
          AND upi_payee_name IS NOT NULL
        )
      ) NOT VALID;
  END IF;
END $$;

-- No UTR may be attached to two direct-UPI attempts (including rejected or
-- closed attempts, so a rejected claim cannot be recycled against another order).
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_direct_upi_utr_unique
  ON payments (UPPER(BTRIM(utr)))
  WHERE provider = 'direct_upi'
    AND utr IS NOT NULL
    AND BTRIM(utr) <> '';

-- Every attempt's UPI transaction reference (`tn`) is unique.
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_direct_upi_reference_unique
  ON payments (provider_order_id)
  WHERE provider = 'direct_upi'
    AND provider_order_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_payments_direct_upi_queue
  ON payments (status, COALESCE(utr_submitted_at, created_at) DESC)
  WHERE provider = 'direct_upi';

CREATE TABLE IF NOT EXISTS direct_upi_bank_credits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id UUID NOT NULL UNIQUE REFERENCES payments(id) ON DELETE RESTRICT,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  expected_amount_paise BIGINT NOT NULL CHECK (expected_amount_paise > 0),
  credited_amount_paise BIGINT NOT NULL CHECK (credited_amount_paise > 0),
  currency CHAR(3) NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  utr TEXT NOT NULL CHECK (CHAR_LENGTH(BTRIM(utr)) BETWEEN 6 AND 64),
  sbi_transaction_reference TEXT NOT NULL
    CHECK (CHAR_LENGTH(BTRIM(sbi_transaction_reference)) BETWEEN 4 AND 80),
  transaction_date DATE NOT NULL,
  statement_reference TEXT NOT NULL
    CHECK (CHAR_LENGTH(BTRIM(statement_reference)) BETWEEN 3 AND 240),
  evidence_type VARCHAR(30) NOT NULL DEFAULT 'bank_statement'
    CHECK (evidence_type IN ('bank_statement', 'bank_portal', 'passbook', 'other')),
  notes TEXT CHECK (notes IS NULL OR CHAR_LENGTH(notes) <= 1000),
  verified_by TEXT NOT NULL CHECK (BTRIM(verified_by) <> ''),
  verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT direct_upi_bank_credits_exact_amount_chk
    CHECK (credited_amount_paise = expected_amount_paise)
);

-- One bank credit cannot settle two payments/orders.
CREATE UNIQUE INDEX IF NOT EXISTS idx_direct_upi_bank_credits_utr
  ON direct_upi_bank_credits (UPPER(BTRIM(utr)));

CREATE UNIQUE INDEX IF NOT EXISTS idx_direct_upi_bank_credits_bank_reference
  ON direct_upi_bank_credits (UPPER(BTRIM(sbi_transaction_reference)));

CREATE INDEX IF NOT EXISTS idx_direct_upi_bank_credits_order
  ON direct_upi_bank_credits(order_id);

CREATE INDEX IF NOT EXISTS idx_direct_upi_bank_credits_verified_at
  ON direct_upi_bank_credits(verified_at DESC);

-- Verification evidence is immutable history. Corrections require a new
-- audited reversal/refund process; rows are never edited or deleted.
CREATE OR REPLACE FUNCTION mmh_block_immutable_history()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Immutable financial history table % cannot be modified or deleted.', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
     WHERE tgname = 'trg_direct_upi_bank_credits_immutable'
       AND tgrelid = 'direct_upi_bank_credits'::regclass
  ) THEN
    CREATE TRIGGER trg_direct_upi_bank_credits_immutable
      BEFORE UPDATE OR DELETE ON direct_upi_bank_credits
      FOR EACH ROW EXECUTE FUNCTION mmh_block_immutable_history();
  END IF;
END $$;
