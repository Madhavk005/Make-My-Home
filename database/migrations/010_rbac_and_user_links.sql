-- Phase 1: Database-backed RBAC, platform settings, and user linkage for customers & enquiries.

CREATE TABLE IF NOT EXISTS roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT,
  is_system BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  module TEXT NOT NULL,
  description TEXT
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id UUID NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE IF NOT EXISTS user_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  assigned_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, role_id)
);

CREATE INDEX IF NOT EXISTS idx_user_roles_user_id ON user_roles(user_id);
CREATE INDEX IF NOT EXISTS idx_user_roles_role_id ON user_roles(role_id);

CREATE TABLE IF NOT EXISTS platform_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL DEFAULT '{}'::JSONB,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS email VARCHAR(200),
  ADD COLUMN IF NOT EXISTS phone_verified BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS default_property_type VARCHAR(60);

ALTER TABLE enquiries
  ADD COLUMN IF NOT EXISTS user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_customers_user_id ON customers(user_id);
CREATE INDEX IF NOT EXISTS idx_customers_email ON customers(LOWER(email));
CREATE INDEX IF NOT EXISTS idx_enquiries_user_id ON enquiries(user_id);

-- Seed system roles
INSERT INTO roles (key, name, description, is_system)
VALUES
  ('super_admin', 'Super Administrator', 'Full platform, security, role, and financial control.', TRUE),
  ('admin', 'Administrator', 'Day-to-day operational, catalogue, enquiry, quotation, and order management.', TRUE),
  ('operations_manager', 'Operations Manager', 'Manages enquiries, orders, and project execution milestones.', TRUE),
  ('sales_manager', 'Sales & Quotation Manager', 'Reviews enquiries and creates/revises customer quotations.', TRUE),
  ('finance_manager', 'Finance & Payment Manager', 'Verifies payments, reconciles bank credits, issues invoices and refunds.', TRUE),
  ('content_manager', 'Content Manager', 'Manages categories, services, products, and CMS content.', TRUE),
  ('customer', 'Customer', 'Standard registered homeowner / property owner account.', TRUE)
ON CONFLICT (key) DO NOTHING;

-- Seed granular permissions
INSERT INTO permissions (key, name, module, description)
VALUES
  ('dashboard:view', 'View Admin Dashboard', 'dashboard', 'Access administration dashboard overview'),
  ('enquiries:read', 'View Enquiries', 'enquiries', 'Read customer enquiries and attachments'),
  ('enquiries:write', 'Manage Enquiries', 'enquiries', 'Update enquiry status and internal notes'),
  ('quotations:read', 'View Quotations', 'quotations', 'Inspect quotation versions and line items'),
  ('quotations:write', 'Manage Quotations', 'quotations', 'Create, revise, and send quotations'),
  ('payments:read', 'View Payments', 'payments', 'View payment attempts, schedules, and webhooks'),
  ('payments:verify', 'Verify & Reconcile Payments', 'payments', 'Confirm or reject manual UPI payments and reconcile records'),
  ('payments:refund', 'Process Refunds', 'payments', 'Approve and record customer refunds'),
  ('orders:read', 'View Orders & Projects', 'orders', 'View customer orders and project timelines'),
  ('orders:write', 'Manage Orders & Projects', 'orders', 'Update project stages, timelines, and assignments'),
  ('categories:write', 'Manage Categories', 'catalogue', 'Create, edit, reorder, and delete categories'),
  ('cms:write', 'Manage CMS & Services', 'cms', 'Manage Sanity CMS content and service offerings'),
  ('reports:view', 'View Business Reports', 'reports', 'View revenue, conversion, and category analytics'),
  ('reports:export', 'Export Reports', 'reports', 'Export enquiries, payments, and financial CSV reports'),
  ('settings:manage', 'Manage Platform Settings', 'settings', 'Configure registration, GST defaults, and payment settings'),
  ('users:manage', 'Manage Users & Admins', 'users', 'Assign staff roles and manage customer/admin accounts'),
  ('roles:manage', 'Manage Roles & Permissions', 'users', 'Inspect and assign RBAC role permissions'),
  ('audit:view', 'View Audit Logs', 'security', 'Review administrative and financial audit logs')
ON CONFLICT (key) DO NOTHING;

-- Map permissions to roles
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE r.key = 'super_admin'
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  JOIN permissions p ON p.key IN (
    'dashboard:view', 'enquiries:read', 'enquiries:write',
    'quotations:read', 'quotations:write', 'payments:read',
    'orders:read', 'orders:write', 'categories:write', 'cms:write',
    'reports:view', 'reports:export'
  )
 WHERE r.key = 'admin'
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  JOIN permissions p ON p.key IN (
    'dashboard:view', 'enquiries:read', 'enquiries:write',
    'quotations:read', 'orders:read', 'orders:write', 'reports:view'
  )
 WHERE r.key = 'operations_manager'
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  JOIN permissions p ON p.key IN (
    'dashboard:view', 'enquiries:read', 'enquiries:write',
    'quotations:read', 'quotations:write', 'orders:read', 'reports:view'
  )
 WHERE r.key = 'sales_manager'
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  JOIN permissions p ON p.key IN (
    'dashboard:view', 'quotations:read', 'payments:read',
    'payments:verify', 'payments:refund', 'orders:read',
    'reports:view', 'reports:export'
  )
 WHERE r.key = 'finance_manager'
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  JOIN permissions p ON p.key IN ('dashboard:view', 'categories:write', 'cms:write')
 WHERE r.key = 'content_manager'
ON CONFLICT DO NOTHING;

-- Seed default platform settings (without overwriting operator changes)
INSERT INTO platform_settings (key, value)
VALUES
  ('registration', '{"allowPublicSignUp": false}'::JSONB),
  ('quotation_defaults', '{"defaultGstPercent": 18, "defaultValidityDays": 15, "defaultTerms": "1. Prices are valid for the stated validity period.\n2. Work commences upon confirmation of the initial milestone payment.\n3. Standard GST applies as specified per line item."}'::JSONB)
ON CONFLICT (key) DO NOTHING;
