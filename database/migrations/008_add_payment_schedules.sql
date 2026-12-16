-- Milestone payments for approved quotations.
--
-- Additive only. The existing one-payment-per-quotation flow keeps working: a
-- quotation with no explicit split gets one "full" schedule that covers the
-- whole approved amount.
--
-- Money is stored in integer paise. The legacy NUMERIC(12,2) columns remain for
-- backward compatibility until a later cleanup.

CREATE TABLE IF NOT EXISTS payment_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enquiry_id UUID NOT NULL REFERENCES enquiries(id) ON DELETE RESTRICT,
  order_id UUID REFERENCES orders(id) ON DELETE RESTRICT,
  sequence INTEGER NOT NULL CHECK (sequence > 0),
  milestone_key TEXT NOT NULL,
  label TEXT NOT NULL,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  currency CHAR(3) NOT NULL DEFAULT 'INR',
  due_date DATE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'paid', 'overdue', 'waived')),
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (enquiry_id, sequence),
  UNIQUE (enquiry_id, milestone_key)
);

CREATE INDEX IF NOT EXISTS idx_payment_schedules_enquiry
  ON payment_schedules(enquiry_id, status);

CREATE INDEX IF NOT EXISTS idx_payment_schedules_due
  ON payment_schedules(due_date)
  WHERE status IN ('pending', 'overdue');

ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS amount_paise BIGINT,
  ADD COLUMN IF NOT EXISTS schedule_id UUID,
  ADD COLUMN IF NOT EXISTS provider_order_id TEXT,
  ADD COLUMN IF NOT EXISTS currency CHAR(3) NOT NULL DEFAULT 'INR';

-- Backfill paise from the existing numeric amount before enforcing NOT NULL.
UPDATE payments
   SET amount_paise = ROUND(amount * 100)::BIGINT
 WHERE amount_paise IS NULL;

ALTER TABLE payments
  ALTER COLUMN amount_paise SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'payments_amount_paise_positive'
       AND conrelid = 'payments'::regclass
  ) THEN
    ALTER TABLE payments
      ADD CONSTRAINT payments_amount_paise_positive
      CHECK (amount_paise > 0) NOT VALID;
  END IF;
END $$;

ALTER TABLE payments
  VALIDATE CONSTRAINT payments_amount_paise_positive;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'payments_schedule_fk'
       AND conrelid = 'payments'::regclass
  ) THEN
    ALTER TABLE payments
      ADD CONSTRAINT payments_schedule_fk
      FOREIGN KEY (schedule_id) REFERENCES payment_schedules(id)
      ON DELETE RESTRICT;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_payments_schedule
  ON payments(schedule_id);

-- One order per enquiry. The application already assumes this; the unique
-- index makes it true under concurrency. If duplicates exist, this migration
-- fails loudly instead of deleting financial history.
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_one_per_enquiry
  ON orders(enquiry_id)
  WHERE enquiry_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_orders_gateway_order_id
  ON orders(gateway_order_id);

-- Give every existing order a full-payment schedule so old quotes remain
-- payable through the new milestone-aware code.
INSERT INTO payment_schedules (enquiry_id, order_id, sequence, milestone_key, label, amount_paise, status)
SELECT o.enquiry_id,
       o.id,
       1,
       'full',
       'Full quotation payment',
       ROUND(o.amount * 100)::BIGINT,
       CASE WHEN o.status = 'confirmed' THEN 'paid' ELSE 'pending' END
  FROM orders o
 WHERE o.enquiry_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM payment_schedules s WHERE s.enquiry_id = o.enquiry_id)
ON CONFLICT (enquiry_id, sequence) DO NOTHING;

-- Attach existing payment attempts to the full-payment schedule.
UPDATE payments p
   SET schedule_id = s.id
  FROM payment_schedules s
 WHERE s.order_id = p.order_id
   AND p.schedule_id IS NULL;

-- One open attempt per milestone. The old per-order index would block a
-- customer from paying two different milestones at the same time.
DROP INDEX IF EXISTS idx_payments_one_open_per_order;

CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_one_open_per_schedule
  ON payments(schedule_id)
  WHERE status IN ('pending', 'review')
    AND schedule_id IS NOT NULL;
