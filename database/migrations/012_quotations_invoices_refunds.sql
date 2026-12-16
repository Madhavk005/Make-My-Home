-- Phase 3 & 4: Itemized quotations, quotation versions, payment reconciliation, refunds, and invoices.

CREATE SEQUENCE IF NOT EXISTS quotation_number_seq;
CREATE SEQUENCE IF NOT EXISTS invoice_number_seq;

CREATE TABLE IF NOT EXISTS quotations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quotation_number VARCHAR(40) NOT NULL UNIQUE DEFAULT (
    'QTN-' ||
    TO_CHAR(NOW(), 'YYYY') ||
    '-' ||
    LPAD(NEXTVAL('quotation_number_seq')::TEXT, 6, '0')
  ),
  enquiry_id UUID NOT NULL UNIQUE REFERENCES enquiries(id) ON DELETE RESTRICT,
  current_version_id UUID,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'sent', 'viewed', 'approved', 'rejected', 'expired')),
  customer_decision TEXT
    CHECK (customer_decision IN ('approved', 'rejected')),
  customer_decision_note TEXT,
  decided_at TIMESTAMPTZ,
  decided_by_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  valid_until DATE,
  viewed_at TIMESTAMPTZ,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_quotations_status ON quotations(status);
CREATE INDEX IF NOT EXISTS idx_quotations_enquiry_id ON quotations(enquiry_id);

CREATE TABLE IF NOT EXISTS quotation_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quotation_id UUID NOT NULL REFERENCES quotations(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL CHECK (version_number > 0),
  status TEXT NOT NULL DEFAULT 'sent'
    CHECK (status IN ('draft', 'sent', 'viewed', 'approved', 'rejected', 'expired', 'superseded')),
  subtotal_paise BIGINT NOT NULL CHECK (subtotal_paise >= 0),
  tax_paise BIGINT NOT NULL DEFAULT 0 CHECK (tax_paise >= 0),
  discount_paise BIGINT NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  additional_charges_paise BIGINT NOT NULL DEFAULT 0 CHECK (additional_charges_paise >= 0),
  total_paise BIGINT NOT NULL CHECK (total_paise > 0),
  currency CHAR(3) NOT NULL DEFAULT 'INR',
  customer_message TEXT,
  terms_and_conditions TEXT,
  payment_terms TEXT,
  valid_until DATE,
  snapshot JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (quotation_id, version_number)
);

CREATE INDEX IF NOT EXISTS idx_quotation_versions_quotation_id
  ON quotation_versions(quotation_id, version_number DESC);

CREATE TABLE IF NOT EXISTS quotation_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quotation_version_id UUID NOT NULL REFERENCES quotation_versions(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  item_type TEXT NOT NULL DEFAULT 'service'
    CHECK (item_type IN ('service', 'material', 'labour', 'other')),
  description TEXT NOT NULL,
  quantity NUMERIC(12, 3) NOT NULL CHECK (quantity > 0),
  unit TEXT NOT NULL DEFAULT 'unit',
  unit_price_paise BIGINT NOT NULL CHECK (unit_price_paise >= 0),
  tax_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (tax_rate_bps >= 0 AND tax_rate_bps <= 10000),
  line_subtotal_paise BIGINT NOT NULL CHECK (line_subtotal_paise >= 0),
  line_tax_paise BIGINT NOT NULL DEFAULT 0 CHECK (line_tax_paise >= 0),
  line_total_paise BIGINT NOT NULL CHECK (line_total_paise >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_quotation_items_version_id
  ON quotation_items(quotation_version_id, sort_order ASC);

ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS reconciliation_status TEXT NOT NULL DEFAULT 'unreconciled',
  ADD COLUMN IF NOT EXISTS bank_reference TEXT,
  ADD COLUMN IF NOT EXISTS reconciliation_notes TEXT,
  ADD COLUMN IF NOT EXISTS reconciled_by TEXT,
  ADD COLUMN IF NOT EXISTS reconciled_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS payment_refunds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id UUID NOT NULL REFERENCES payments(id) ON DELETE RESTRICT,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  currency CHAR(3) NOT NULL DEFAULT 'INR',
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'processed'
    CHECK (status IN ('requested', 'approved', 'processed', 'rejected')),
  gateway_refund_id TEXT,
  bank_reference TEXT,
  notes TEXT,
  requested_by TEXT,
  processed_by TEXT,
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payment_refunds_payment_id ON payment_refunds(payment_id);
CREATE INDEX IF NOT EXISTS idx_payment_refunds_order_id ON payment_refunds(order_id);

CREATE TABLE IF NOT EXISTS invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_number VARCHAR(40) NOT NULL UNIQUE DEFAULT (
    'INV-' ||
    TO_CHAR(NOW(), 'YYYY') ||
    '-' ||
    LPAD(NEXTVAL('invoice_number_seq')::TEXT, 6, '0')
  ),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  enquiry_id UUID NOT NULL REFERENCES enquiries(id) ON DELETE RESTRICT,
  payment_id UUID REFERENCES payments(id) ON DELETE SET NULL,
  quotation_version_id UUID REFERENCES quotation_versions(id) ON DELETE SET NULL,
  doc_type TEXT NOT NULL DEFAULT 'receipt'
    CHECK (doc_type IN ('proforma', 'tax_invoice', 'receipt')),
  subtotal_paise BIGINT NOT NULL DEFAULT 0,
  tax_paise BIGINT NOT NULL DEFAULT 0,
  discount_paise BIGINT NOT NULL DEFAULT 0,
  total_paise BIGINT NOT NULL DEFAULT 0,
  paid_paise BIGINT NOT NULL DEFAULT 0,
  currency CHAR(3) NOT NULL DEFAULT 'INR',
  customer_name TEXT NOT NULL,
  customer_phone TEXT,
  customer_email TEXT,
  customer_location TEXT,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_invoices_order_id ON invoices(order_id);
CREATE INDEX IF NOT EXISTS idx_invoices_enquiry_id ON invoices(enquiry_id);
CREATE INDEX IF NOT EXISTS idx_invoices_payment_id ON invoices(payment_id);
