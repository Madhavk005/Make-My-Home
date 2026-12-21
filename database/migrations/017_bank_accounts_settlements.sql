-- Bank accounts, gateway settlements, bank credits, reconciliation and
-- settlement exception workflow.
--
-- Additive only. Reuses payments/orders/enquiries/audit_logs/RBAC.
-- No bank account is seeded or activated by this migration. In particular the
-- proposed SBI account must be entered by an authorised operator, independently
-- verified, and only then configured/activated per the documented manual
-- YOUPI-PG merchant settlement process.

-- ---------------------------------------------------------------------------
-- Business bank accounts
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS bank_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  label VARCHAR(120) NOT NULL,
  bank_name VARCHAR(160) NOT NULL,
  account_holder_name VARCHAR(160) NOT NULL,
  account_number_encrypted TEXT NOT NULL,
  account_number_last4 CHAR(4) NOT NULL CHECK (account_number_last4 ~ '^[0-9]{4}$'),
  account_number_fingerprint TEXT NOT NULL,
  ifsc_code VARCHAR(11) NOT NULL CHECK (ifsc_code ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),
  branch_name VARCHAR(160),
  account_type VARCHAR(20) NOT NULL DEFAULT 'savings'
    CHECK (account_type IN ('savings', 'current', 'other')),
  upi_vpa VARCHAR(120),
  verification_status VARCHAR(20) NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'verified', 'rejected')),
  verified_at TIMESTAMPTZ,
  verified_by TEXT,
  verification_method VARCHAR(40),
  verification_reference TEXT,
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  settlement_status VARCHAR(30) NOT NULL DEFAULT 'not_configured'
    CHECK (settlement_status IN ('not_configured', 'active', 'inactive')),
  settlement_activated_at TIMESTAMPTZ,
  settlement_activated_by TEXT,
  gateway_receiving_account_ref VARCHAR(200),
  notes TEXT,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_bank_accounts_fingerprint
  ON bank_accounts(account_number_fingerprint);
CREATE UNIQUE INDEX IF NOT EXISTS idx_bank_accounts_one_primary
  ON bank_accounts(is_primary) WHERE is_primary = TRUE;
CREATE UNIQUE INDEX IF NOT EXISTS idx_bank_accounts_one_active_settlement
  ON bank_accounts(settlement_status) WHERE settlement_status = 'active';
CREATE INDEX IF NOT EXISTS idx_bank_accounts_created_at
  ON bank_accounts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bank_accounts_enabled
  ON bank_accounts(is_enabled, verification_status);

-- ---------------------------------------------------------------------------
-- Bank account verification history + append-only audit log
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS bank_account_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bank_account_id UUID NOT NULL REFERENCES bank_accounts(id) ON DELETE RESTRICT,
  action VARCHAR(30) NOT NULL CHECK (action IN ('submitted', 'verified', 'rejected')),
  method VARCHAR(40) NOT NULL,
  evidence_reference TEXT,
  notes TEXT,
  performed_by TEXT NOT NULL,
  verifier_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bank_account_verifications_account
  ON bank_account_verifications(bank_account_id, created_at DESC);

CREATE TABLE IF NOT EXISTS bank_account_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bank_account_id UUID REFERENCES bank_accounts(id) ON DELETE RESTRICT,
  actor_email TEXT,
  action VARCHAR(80) NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bank_account_audit_account
  ON bank_account_audit_logs(bank_account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bank_account_audit_created
  ON bank_account_audit_logs(created_at DESC);

-- ---------------------------------------------------------------------------
-- Actual bank credits (statement lines or manually recorded bank credits)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS bank_credits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bank_account_id UUID NOT NULL REFERENCES bank_accounts(id) ON DELETE RESTRICT,
  credit_reference VARCHAR(160) NOT NULL,
  bank_transaction_id VARCHAR(160),
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  credited_at TIMESTAMPTZ NOT NULL,
  value_date DATE,
  narration TEXT,
  source VARCHAR(30) NOT NULL DEFAULT 'manual_entry'
    CHECK (source IN ('manual_entry', 'statement_import')),
  statement_reference TEXT,
  imported_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (bank_account_id, credit_reference)
);

CREATE INDEX IF NOT EXISTS idx_bank_credits_account_date
  ON bank_credits(bank_account_id, credited_at DESC);
CREATE INDEX IF NOT EXISTS idx_bank_credits_reference
  ON bank_credits(credit_reference);

