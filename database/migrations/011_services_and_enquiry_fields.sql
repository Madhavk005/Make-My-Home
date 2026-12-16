-- Phase 2: Service & project enquiry fields, PRD statuses, and enquiry attachments.

DO $$
DECLARE
  constraint_name TEXT;
BEGIN
  SELECT c.conname INTO constraint_name
    FROM pg_constraint c
   WHERE c.conrelid = 'enquiries'::regclass
     AND c.contype = 'c'
     AND pg_get_constraintdef(c.oid) LIKE '%status%';

  IF constraint_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE enquiries DROP CONSTRAINT %I', constraint_name);
  END IF;
END $$;

ALTER TABLE enquiries
  ALTER COLUMN status TYPE VARCHAR(40);

ALTER TABLE enquiries
  ADD CONSTRAINT enquiries_status_check
  CHECK (
    status IN (
      'new',
      'contacted',
      'quoted',
      'converted',
      'cancelled',
      'submitted',
      'under_review',
      'info_required',
      'quotation_in_preparation',
      'quotation_sent',
      'rejected',
      'closed'
    )
  );

ALTER TABLE enquiries
  ADD COLUMN IF NOT EXISTS enquiry_type VARCHAR(30) NOT NULL DEFAULT 'material',
  ADD COLUMN IF NOT EXISTS service_slug TEXT,
  ADD COLUMN IF NOT EXISTS service_name TEXT,
  ADD COLUMN IF NOT EXISTS category_slug TEXT,
  ADD COLUMN IF NOT EXISTS property_type VARCHAR(60),
  ADD COLUMN IF NOT EXISTS project_area VARCHAR(80),
  ADD COLUMN IF NOT EXISTS expected_budget VARCHAR(80),
  ADD COLUMN IF NOT EXISTS expected_timeline VARCHAR(80);

CREATE INDEX IF NOT EXISTS idx_enquiries_type ON enquiries(enquiry_type);
CREATE INDEX IF NOT EXISTS idx_enquiries_service_slug ON enquiries(service_slug);

CREATE TABLE IF NOT EXISTS enquiry_attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enquiry_id UUID NOT NULL REFERENCES enquiries(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  storage_url TEXT,
  data_base64 TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_enquiry_attachments_enquiry_id
  ON enquiry_attachments(enquiry_id);
