-- Make My Home Admin OS foundation.
--
-- Additive only. Reuses the existing customers, enquiries, quotations, orders,
-- payments, projects, RBAC, platform_settings and audit_logs infrastructure.
-- This migration adds the operational modules that did not yet have storage:
-- customer profiles, CRM follow-ups, documents, vendors/procurement, employees,
-- project delivery, support, marketing, branches and expanded RBAC.

-- ---------------------------------------------------------------------------
-- Customer profile fields
-- ---------------------------------------------------------------------------
ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS segment VARCHAR(40),
  ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS notes TEXT,
  ADD COLUMN IF NOT EXISTS created_by TEXT;

CREATE INDEX IF NOT EXISTS idx_customers_status ON customers(status);
CREATE INDEX IF NOT EXISTS idx_customers_segment ON customers(segment);
CREATE INDEX IF NOT EXISTS idx_customers_created_at ON customers(created_at DESC);

-- ---------------------------------------------------------------------------
-- Enquiry CRM fields
-- ---------------------------------------------------------------------------
ALTER TABLE enquiries
  ADD COLUMN IF NOT EXISTS assigned_to TEXT,
  ADD COLUMN IF NOT EXISTS priority VARCHAR(20) NOT NULL DEFAULT 'normal',
  ADD COLUMN IF NOT EXISTS follow_up_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS campaign_id UUID,
  ADD COLUMN IF NOT EXISTS discount_code TEXT,
  ADD COLUMN IF NOT EXISTS lost_reason TEXT,
  ADD COLUMN IF NOT EXISTS converted_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_enquiries_assigned_to ON enquiries(assigned_to);
CREATE INDEX IF NOT EXISTS idx_enquiries_follow_up_at ON enquiries(follow_up_at);
CREATE INDEX IF NOT EXISTS idx_enquiries_source ON enquiries(source);
CREATE INDEX IF NOT EXISTS idx_enquiries_created_status ON enquiries(created_at DESC, status);

-- ---------------------------------------------------------------------------
-- Order / project delivery fields
-- ---------------------------------------------------------------------------
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS admin_notes TEXT;

ALTER TABLE projects
  ADD COLUMN IF NOT EXISTS budget_paise BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS progress_percent INTEGER NOT NULL DEFAULT 0;

