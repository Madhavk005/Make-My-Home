-- Per-stage authorisation for milestone payments.
--
-- A quotation's schedule is a plan. Only the stage the shop has actually
-- reached may be paid, so each milestone needs an explicit, audited "open for
-- payment" marker. `status` keeps meaning settlement (pending/paid/overdue/
-- waived); `enabled_at` is the separate authorisation fact.
--
-- Additive and safe to re-run: the backfill that opens existing milestones runs
-- only on the first application. Re-running must never re-open a stage the shop
-- has since closed.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = current_schema()
       AND table_name = 'payment_schedules'
       AND column_name = 'enabled_at'
  ) THEN
    ALTER TABLE payment_schedules ADD COLUMN enabled_at TIMESTAMPTZ;
    ALTER TABLE payment_schedules ADD COLUMN enabled_by TEXT;

    -- Existing pending milestones on already-approved quotations stay payable so
    -- the current single-payment checkout keeps working unchanged.
    UPDATE payment_schedules
       SET enabled_at = COALESCE(enabled_at, created_at)
     WHERE status = 'pending'
       AND enabled_at IS NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_payment_schedules_payable
  ON payment_schedules(enquiry_id, sequence)
  WHERE status IN ('pending', 'overdue') AND enabled_at IS NOT NULL;

-- Safety net for quotations that were paid before milestone schedules existed:
-- if the settled payments attached to a milestone already cover its full amount,
-- the milestone is settled too. Only a full cover flips it, so a partial receipt
-- is never shown as a fully paid stage.
UPDATE payment_schedules s
   SET status = 'paid',
       paid_at = COALESCE(s.paid_at, NOW()),
       updated_at = NOW()
 WHERE s.status IN ('pending', 'overdue')
   AND (
     SELECT COALESCE(SUM(COALESCE(p.amount_paise, ROUND(p.amount * 100))), 0)
       FROM payments p
      WHERE p.schedule_id = s.id
        AND p.status = 'paid'
   ) >= s.amount_paise;
