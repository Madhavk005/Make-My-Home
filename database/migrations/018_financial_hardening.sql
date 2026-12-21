-- Financial hardening found during the migration 017 production-readiness audit.
--
-- Additive and non-destructive: new unique indexes and NOT VALID check
-- constraints that protect new/updated rows immediately. Existing rows are not
-- modified or deleted, so append-only financial history is preserved.

-- Case-insensitive duplicate gateway settlement references.
CREATE UNIQUE INDEX IF NOT EXISTS idx_gateway_settlements_reference_ci
  ON gateway_settlements(provider, LOWER(settlement_reference));

-- Duplicate provider settlement identifiers (when supplied).
CREATE UNIQUE INDEX IF NOT EXISTS idx_gateway_settlements_provider_settlement
  ON gateway_settlements(provider, provider_settlement_id)
  WHERE provider_settlement_id IS NOT NULL;

-- Duplicate bank transaction identifiers per bank account (when supplied).
CREATE UNIQUE INDEX IF NOT EXISTS idx_bank_credits_bank_transaction
  ON bank_credits(bank_account_id, bank_transaction_id)
  WHERE bank_transaction_id IS NOT NULL;

-- A primary bank account must be independently verified and enabled.
-- NOT VALID keeps the migration safe if historical rows predate the rule while
-- still enforcing it for every insert/update from now on.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'bank_accounts_primary_verified_enabled_chk'
       AND conrelid = 'bank_accounts'::regclass
  ) THEN
    ALTER TABLE bank_accounts
      ADD CONSTRAINT bank_accounts_primary_verified_enabled_chk
      CHECK (
        is_primary = FALSE
        OR (verification_status = 'verified' AND is_enabled = TRUE)
      ) NOT VALID;
  END IF;

  -- An active settlement destination must be independently verified and enabled.
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'bank_accounts_active_settlement_verified_chk'
       AND conrelid = 'bank_accounts'::regclass
  ) THEN
    ALTER TABLE bank_accounts
      ADD CONSTRAINT bank_accounts_active_settlement_verified_chk
      CHECK (
        settlement_status <> 'active'
        OR (verification_status = 'verified' AND is_enabled = TRUE)
      ) NOT VALID;
  END IF;
END $$;