-- ---------------------------------------------------------------------------
-- Admin documents (customer KYC, contracts, project files)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS admin_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type VARCHAR(30) NOT NULL,
  entity_id UUID NOT NULL,
  document_type VARCHAR(40) NOT NULL DEFAULT 'other',
  title VARCHAR(180) NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  storage_key TEXT,
  notes TEXT,
  uploaded_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_documents_entity
  ON admin_documents(entity_type, entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_documents_created_at
  ON admin_documents(created_at DESC);

-- ---------------------------------------------------------------------------
-- CRM follow-ups and notes
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS enquiry_followups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enquiry_id UUID NOT NULL REFERENCES enquiries(id) ON DELETE CASCADE,
  due_at TIMESTAMPTZ NOT NULL,
  channel VARCHAR(20) NOT NULL DEFAULT 'call',
  note TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  assigned_to TEXT,
  created_by TEXT,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_enquiry_followups_enquiry
  ON enquiry_followups(enquiry_id, due_at ASC);
CREATE INDEX IF NOT EXISTS idx_enquiry_followups_status_due
  ON enquiry_followups(status, due_at ASC);

CREATE TABLE IF NOT EXISTS enquiry_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enquiry_id UUID NOT NULL REFERENCES enquiries(id) ON DELETE CASCADE,
  note TEXT NOT NULL,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_enquiry_notes_enquiry
  ON enquiry_notes(enquiry_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Vendors & procurement
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS vendors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_code VARCHAR(40) UNIQUE,
  name VARCHAR(180) NOT NULL,
  contact_person VARCHAR(120),
  phone VARCHAR(20),
  email VARCHAR(200),
  gstin VARCHAR(20),
  address TEXT,
  category VARCHAR(80),
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  rating NUMERIC(3, 1),
  notes TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_vendors_status ON vendors(status);
CREATE INDEX IF NOT EXISTS idx_vendors_name ON vendors(LOWER(name));

CREATE SEQUENCE IF NOT EXISTS purchase_order_number_seq;

CREATE TABLE IF NOT EXISTS purchase_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  po_number VARCHAR(40) NOT NULL UNIQUE DEFAULT (
    'PO-' || TO_CHAR(NOW(), 'YYYY') || '-' ||
    LPAD(NEXTVAL('purchase_order_number_seq')::TEXT, 5, '0')
  ),
  vendor_id UUID NOT NULL REFERENCES vendors(id) ON DELETE RESTRICT,
  project_id UUID REFERENCES projects(id) ON DELETE SET NULL,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'draft',
  currency CHAR(3) NOT NULL DEFAULT 'INR',
  subtotal_paise BIGINT NOT NULL DEFAULT 0 CHECK (subtotal_paise >= 0),
  tax_paise BIGINT NOT NULL DEFAULT 0 CHECK (tax_paise >= 0),
  total_paise BIGINT NOT NULL DEFAULT 0 CHECK (total_paise >= 0),
  expected_at DATE,
  notes TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_purchase_orders_vendor ON purchase_orders(vendor_id);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_project ON purchase_orders(project_id);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_status ON purchase_orders(status, created_at DESC);

CREATE TABLE IF NOT EXISTS purchase_order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_order_id UUID NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  description TEXT NOT NULL,
  quantity NUMERIC(12, 3) NOT NULL CHECK (quantity > 0),
  received_quantity NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (received_quantity >= 0),
  unit VARCHAR(40) NOT NULL DEFAULT 'unit',
  unit_price_paise BIGINT NOT NULL CHECK (unit_price_paise >= 0),
  tax_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (tax_rate_bps >= 0 AND tax_rate_bps <= 10000),
  line_total_paise BIGINT NOT NULL CHECK (line_total_paise >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_purchase_order_items_po
  ON purchase_order_items(purchase_order_id);

CREATE TABLE IF NOT EXISTS vendor_bills (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_number VARCHAR(80) NOT NULL,
  vendor_id UUID NOT NULL REFERENCES vendors(id) ON DELETE RESTRICT,
  purchase_order_id UUID REFERENCES purchase_orders(id) ON DELETE SET NULL,
  amount_paise BIGINT NOT NULL CHECK (amount_paise >= 0),
  tax_paise BIGINT NOT NULL DEFAULT 0 CHECK (tax_paise >= 0),
  total_paise BIGINT NOT NULL CHECK (total_paise >= 0),
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  due_date DATE,
  paid_at TIMESTAMPTZ,
  notes TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (vendor_id, bill_number)
);

CREATE INDEX IF NOT EXISTS idx_vendor_bills_vendor ON vendor_bills(vendor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vendor_bills_status ON vendor_bills(status, due_date);

CREATE TABLE IF NOT EXISTS vendor_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_bill_id UUID NOT NULL REFERENCES vendor_bills(id) ON DELETE CASCADE,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  method VARCHAR(40),
  reference TEXT,
  paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  recorded_by TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_vendor_payments_bill ON vendor_payments(vendor_bill_id);

CREATE TABLE IF NOT EXISTS vendor_quotations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference VARCHAR(80) NOT NULL,
  vendor_id UUID NOT NULL REFERENCES vendors(id) ON DELETE CASCADE,
  project_id UUID REFERENCES projects(id) ON DELETE SET NULL,
  amount_paise BIGINT NOT NULL CHECK (amount_paise >= 0),
  status VARCHAR(20) NOT NULL DEFAULT 'received',
  valid_until DATE,
  notes TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_vendor_quotations_vendor
  ON vendor_quotations(vendor_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Employees & departments
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS departments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(120) NOT NULL UNIQUE,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS employees (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_code VARCHAR(40) NOT NULL UNIQUE,
  user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  name VARCHAR(160) NOT NULL,
  email VARCHAR(200),
  phone VARCHAR(20),
  department_id UUID REFERENCES departments(id) ON DELETE SET NULL,
  designation VARCHAR(120),
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  joined_at DATE,
  reports_to UUID REFERENCES employees(id) ON DELETE SET NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_employees_department ON employees(department_id);
CREATE INDEX IF NOT EXISTS idx_employees_status ON employees(status);
CREATE INDEX IF NOT EXISTS idx_employees_user ON employees(user_id);

CREATE TABLE IF NOT EXISTS project_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  role_on_project VARCHAR(80) NOT NULL DEFAULT 'Team member',
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, employee_id)
);

CREATE INDEX IF NOT EXISTS idx_project_members_project ON project_members(project_id);
CREATE INDEX IF NOT EXISTS idx_project_members_employee ON project_members(employee_id);

-- ---------------------------------------------------------------------------
-- Project delivery: milestones, tasks, expenses, updates
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS project_milestones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title VARCHAR(180) NOT NULL,
  description TEXT,
  due_date DATE,
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  progress_percent INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_project_milestones_project
  ON project_milestones(project_id, sort_order ASC);

CREATE TABLE IF NOT EXISTS project_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  milestone_id UUID REFERENCES project_milestones(id) ON DELETE SET NULL,
  title VARCHAR(200) NOT NULL,
  description TEXT,
  assigned_employee_id UUID REFERENCES employees(id) ON DELETE SET NULL,
  due_date DATE,
  priority VARCHAR(20) NOT NULL DEFAULT 'normal',
  status VARCHAR(20) NOT NULL DEFAULT 'todo',
  completed_at TIMESTAMPTZ,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_project_tasks_project ON project_tasks(project_id, status);
CREATE INDEX IF NOT EXISTS idx_project_tasks_due ON project_tasks(due_date);

CREATE TABLE IF NOT EXISTS project_expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  category VARCHAR(60) NOT NULL DEFAULT 'material',
  description TEXT NOT NULL,
  amount_paise BIGINT NOT NULL CHECK (amount_paise >= 0),
  incurred_on DATE NOT NULL DEFAULT CURRENT_DATE,
  vendor_id UUID REFERENCES vendors(id) ON DELETE SET NULL,
  recorded_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_project_expenses_project
  ON project_expenses(project_id, incurred_on DESC);

CREATE TABLE IF NOT EXISTS project_updates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title VARCHAR(180) NOT NULL,
  body TEXT NOT NULL,
  progress_percent INTEGER NOT NULL DEFAULT 0,
  visible_to_customer BOOLEAN NOT NULL DEFAULT TRUE,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_project_updates_project
  ON project_updates(project_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Customer support
-- ---------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS support_ticket_number_seq;

CREATE TABLE IF NOT EXISTS support_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_number VARCHAR(40) NOT NULL UNIQUE DEFAULT (
    'TKT-' || TO_CHAR(NOW(), 'YYYY') || '-' ||
    LPAD(NEXTVAL('support_ticket_number_seq')::TEXT, 5, '0')
  ),
  customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  enquiry_id UUID REFERENCES enquiries(id) ON DELETE SET NULL,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  subject VARCHAR(200) NOT NULL,
  description TEXT NOT NULL,
  category VARCHAR(60) NOT NULL DEFAULT 'general',
  priority VARCHAR(20) NOT NULL DEFAULT 'normal',
  status VARCHAR(30) NOT NULL DEFAULT 'open',
  assigned_to TEXT,
  created_by TEXT,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_support_tickets_status
  ON support_tickets(status, priority, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_tickets_customer
  ON support_tickets(customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_tickets_assigned
  ON support_tickets(assigned_to, status);

CREATE TABLE IF NOT EXISTS support_ticket_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id UUID NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  note TEXT NOT NULL,
  is_internal BOOLEAN NOT NULL DEFAULT TRUE,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_support_ticket_notes_ticket
  ON support_ticket_notes(ticket_id, created_at ASC);

CREATE TABLE IF NOT EXISTS customer_feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  ticket_id UUID REFERENCES support_tickets(id) ON DELETE SET NULL,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_customer_feedback_customer
  ON customer_feedback(customer_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Marketing
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS marketing_campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(180) NOT NULL,
  channel VARCHAR(40) NOT NULL DEFAULT 'whatsapp',
  status VARCHAR(20) NOT NULL DEFAULT 'draft',
  budget_paise BIGINT NOT NULL DEFAULT 0 CHECK (budget_paise >= 0),
  start_date DATE,
  end_date DATE,
  utm_source VARCHAR(80),
  utm_campaign VARCHAR(120),
  notes TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_marketing_campaigns_status
  ON marketing_campaigns(status, start_date DESC);

CREATE TABLE IF NOT EXISTS discount_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(40) NOT NULL UNIQUE,
  description TEXT,
  discount_type VARCHAR(20) NOT NULL DEFAULT 'percent',
  value_bps INTEGER NOT NULL DEFAULT 0 CHECK (value_bps >= 0),
  max_discount_paise BIGINT,
  min_order_paise BIGINT NOT NULL DEFAULT 0,
  usage_limit INTEGER,
  used_count INTEGER NOT NULL DEFAULT 0,
  valid_from DATE,
  valid_until DATE,
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  campaign_id UUID REFERENCES marketing_campaigns(id) ON DELETE SET NULL,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_discount_codes_status
  ON discount_codes(status, valid_until);

CREATE TABLE IF NOT EXISTS referrals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  referred_name VARCHAR(160) NOT NULL,
  referred_phone VARCHAR(20) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'invited',
  reward_paise BIGINT NOT NULL DEFAULT 0 CHECK (reward_paise >= 0),
  campaign_id UUID REFERENCES marketing_campaigns(id) ON DELETE SET NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_referrals_status ON referrals(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_referrals_phone ON referrals(referred_phone);

-- ---------------------------------------------------------------------------
-- Branches & business settings
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS branches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(160) NOT NULL,
  code VARCHAR(40) NOT NULL UNIQUE,
  address TEXT,
  city VARCHAR(80),
  state VARCHAR(80),
  pincode VARCHAR(12),
  phone VARCHAR(20),
  email VARCHAR(200),
  manager_name VARCHAR(120),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_branches_active ON branches(is_active);

-- Campaign link on enquiries is added after marketing_campaigns exists.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'enquiries_campaign_id_fkey'
  ) THEN
    ALTER TABLE enquiries
      ADD CONSTRAINT enquiries_campaign_id_fkey
      FOREIGN KEY (campaign_id) REFERENCES marketing_campaigns(id) ON DELETE SET NULL;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Expanded RBAC roles and permissions
-- ---------------------------------------------------------------------------
INSERT INTO roles (key, name, description, is_system)
VALUES
  ('super_admin', 'Super Admin', 'Complete business, financial, security and access control.', TRUE),
  ('admin', 'Business Admin', 'Day-to-day business operations across customers, sales, delivery and content.', TRUE),
  ('operations_manager', 'Operations Manager', 'Enquiries, orders, projects and procurement execution.', TRUE),
  ('sales_manager', 'Sales Manager', 'Lead conversion, quotations and sales pipeline.', TRUE),
  ('sales_executive', 'Sales Executive', 'Enquiry follow-up and customer coordination.', TRUE),
  ('finance_manager', 'Finance Admin', 'Payment verification, reconciliation, invoicing and refunds.', TRUE),
  ('project_manager', 'Project Manager', 'Project delivery, milestones, tasks, site updates and expenses.', TRUE),
  ('procurement_manager', 'Procurement Manager', 'Vendors, purchase orders, bills and material procurement.', TRUE),
  ('support_executive', 'Support Executive', 'Customer support tickets, complaints and resolution history.', TRUE),
  ('content_manager', 'Content Manager', 'Services, catalogue and website CMS content.', TRUE),
  ('viewer', 'Viewer', 'Read-only access to business records.', TRUE),
  ('customer', 'Customer', 'Standard registered homeowner / property owner account.', TRUE)
ON CONFLICT (key) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  is_system = TRUE;

INSERT INTO permissions (key, name, module, description)
VALUES
  ('dashboard:view', 'View Admin Dashboard', 'dashboard', 'Access administration dashboard overview'),
  ('customers:read', 'View Customers', 'customers', 'Read customer profiles, histories and documents'),
  ('customers:write', 'Manage Customers', 'customers', 'Create and update customers, status, segments and notes'),
  ('enquiries:read', 'View Enquiries', 'enquiries', 'Read customer enquiries, follow-ups and attachments'),
  ('enquiries:write', 'Manage Enquiries', 'enquiries', 'Create, assign and update enquiries and follow-ups'),
  ('quotations:read', 'View Quotations', 'quotations', 'Inspect quotation versions and line items'),
  ('quotations:write', 'Manage Quotations', 'quotations', 'Create, revise, send and record quotation decisions'),
  ('payments:read', 'View Payments', 'payments', 'View payment attempts, invoices, schedules and webhooks'),
  ('payments:verify', 'Verify & Reconcile Payments', 'payments', 'Confirm or reject manual UPI payments and reconcile records'),
  ('payments:refund', 'Process Refunds', 'payments', 'Approve and record customer refunds'),
  ('orders:read', 'View Orders', 'orders', 'View customer orders and contracts'),
  ('orders:write', 'Manage Orders', 'orders', 'Update order fulfilment and operational notes'),
  ('projects:read', 'View Projects', 'projects', 'View project delivery, milestones, tasks and expenses'),
  ('projects:write', 'Manage Projects', 'projects', 'Manage project stages, milestones, tasks, budgets and updates'),
  ('procurement:read', 'View Procurement', 'procurement', 'View vendors, purchase orders, bills and vendor quotes'),
  ('procurement:write', 'Manage Procurement', 'procurement', 'Manage vendors, purchase orders, bills and vendor payments'),
  ('employees:read', 'View Employees', 'employees', 'View employees, departments and project assignments'),
  ('employees:write', 'Manage Employees', 'employees', 'Create and update employees and departments'),
  ('services:read', 'View Services & Catalogue', 'catalogue', 'View services, packages and catalogue availability'),
  ('services:write', 'Manage Services & Catalogue', 'catalogue', 'Manage service availability, pricing and catalogue content'),
  ('categories:write', 'Manage Categories', 'catalogue', 'Create, edit, reorder, and delete categories'),
  ('cms:read', 'View Website CMS', 'cms', 'View website content managed in Sanity'),
  ('cms:write', 'Manage CMS & Services', 'cms', 'Manage Sanity CMS content and service offerings'),
  ('support:read', 'View Customer Support', 'support', 'View support tickets, complaints and feedback'),
  ('support:write', 'Manage Customer Support', 'support', 'Assign, update and resolve support tickets'),
  ('marketing:read', 'View Marketing', 'marketing', 'View campaigns, discount codes and referrals'),
  ('marketing:write', 'Manage Marketing', 'marketing', 'Create and update campaigns, discount codes and referrals'),
  ('reports:view', 'View Business Reports', 'reports', 'View revenue, conversion, project and procurement reports'),
  ('reports:export', 'Export Reports', 'reports', 'Export customer, financial, project and procurement CSV reports'),
  ('settings:manage', 'Manage Platform Settings', 'settings', 'Configure business, tax, notification and security settings'),
  ('users:manage', 'Manage Users & Admins', 'users', 'Assign staff roles and manage customer/admin accounts'),
  ('roles:manage', 'Manage Roles & Permissions', 'users', 'Inspect and assign RBAC role permissions'),
  ('audit:view', 'View Audit Logs', 'security', 'Review administrative and financial audit logs')
ON CONFLICT (key) DO UPDATE SET
  name = EXCLUDED.name,
  module = EXCLUDED.module,
  description = EXCLUDED.description;

-- Super Admin gets every permission.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  CROSS JOIN permissions p
 WHERE r.key = 'super_admin'
ON CONFLICT DO NOTHING;

-- Business Admin: broad operational control, without payment verification,
-- refunds, or role-permission administration.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  JOIN permissions p ON p.key IN (
    'dashboard:view', 'customers:read', 'customers:write',
    'enquiries:read', 'enquiries:write', 'quotations:read', 'quotations:write',
    'payments:read', 'orders:read', 'orders:write',
    'projects:read', 'projects:write', 'procurement:read', 'procurement:write',
    'employees:read', 'employees:write', 'services:read', 'services:write',
    'categories:write', 'cms:read', 'cms:write', 'support:read', 'support:write',
    'marketing:read', 'marketing:write', 'reports:view', 'reports:export',
    'settings:manage', 'audit:view'
  )
 WHERE r.key = 'admin'
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  JOIN permissions p ON p.key IN (
    'dashboard:view', 'customers:read', 'customers:write',
    'enquiries:read', 'enquiries:write', 'quotations:read',
    'orders:read', 'orders:write', 'projects:read', 'projects:write',
    'procurement:read', 'procurement:write', 'employees:read',
    'reports:view', 'support:read', 'support:write'
  )
 WHERE r.key = 'operations_manager'
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  JOIN permissions p ON p.key IN (
    'dashboard:view', 'customers:read', 'customers:write',
    'enquiries:read', 'enquiries:write', 'quotations:read', 'quotations:write',
    'orders:read', 'reports:view', 'marketing:read', 'marketing:write',
    'support:read'
  )
 WHERE r.key = 'sales_manager'
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  JOIN permissions p ON p.key IN (
    'dashboard:view', 'customers:read', 'enquiries:read', 'enquiries:write',
    'quotations:read', 'orders:read', 'reports:view', 'support:read'
  )
 WHERE r.key = 'sales_executive'
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  JOIN permissions p ON p.key IN (
    'dashboard:view', 'customers:read', 'quotations:read',
    'payments:read', 'payments:verify', 'payments:refund',
    'orders:read', 'projects:read', 'procurement:read',
    'reports:view', 'reports:export', 'audit:view'
  )
 WHERE r.key = 'finance_manager'
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  JOIN permissions p ON p.key IN (
    'dashboard:view', 'customers:read', 'orders:read',
    'projects:read', 'projects:write', 'procurement:read', 'procurement:write',
    'employees:read', 'support:read', 'reports:view'
  )
 WHERE r.key = 'project_manager'
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  JOIN permissions p ON p.key IN (
    'dashboard:view', 'projects:read', 'procurement:read', 'procurement:write',
    'employees:read', 'reports:view'
  )
 WHERE r.key = 'procurement_manager'
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  JOIN permissions p ON p.key IN (
    'dashboard:view', 'customers:read', 'enquiries:read', 'enquiries:write',
    'orders:read', 'projects:read', 'support:read', 'support:write'
  )
 WHERE r.key = 'support_executive'
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  JOIN permissions p ON p.key IN (
    'dashboard:view', 'services:read', 'services:write',
    'categories:write', 'cms:read', 'cms:write', 'marketing:read'
  )
 WHERE r.key = 'content_manager'
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  JOIN permissions p ON p.key IN (
    'dashboard:view', 'customers:read', 'enquiries:read', 'quotations:read',
    'payments:read', 'orders:read', 'projects:read', 'procurement:read',
    'employees:read', 'services:read', 'cms:read', 'support:read',
    'marketing:read', 'reports:view'
  )
 WHERE r.key = 'viewer'
ON CONFLICT DO NOTHING;

-- Default settings keys for the settings module.
INSERT INTO platform_settings (key, value)
VALUES
  ('business_profile', '{"legalName":"Make My Home","gstin":"","pan":"","phone":"","email":"","address":"","city":"","state":"","pincode":"","website":"","supportEmail":""}'::JSONB),
  ('tax_settings', '{"defaultGstPercent":18,"pricesIncludeTax":false,"gstin":"","invoicePrefix":"INV"}'::JSONB),
  ('notification_settings', '{"newEnquiry":true,"paymentReceived":true,"quotationDecision":true,"projectUpdates":true,"supportTickets":true,"emailEnabled":true}'::JSONB),
  ('security_settings', '{"requireTwoPersonRefunds":true,"sessionTimeoutMinutes":480,"auditRetentionDays":365,"allowPublicSignUp":true}'::JSONB)
ON CONFLICT (key) DO NOTHING;
