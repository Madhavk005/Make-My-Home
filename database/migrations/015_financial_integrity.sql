-- Financial integrity constraints.
--
-- This migration is intentionally additive and fail-closed. It does not repair
-- or delete financial history. If an existing database cannot satisfy the new
-- constraints, the migration stops with a precondition error so an operator can
-- inspect and reconcile the affected rows first.
--
-- Application invariants enforced here:
--   1. One receipt/tax invoice per payment attempt.
--   2. At most one refund request awaiting review per payment.
--   3. A fully refunded payment must not leave its milestone marked paid.
--   4. A settled payment must point at a settled milestone.

-- Precondition: no payment may have more than one invoice. The old
-- `issueInvoiceForPayment` used a SELECT-then-INSERT without a unique index, so
-- concurrent confirmations could create duplicates.
DO $$
DECLARE
  duplicate_payment UUID;
BEGIN
  SELECT payment_id
    INTO duplicate_payment
    FROM invoices
   WHERE payment_id IS NOT NULL
   GROUP BY payment_id
  HAVING COUNT(*) > 1
   LIMIT 1;

  IF duplicate_payment IS NOT NULL THEN
    RAISE EXCEPTION
      'Migration 015 precondition failed: multiple invoices exist for payment_id %. Resolve duplicate invoices before applying this migration.',
      duplicate_payment;
  END IF;
END $$;

-- Precondition: one payment may have only one refund request awaiting review.
DO $$
DECLARE
  duplicate_refund_payment UUID;
BEGIN
  SELECT payment_id
    INTO duplicate_refund_payment
    FROM payment_refunds
   WHERE status IN ('requested', 'approved')
   GROUP BY payment_id
  HAVING COUNT(*) > 1
   LIMIT 1;

  IF duplicate_refund_payment IS NOT NULL THEN
    RAISE EXCEPTION
      'Migration 015 precondition failed: multiple open refund requests exist for payment_id %. Resolve them before applying this migration.',
      duplicate_refund_payment;
  END IF;
END $$;

-- Precondition: a fully refunded payment must not still be attached to a paid
-- milestone. The old refund flow updated payments/orders but not schedules.
DO $$
DECLARE
  inconsistent_payment UUID;
BEGIN
  SELECT p.id
    INTO inconsistent_payment
    FROM payments p
    JOIN payment_schedules s ON s.id = p.schedule_id
   WHERE p.status = 'refunded'
     AND s.status = 'paid'
   LIMIT 1;

  IF inconsistent_payment IS NOT NULL THEN
    RAISE EXCEPTION
      'Migration 015 precondition failed: refunded payment % still points at a paid milestone. Reverse the milestone (status = pending, paid_at = NULL) before applying this migration.',
      inconsistent_payment;
  END IF;
END $$;

-- Precondition: a paid payment with a milestone must point at a paid milestone.
-- Payments created before milestone support may have schedule_id = NULL and are
-- deliberately excluded.
DO $$
DECLARE
  inconsistent_payment UUID;
BEGIN
  SELECT p.id
    INTO inconsistent_payment
    FROM payments p
    JOIN payment_schedules s ON s.id = p.schedule_id
   WHERE p.status = 'paid'
     AND s.status <> 'paid'
   LIMIT 1;

  IF inconsistent_payment IS NOT NULL THEN
    RAISE EXCEPTION
      'Migration 015 precondition failed: paid payment % points at a milestone that is not paid. Settle the milestone or correct the payment before applying this migration.',
      inconsistent_payment;
  END IF;
END $$;

-- One invoice per payment attempt. Partial unique index because older invoices
-- may legitimately have no payment link.
CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_one_per_payment
  ON invoices(payment_id)
  WHERE payment_id IS NOT NULL;

-- One open refund request per payment. The payment row is locked by the
-- application, but this index is the database-level backstop.
CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_refunds_one_open_per_payment
  ON payment_refunds(payment_id)
  WHERE status IN ('requested', 'approved');

CREATE INDEX IF NOT EXISTS idx_payment_refunds_status_created
  ON payment_refunds(status, created_at DESC);