-- ---------------------------------------------------------------------------
-- Gateway settlement batches
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS gateway_settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider VARCHAR(40) NOT NULL DEFAULT 'youpi',
  settlement_reference VARCHAR(120) NOT NULL,
  provider_settlement_id VARCHAR(160),
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'reversed')),
  gross_amount_paise BIGINT NOT NULL CHECK (gross_amount_paise >= 0),
  fee_paise BIGINT NOT NULL DEFAULT 0 CHECK (fee_paise >= 0),
  tax_paise BIGINT NOT NULL DEFAULT 0 CHECK (tax_paise >= 0),
  net_amount_paise BIGINT NOT NULL CHECK (net_amount_paise >= 0),
  currency CHAR(3) NOT NULL DEFAULT 'INR',
  destination_bank_account_id UUID REFERENCES bank_accounts(id) ON DELETE RESTRICT,
  destination_masked_snapshot VARCHAR(40),
  expected_credit_date DATE,
  settled_at TIMESTAMPTZ,
  failed_at TIMESTAMPTZ,
  failure_reason TEXT,
  report_source VARCHAR(60),
  report_reference TEXT,
  bank_credit_id UUID REFERENCES bank_credits(id) ON DELETE SET NULL,
  notes TEXT,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (provider, settlement_reference),
  UNIQUE (bank_credit_id)
);

CREATE INDEX IF NOT EXISTS idx_gateway_settlements_status
  ON gateway_settlements(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_gateway_settlements_destination
  ON gateway_settlements(destination_bank_account_id);
CREATE INDEX IF NOT EXISTS idx_gateway_settlements_expected
  ON gateway_settlements(expected_credit_date);

-- ---------------------------------------------------------------------------
-- Settlement line items: mapping between MMH payments and gateway settlement
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS settlement_line_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  settlement_id UUID NOT NULL REFERENCES gateway_settlements(id) ON DELETE CASCADE,
  payment_id UUID REFERENCES payments(id) ON DELETE RESTRICT,
  gateway_payment_id TEXT,
  order_reference TEXT,
  utr TEXT,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  fee_paise BIGINT NOT NULL DEFAULT 0 CHECK (fee_paise >= 0),
  tax_paise BIGINT NOT NULL DEFAULT 0 CHECK (tax_paise >= 0),
  net_paise BIGINT NOT NULL CHECK (net_paise >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_settlement_line_items_settlement
  ON settlement_line_items(settlement_id);
CREATE INDEX IF NOT EXISTS idx_settlement_line_items_payment
  ON settlement_line_items(payment_id);
CREATE INDEX IF NOT EXISTS idx_settlement_line_items_gateway_payment
  ON settlement_line_items(gateway_payment_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_settlement_line_items_one_payment
  ON settlement_line_items(payment_id) WHERE payment_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_settlement_line_items_gateway_unique
  ON settlement_line_items(settlement_id, gateway_payment_id)
  WHERE gateway_payment_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Reconciliation runs, records and exception workflow
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS reconciliation_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  range_from DATE NOT NULL,
  range_to DATE NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'completed'
    CHECK (status IN ('running', 'completed', 'failed')),
  summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (range_to >= range_from)
);

CREATE INDEX IF NOT EXISTS idx_reconciliation_runs_created
  ON reconciliation_runs(created_at DESC);

CREATE TABLE IF NOT EXISTS reconciliation_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL REFERENCES reconciliation_runs(id) ON DELETE CASCADE,
  reconciliation_type VARCHAR(60) NOT NULL,
  status VARCHAR(20) NOT NULL
    CHECK (status IN ('matched', 'discrepancy', 'unmatched', 'duplicate')),
  payment_id UUID REFERENCES payments(id) ON DELETE SET NULL,
  settlement_id UUID REFERENCES gateway_settlements(id) ON DELETE SET NULL,
  line_item_id UUID REFERENCES settlement_line_items(id) ON DELETE SET NULL,
  bank_credit_id UUID REFERENCES bank_credits(id) ON DELETE SET NULL,
  bank_account_id UUID REFERENCES bank_accounts(id) ON DELETE SET NULL,
  expected_amount_paise BIGINT,
  actual_amount_paise BIGINT,
  difference_paise BIGINT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reconciliation_records_run
  ON reconciliation_records(run_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reconciliation_records_status
  ON reconciliation_records(status);

CREATE TABLE IF NOT EXISTS settlement_exceptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dedupe_key VARCHAR(240) NOT NULL,
  exception_type VARCHAR(60) NOT NULL
    CHECK (exception_type IN (
      'unsettled_payment', 'missing_settlement', 'amount_discrepancy',
      'fee_discrepancy', 'duplicate_settlement_reference', 'failed_settlement',
      'unmatched_bank_credit', 'wrong_destination'
    )),
  severity VARCHAR(20) NOT NULL DEFAULT 'medium'
    CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  status VARCHAR(20) NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'under_review', 'resolved')),
  title VARCHAR(240) NOT NULL,
  description TEXT NOT NULL,
  payment_id UUID REFERENCES payments(id) ON DELETE SET NULL,
  settlement_id UUID REFERENCES gateway_settlements(id) ON DELETE SET NULL,
  line_item_id UUID REFERENCES settlement_line_items(id) ON DELETE SET NULL,
  bank_credit_id UUID REFERENCES bank_credits(id) ON DELETE SET NULL,
  bank_account_id UUID REFERENCES bank_accounts(id) ON DELETE SET NULL,
  expected_amount_paise BIGINT,
  actual_amount_paise BIGINT,
  difference_paise BIGINT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  resolution_action VARCHAR(80),
  resolution_notes TEXT,
  resolved_by TEXT,
  resolved_at TIMESTAMPTZ,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_settlement_exceptions_open_dedupe
  ON settlement_exceptions(dedupe_key)
  WHERE status IN ('open', 'under_review');
CREATE INDEX IF NOT EXISTS idx_settlement_exceptions_status
  ON settlement_exceptions(status, severity, created_at DESC);

CREATE TABLE IF NOT EXISTS settlement_exception_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exception_id UUID NOT NULL REFERENCES settlement_exceptions(id) ON DELETE RESTRICT,
  event_type VARCHAR(40) NOT NULL,
  actor_email TEXT NOT NULL,
  notes TEXT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_settlement_exception_events_exception
  ON settlement_exception_events(exception_id, created_at ASC);

-- Append-only protection for sensitive histories.
CREATE OR REPLACE FUNCTION mmh_block_immutable_history()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Immutable financial history table % cannot be modified or deleted.', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_bank_account_audit_immutable' AND tgrelid = 'bank_account_audit_logs'::regclass) THEN
    CREATE TRIGGER trg_bank_account_audit_immutable
      BEFORE UPDATE OR DELETE ON bank_account_audit_logs
      FOR EACH ROW EXECUTE FUNCTION mmh_block_immutable_history();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_bank_account_verifications_immutable' AND tgrelid = 'bank_account_verifications'::regclass) THEN
    CREATE TRIGGER trg_bank_account_verifications_immutable
      BEFORE UPDATE OR DELETE ON bank_account_verifications
      FOR EACH ROW EXECUTE FUNCTION mmh_block_immutable_history();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_settlement_exception_events_immutable' AND tgrelid = 'settlement_exception_events'::regclass) THEN
    CREATE TRIGGER trg_settlement_exception_events_immutable
      BEFORE UPDATE OR DELETE ON settlement_exception_events
      FOR EACH ROW EXECUTE FUNCTION mmh_block_immutable_history();
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- RBAC: granular bank account, settlement, export and reconciliation permissions
-- ---------------------------------------------------------------------------
INSERT INTO permissions (key, name, module, description)
VALUES
  ('bank_accounts:view', 'View Bank Accounts', 'finance', 'View masked business bank accounts, status and history'),
  ('bank_accounts:add', 'Add Bank Account', 'finance', 'Add a business bank account in unverified state'),
  ('bank_accounts:edit', 'Edit Bank Account', 'finance', 'Edit bank account details and enable/disable accounts'),
  ('bank_accounts:verify', 'Verify Bank Account', 'finance', 'Record independent bank account verification or rejection'),
  ('bank_accounts:activate', 'Activate Settlement Account', 'finance', 'Activate or deactivate the gateway settlement destination account'),
  ('bank_accounts:change_primary', 'Change Primary Account', 'finance', 'Change the primary business bank account with confirmation'),
  ('settlements:view', 'View Settlement Reports', 'finance', 'View gateway settlements, bank credits and reconciliation results'),
  ('settlements:manage', 'Manage Settlement Records', 'finance', 'Record gateway settlements, line items and bank credits'),
  ('finance:export', 'Export Financial Records', 'finance', 'Export settlement, bank credit and reconciliation CSV records'),
  ('reconciliation:resolve', 'Resolve Reconciliation Exceptions', 'finance', 'Run reconciliation and resolve financial exceptions with audit trail')
ON CONFLICT (key) DO UPDATE SET
  name = EXCLUDED.name,
  module = EXCLUDED.module,
  description = EXCLUDED.description;

-- Super Admin gets every permission, including the new finance permissions.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE r.key = 'super_admin'
ON CONFLICT DO NOTHING;

-- Explicitly authorised Finance Admin role gets the finance operations set.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  JOIN permissions p ON p.key IN (
    'bank_accounts:view', 'bank_accounts:add', 'bank_accounts:edit',
    'bank_accounts:verify', 'bank_accounts:activate', 'bank_accounts:change_primary',
    'settlements:view', 'settlements:manage', 'finance:export', 'reconciliation:resolve'
  )
 WHERE r.key = 'finance_manager'
ON CONFLICT DO NOTHING;
