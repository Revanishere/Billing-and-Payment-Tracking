-- Idempotent Full Schema & Repair Script (Safe to re-run after partial execution; preserves all tables and data)

-- 001_core_multi_tenant.sql
-- Core Multi-Tenant SaaS tables, RBAC roles, and helper functions

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Automatic updated_at timestamp trigger
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- Tenants (Businesses / Schools subscribing to the SaaS)
CREATE TABLE IF NOT EXISTS public.tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(trim(name)) > 0),
  slug text NOT NULL UNIQUE,
  tagline text DEFAULT 'School Billing & Multiservices',
  logo_url text,
  address text DEFAULT '',
  city text DEFAULT '',
  state text DEFAULT 'Maharashtra',
  pincode text DEFAULT '',
  phone text DEFAULT '',
  email text DEFAULT '',
  website text DEFAULT '',
  gstin text DEFAULT '',
  brand_primary_color text NOT NULL DEFAULT '#1e3a8a',
  brand_accent_color text NOT NULL DEFAULT '#0f766e',
  bank_details jsonb NOT NULL DEFAULT '{
    "bank_name": "",
    "account_name": "",
    "account_number": "",
    "ifsc_code": "",
    "branch": ""
  }'::jsonb,
  upi_id text DEFAULT '',
  upi_payee_name text DEFAULT '',
  payment_instructions text DEFAULT 'Please include the Invoice Number in the payment reference.',
  terms_and_conditions text DEFAULT E'1. Subject to local jurisdiction.\n2. Please verify details upon receipt.',
  authorized_signatory text DEFAULT 'Authorized Signatory',
  -- Tax is OFF by default; admin must explicitly enable and configure GST/Tax
  tax_config jsonb NOT NULL DEFAULT '{
    "enabled": false,
    "tax_label": "GST",
    "default_rate": 0,
    "gst_mode": "exclusive"
  }'::jsonb,
  subscription_plan text NOT NULL DEFAULT 'starter' CHECK (subscription_plan IN ('free', 'starter', 'pro', 'enterprise')),
  subscription_status text NOT NULL DEFAULT 'active' CHECK (subscription_status IN ('trialing', 'active', 'past_due', 'cancelled')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_tenants_updated_at ON public.tenants;
CREATE TRIGGER trg_tenants_updated_at
  BEFORE UPDATE ON public.tenants
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Tenant Membership & RBAC Roles
CREATE TABLE IF NOT EXISTS public.tenant_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text DEFAULT '',
  email text DEFAULT '',
  role text NOT NULL DEFAULT 'owner' CHECK (role IN ('owner', 'admin', 'accountant', 'viewer')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_tenant_users_user_id ON public.tenant_users(user_id);
CREATE INDEX IF NOT EXISTS idx_tenant_users_tenant_id ON public.tenant_users(tenant_id);

DROP TRIGGER IF EXISTS trg_tenant_users_updated_at ON public.tenant_users;
CREATE TRIGGER trg_tenant_users_updated_at
  BEFORE UPDATE ON public.tenant_users
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Audit Logs (Immutable record of financial and configuration mutations)
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  entity_type text NOT NULL,
  entity_id uuid,
  action text NOT NULL,
  summary text DEFAULT '',
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_tenant_created ON public.audit_logs(tenant_id, created_at DESC);

-- Security helper functions (SECURITY DEFINER avoids RLS recursion on tenant_users)
CREATE OR REPLACE FUNCTION public.is_tenant_member(p_tenant_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.tenant_users tu
    WHERE tu.tenant_id = p_tenant_id
      AND tu.user_id = auth.uid()
      AND tu.is_active = true
  );
$$;

CREATE OR REPLACE FUNCTION public.has_tenant_role(p_tenant_id uuid, p_roles text[])
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.tenant_users tu
    WHERE tu.tenant_id = p_tenant_id
      AND tu.user_id = auth.uid()
      AND tu.is_active = true
      AND tu.role = ANY(p_roles)
  );
$$;

-- ============================================================================
-- 002_customers_and_fy.sql
-- Financial Years & Customers tables with per-tenant sequences

CREATE TABLE IF NOT EXISTS public.financial_years (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  code text NOT NULL,              -- e.g. '2026-27'
  label text NOT NULL,             -- e.g. 'FY 2026-2027'
  start_date date NOT NULL,
  end_date date NOT NULL,
  invoice_prefix text NOT NULL DEFAULT 'INV',
  next_invoice_seq integer NOT NULL DEFAULT 1 CHECK (next_invoice_seq >= 1),
  is_active boolean NOT NULL DEFAULT false,
  is_closed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code),
  CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_financial_years_tenant ON public.financial_years(tenant_id, is_active);

DROP TRIGGER IF EXISTS trg_financial_years_updated_at ON public.financial_years;
CREATE TRIGGER trg_financial_years_updated_at
  BEFORE UPDATE ON public.financial_years
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Per-tenant customer code sequence tracker
CREATE TABLE IF NOT EXISTS public.tenant_counters (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  next_customer_seq integer NOT NULL DEFAULT 1,
  next_payment_seq integer NOT NULL DEFAULT 1,
  next_credit_note_seq integer NOT NULL DEFAULT 1
);

-- Customers (Schools, Institutions, Businesses)
CREATE TABLE IF NOT EXISTS public.customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  customer_code text NOT NULL,
  customer_name text NOT NULL CHECK (char_length(trim(customer_name)) > 0),
  school_or_organization text DEFAULT '',
  udise_code text DEFAULT '',
  contact_person text DEFAULT '',
  phone text DEFAULT '',
  alternate_phone text DEFAULT '',
  email text DEFAULT '',
  address text DEFAULT '',
  city text DEFAULT '',
  district text DEFAULT '',
  state text DEFAULT 'Maharashtra',
  pincode text DEFAULT '',
  gstin text DEFAULT '',
  opening_balance numeric(14,2) NOT NULL DEFAULT 0.00,
  notes text DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, customer_code)
);

CREATE INDEX IF NOT EXISTS idx_customers_tenant_name ON public.customers(tenant_id, customer_name);
CREATE INDEX IF NOT EXISTS idx_customers_tenant_active ON public.customers(tenant_id, is_active);

DROP TRIGGER IF EXISTS trg_customers_updated_at ON public.customers;
CREATE TRIGGER trg_customers_updated_at
  BEFORE UPDATE ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Auto-assign customer_code if omitted
CREATE OR REPLACE FUNCTION public.assign_customer_code()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_seq integer;
BEGIN
  IF NEW.customer_code IS NULL OR char_length(trim(NEW.customer_code)) = 0 THEN
    INSERT INTO public.tenant_counters (tenant_id, next_customer_seq)
    VALUES (NEW.tenant_id, 2)
    ON CONFLICT (tenant_id) DO UPDATE
      SET next_customer_seq = public.tenant_counters.next_customer_seq + 1
    RETURNING next_customer_seq - 1 INTO v_seq;

    NEW.customer_code := 'CUST-' || lpad(v_seq::text, 4, '0');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_customers_assign_code ON public.customers;
CREATE TRIGGER trg_customers_assign_code
  BEFORE INSERT ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.assign_customer_code();

-- ============================================================================
-- 003_invoices_and_templates.sql
-- Custom billing fields, service presets, invoice templates, invoices, and invoice items

CREATE TABLE IF NOT EXISTS public.custom_billing_fields (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  field_key text NOT NULL,
  field_label text NOT NULL,
  field_label_mr text DEFAULT '',
  field_type text NOT NULL DEFAULT 'text' CHECK (field_type IN ('text', 'number', 'date', 'select')),
  options jsonb DEFAULT '[]'::jsonb,
  template_category text DEFAULT 'all',
  is_required boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, field_key)
);

DROP TRIGGER IF EXISTS trg_custom_billing_fields_updated_at ON public.custom_billing_fields;
CREATE TRIGGER trg_custom_billing_fields_updated_at
  BEFORE UPDATE ON public.custom_billing_fields
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.service_item_presets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  template_category text NOT NULL DEFAULT 'general_service',
  title text NOT NULL,
  description text NOT NULL,
  default_rate numeric(14,2) NOT NULL DEFAULT 0.00 CHECK (default_rate >= 0),
  default_quantity numeric(12,2) NOT NULL DEFAULT 1.00 CHECK (default_quantity > 0),
  is_taxable boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_service_item_presets_updated_at ON public.service_item_presets;
CREATE TRIGGER trg_service_item_presets_updated_at
  BEFORE UPDATE ON public.service_item_presets
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.invoice_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  slug text NOT NULL,
  name text NOT NULL,
  category text NOT NULL CHECK (category IN (
    'school_timetable',
    'school_examination',
    'school_affiliation',
    'general_service'
  )),
  description text DEFAULT '',
  visible_fields jsonb NOT NULL DEFAULT '[]'::jsonb,
  layout_style text NOT NULL DEFAULT 'classic_memo' CHECK (layout_style IN ('classic_memo', 'modern_saas', 'minimal_print')),
  color_palette jsonb NOT NULL DEFAULT '{"primary":"#1e3a8a","accent":"#0f766e"}'::jsonb,
  is_default boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, slug)
);

DROP TRIGGER IF EXISTS trg_invoice_templates_updated_at ON public.invoice_templates;
CREATE TRIGGER trg_invoice_templates_updated_at
  BEFORE UPDATE ON public.invoice_templates
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  financial_year_id uuid NOT NULL REFERENCES public.financial_years(id) ON DELETE RESTRICT,
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  template_id uuid REFERENCES public.invoice_templates(id) ON DELETE SET NULL,
  template_category text NOT NULL DEFAULT 'general_service',
  invoice_number text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'issued', 'partial', 'paid', 'cancelled')),
  invoice_date date NOT NULL DEFAULT CURRENT_DATE,
  due_date date NOT NULL DEFAULT CURRENT_DATE,
  -- Totals (never hardcoded; recomputed from invoice_items)
  subtotal numeric(14,2) NOT NULL DEFAULT 0.00 CHECK (subtotal >= 0),
  discount_type text NOT NULL DEFAULT 'flat' CHECK (discount_type IN ('flat', 'percent')),
  discount_value numeric(14,2) NOT NULL DEFAULT 0.00 CHECK (discount_value >= 0),
  discount_amount numeric(14,2) NOT NULL DEFAULT 0.00 CHECK (discount_amount >= 0),
  taxable_amount numeric(14,2) NOT NULL DEFAULT 0.00 CHECK (taxable_amount >= 0),
  tax_enabled boolean NOT NULL DEFAULT false,
  tax_label text NOT NULL DEFAULT 'GST',
  tax_rate numeric(6,2) NOT NULL DEFAULT 0.00 CHECK (tax_rate >= 0),
  tax_amount numeric(14,2) NOT NULL DEFAULT 0.00 CHECK (tax_amount >= 0),
  additional_charges numeric(14,2) NOT NULL DEFAULT 0.00 CHECK (additional_charges >= 0),
  grand_total numeric(14,2) NOT NULL DEFAULT 0.00 CHECK (grand_total >= 0),
  received_amount numeric(14,2) NOT NULL DEFAULT 0.00 CHECK (received_amount >= 0),
  outstanding_amount numeric(14,2) NOT NULL DEFAULT 0.00 CHECK (outstanding_amount >= 0),
  -- Optional school/timetable/exam/affiliation custom fields
  custom_fields_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  notes text DEFAULT '',
  terms_and_conditions text DEFAULT '',
  -- Immutable snapshots captured at issuance so template changes never alter past bills
  template_snapshot jsonb,
  business_snapshot jsonb,
  customer_snapshot jsonb,
  issued_at timestamptz,
  issued_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  cancelled_at timestamptz,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, financial_year_id, invoice_number)
);

CREATE INDEX IF NOT EXISTS idx_invoices_tenant_fy ON public.invoices(tenant_id, financial_year_id, invoice_date DESC);
CREATE INDEX IF NOT EXISTS idx_invoices_customer ON public.invoices(tenant_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_invoices_status ON public.invoices(tenant_id, status);

DROP TRIGGER IF EXISTS trg_invoices_updated_at ON public.invoices;
CREATE TRIGGER trg_invoices_updated_at
  BEFORE UPDATE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.invoice_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  invoice_id uuid NOT NULL REFERENCES public.invoices(id) ON DELETE CASCADE,
  sort_order integer NOT NULL DEFAULT 0,
  description text NOT NULL CHECK (char_length(trim(description)) > 0),
  rate numeric(14,2) NOT NULL DEFAULT 0.00 CHECK (rate >= 0),
  quantity numeric(12,2) NOT NULL DEFAULT 1.00 CHECK (quantity > 0),
  is_taxable boolean NOT NULL DEFAULT false,
  amount numeric(14,2) NOT NULL DEFAULT 0.00 CHECK (amount >= 0),
  remarks text DEFAULT '',
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_invoice_items_invoice ON public.invoice_items(invoice_id, sort_order);

DROP TRIGGER IF EXISTS trg_invoice_items_updated_at ON public.invoice_items;
CREATE TRIGGER trg_invoice_items_updated_at
  BEFORE UPDATE ON public.invoice_items
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Prevent silent overwriting of issued/paid/cancelled invoices outside trusted RPCs
CREATE OR REPLACE FUNCTION public.guard_issued_invoice_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_setting('app.bypass_invoice_lock', true) = 'true' THEN
    RETURN NEW;
  END IF;

  IF OLD.status <> 'draft' THEN
    RAISE EXCEPTION 'Issued invoices cannot be directly edited or overwritten. Create a credit note or duplicate as a new draft.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_invoices_immutable_guard ON public.invoices;
CREATE TRIGGER trg_invoices_immutable_guard
  BEFORE UPDATE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.guard_issued_invoice_mutation();

-- ============================================================================
-- 004_payments_ledger_and_rpcs.sql
-- Payments, Credit Notes, Ledger Entries, and Transactional PostgreSQL RPCs

CREATE TABLE IF NOT EXISTS public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  financial_year_id uuid NOT NULL REFERENCES public.financial_years(id) ON DELETE RESTRICT,
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  invoice_id uuid REFERENCES public.invoices(id) ON DELETE RESTRICT,
  payment_number text NOT NULL,
  payment_date date NOT NULL DEFAULT CURRENT_DATE,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  payment_method text NOT NULL CHECK (payment_method IN ('cash', 'upi', 'bank_transfer', 'cheque')),
  transaction_reference text DEFAULT '',
  remarks text DEFAULT '',
  is_advance boolean NOT NULL DEFAULT false,
  recorded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, payment_number)
);

CREATE INDEX IF NOT EXISTS idx_payments_tenant_fy ON public.payments(tenant_id, financial_year_id, payment_date DESC);
CREATE INDEX IF NOT EXISTS idx_payments_customer ON public.payments(tenant_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_payments_invoice ON public.payments(invoice_id);

DROP TRIGGER IF EXISTS trg_payments_updated_at ON public.payments;
CREATE TRIGGER trg_payments_updated_at
  BEFORE UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.credit_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  financial_year_id uuid NOT NULL REFERENCES public.financial_years(id) ON DELETE RESTRICT,
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  invoice_id uuid NOT NULL REFERENCES public.invoices(id) ON DELETE RESTRICT,
  credit_note_number text NOT NULL,
  issue_date date NOT NULL DEFAULT CURRENT_DATE,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  reason text NOT NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, credit_note_number)
);

-- Ledger Entries: single append-only accounting journal per customer & FY
CREATE TABLE IF NOT EXISTS public.ledger_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  financial_year_id uuid NOT NULL REFERENCES public.financial_years(id) ON DELETE RESTRICT,
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  entry_date date NOT NULL,
  source_type text NOT NULL CHECK (source_type IN ('invoice', 'payment', 'credit_note', 'adjustment')),
  source_id uuid NOT NULL,
  reference_number text NOT NULL,
  description text NOT NULL,
  debit numeric(14,2) NOT NULL DEFAULT 0.00 CHECK (debit >= 0),
  credit numeric(14,2) NOT NULL DEFAULT 0.00 CHECK (credit >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ledger_customer_fy ON public.ledger_entries(tenant_id, customer_id, financial_year_id, entry_date, created_at);

-- ============================================================================
-- RPC 1: Atomic Tenant Workspace Onboarding (Tenant + Owner + Default FY + 4 Templates)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.create_tenant_workspace(
  p_business_name text,
  p_phone text DEFAULT '',
  p_email text DEFAULT '',
  p_address text DEFAULT '',
  p_fy_code text DEFAULT '2026-27',
  p_fy_start date DEFAULT date '2026-04-01',
  p_fy_end date DEFAULT date '2027-03-31'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_user_email text;
  v_tenant_id uuid;
  v_fy_id uuid;
  v_slug text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF char_length(trim(coalesce(p_business_name, ''))) = 0 THEN
    RAISE EXCEPTION 'Business name is required';
  END IF;

  SELECT email INTO v_user_email FROM auth.users WHERE id = v_user_id;

  v_slug := lower(regexp_replace(trim(p_business_name), '[^a-zA-Z0-9]+', '-', 'g'))
            || '-' || substr(gen_random_uuid()::text, 1, 6);

  INSERT INTO public.tenants (name, slug, phone, email, address)
  VALUES (trim(p_business_name), v_slug, coalesce(p_phone, ''), coalesce(nullif(p_email, ''), coalesce(v_user_email, '')), coalesce(p_address, ''))
  RETURNING id INTO v_tenant_id;

  INSERT INTO public.tenant_users (tenant_id, user_id, email, role, is_active)
  VALUES (v_tenant_id, v_user_id, coalesce(v_user_email, ''), 'owner', true);

  INSERT INTO public.tenant_counters (tenant_id) VALUES (v_tenant_id);

  INSERT INTO public.financial_years (tenant_id, code, label, start_date, end_date, invoice_prefix, is_active)
  VALUES (v_tenant_id, p_fy_code, 'FY ' || p_fy_code, p_fy_start, p_fy_end, 'INV', true)
  RETURNING id INTO v_fy_id;

  -- Seed the 4 required school service invoice templates
  INSERT INTO public.invoice_templates (tenant_id, slug, name, category, description, visible_fields, is_default)
  VALUES
    (v_tenant_id, 'school-timetable', 'School Timetable Invoice', 'school_timetable',
     'Template for school timetable preparation with class and period fields.',
     '["year_of_timetable","starting_class","ending_class","total_classes","periods_per_class","extra_periods","total_periods"]'::jsonb, true),
    (v_tenant_id, 'school-examination', 'School Examination Invoice', 'school_examination',
     'Template for school examinations such as NMMS, Scholarship, and annual exams.',
     '["examination_name","examination_year","examination_category"]'::jsonb, false),
    (v_tenant_id, 'school-affiliation', 'School Affiliation Fee Invoice', 'school_affiliation',
     'Template for school affiliation, renewal, and board documentation fees.',
     '["school_name","affiliation_type","academic_year"]'::jsonb, false),
    (v_tenant_id, 'general-school-service', 'General School Service Invoice', 'general_service',
     'Flexible cash memo / invoice for general school services.',
     '["service_year"]'::jsonb, false);

  INSERT INTO public.audit_logs (tenant_id, actor_id, entity_type, entity_id, action, summary)
  VALUES (v_tenant_id, v_user_id, 'tenant', v_tenant_id, 'created', 'Workspace initialized with default FY ' || p_fy_code);

  RETURN jsonb_build_object('tenant_id', v_tenant_id, 'financial_year_id', v_fy_id);
END;
$$;

-- ============================================================================
-- RPC 2: Real-Time Dashboard Summary (Strict Tenant + Financial Year Isolation)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_dashboard_summary(
  p_tenant_id uuid,
  p_financial_year_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
AS $$
DECLARE
  v_total_billed numeric(14,2);
  v_total_received numeric(14,2);
  v_total_outstanding numeric(14,2);
  v_opening_receivables numeric(14,2);
  v_issued_count integer;
  v_draft_count integer;
  v_overdue_count integer;
  v_customer_count integer;
BEGIN
  IF NOT public.is_tenant_member(p_tenant_id) THEN
    RAISE EXCEPTION 'Access denied for tenant';
  END IF;

  SELECT
    coalesce(sum(grand_total) FILTER (WHERE status IN ('issued', 'partial', 'paid')), 0),
    coalesce(sum(received_amount) FILTER (WHERE status IN ('issued', 'partial', 'paid')), 0),
    coalesce(sum(outstanding_amount) FILTER (WHERE status IN ('issued', 'partial')), 0),
    count(*) FILTER (WHERE status IN ('issued', 'partial', 'paid')),
    count(*) FILTER (WHERE status = 'draft'),
    count(*) FILTER (WHERE status IN ('issued', 'partial') AND due_date < CURRENT_DATE)
  INTO
    v_total_billed,
    v_total_received,
    v_total_outstanding,
    v_issued_count,
    v_draft_count,
    v_overdue_count
  FROM public.invoices
  WHERE tenant_id = p_tenant_id
    AND financial_year_id = p_financial_year_id;

  SELECT count(*) INTO v_customer_count
  FROM public.customers
  WHERE tenant_id = p_tenant_id AND is_active = true;

  SELECT coalesce(sum(opening_balance), 0) INTO v_opening_receivables
  FROM public.customers
  WHERE tenant_id = p_tenant_id AND is_active = true;

  RETURN jsonb_build_object(
    'total_billed', v_total_billed,
    'total_received', v_total_received,
    'total_outstanding', v_total_outstanding,
    'opening_receivables', v_opening_receivables,
    'issued_count', v_issued_count,
    'draft_count', v_draft_count,
    'overdue_count', v_overdue_count,
    'customer_count', v_customer_count
  );
END;
$$;

-- ============================================================================
-- RPC 3: Issue Invoice Atomically (Assigns FY number, updates register & ledger)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.issue_invoice(p_invoice_id uuid)
RETURNS public.invoices
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inv public.invoices;
  v_fy public.financial_years;
  v_tenant public.tenants;
  v_cust public.customers;
  v_tpl public.invoice_templates;
  v_subtotal numeric(14,2);
  v_taxable_base numeric(14,2);
  v_discount_amt numeric(14,2);
  v_tax_amt numeric(14,2);
  v_grand_total numeric(14,2);
  v_new_number text;
  v_seq integer;
BEGIN
  SELECT * INTO v_inv FROM public.invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice not found';
  END IF;

  IF NOT public.has_tenant_role(v_inv.tenant_id, ARRAY['owner','admin','accountant']) THEN
    RAISE EXCEPTION 'Insufficient permissions to issue invoice';
  END IF;

  IF v_inv.status <> 'draft' THEN
    RAISE EXCEPTION 'Only draft invoices can be issued (current status: %)', v_inv.status;
  END IF;

  -- Lock FY row to allocate gap-free sequential number
  SELECT * INTO v_fy FROM public.financial_years WHERE id = v_inv.financial_year_id FOR UPDATE;
  IF v_fy.is_closed THEN
    RAISE EXCEPTION 'Cannot issue invoice in closed financial year %', v_fy.code;
  END IF;

  -- Recompute line items cleanly from database rows
  SELECT
    coalesce(sum(round(rate * quantity, 2)), 0),
    coalesce(sum(round(rate * quantity, 2)) FILTER (WHERE is_taxable = true), 0)
  INTO v_subtotal, v_taxable_base
  FROM public.invoice_items
  WHERE invoice_id = p_invoice_id;

  IF v_subtotal <= 0 THEN
    RAISE EXCEPTION 'Invoice must contain at least one item with positive amount';
  END IF;

  -- Normalize stored item amounts
  UPDATE public.invoice_items
  SET amount = round(rate * quantity, 2)
  WHERE invoice_id = p_invoice_id;

  IF v_inv.discount_type = 'percent' THEN
    v_discount_amt := round(v_subtotal * (least(v_inv.discount_value, 100) / 100.0), 2);
  ELSE
    v_discount_amt := least(v_inv.discount_value, v_subtotal);
  END IF;

  v_taxable_base := greatest(0, round(v_taxable_base - (v_discount_amt * (CASE WHEN v_subtotal > 0 THEN v_taxable_base / v_subtotal ELSE 0 END)), 2));

  IF v_inv.tax_enabled AND v_inv.tax_rate > 0 THEN
    v_tax_amt := round(v_taxable_base * (v_inv.tax_rate / 100.0), 2);
  ELSE
    v_tax_amt := 0.00;
  END IF;

  v_grand_total := greatest(0, round(v_subtotal - v_discount_amt + v_tax_amt + v_inv.additional_charges, 2));

  v_seq := v_fy.next_invoice_seq;
  UPDATE public.financial_years SET next_invoice_seq = next_invoice_seq + 1 WHERE id = v_fy.id;
  v_new_number := v_fy.invoice_prefix || '/' || v_fy.code || '/' || lpad(v_seq::text, 4, '0');

  SELECT * INTO v_tenant FROM public.tenants WHERE id = v_inv.tenant_id;
  SELECT * INTO v_cust FROM public.customers WHERE id = v_inv.customer_id;
  IF v_inv.template_id IS NOT NULL THEN
    SELECT * INTO v_tpl FROM public.invoice_templates WHERE id = v_inv.template_id;
  END IF;

  PERFORM set_config('app.bypass_invoice_lock', 'true', true);

  UPDATE public.invoices
  SET
    invoice_number = v_new_number,
    status = 'issued',
    subtotal = v_subtotal,
    discount_amount = v_discount_amt,
    taxable_amount = v_taxable_base,
    tax_amount = v_tax_amt,
    grand_total = v_grand_total,
    received_amount = 0.00,
    outstanding_amount = v_grand_total,
    issued_at = now(),
    issued_by = auth.uid(),
    business_snapshot = to_jsonb(v_tenant),
    customer_snapshot = to_jsonb(v_cust),
    template_snapshot = CASE WHEN v_tpl.id IS NOT NULL THEN to_jsonb(v_tpl) ELSE NULL END
  WHERE id = p_invoice_id
  RETURNING * INTO v_inv;

  -- Record receivable debit in customer ledger
  INSERT INTO public.ledger_entries (
    tenant_id, financial_year_id, customer_id, entry_date,
    source_type, source_id, reference_number, description, debit, credit
  ) VALUES (
    v_inv.tenant_id, v_inv.financial_year_id, v_inv.customer_id, v_inv.invoice_date,
    'invoice', v_inv.id, v_inv.invoice_number, 'Invoice Issued (' || v_inv.template_category || ')', v_grand_total, 0.00
  );

  INSERT INTO public.audit_logs (tenant_id, actor_id, entity_type, entity_id, action, summary, after_data)
  VALUES (v_inv.tenant_id, auth.uid(), 'invoice', v_inv.id, 'issued', 'Issued invoice ' || v_inv.invoice_number, to_jsonb(v_inv));

  RETURN v_inv;
END;
$$;

-- ============================================================================
-- RPC 4: Record Payment Atomically (Updates invoice status, ledger & audit)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.record_payment(
  p_tenant_id uuid,
  p_financial_year_id uuid,
  p_customer_id uuid,
  p_invoice_id uuid,
  p_payment_date date,
  p_amount numeric,
  p_payment_method text,
  p_transaction_reference text DEFAULT '',
  p_remarks text DEFAULT '',
  p_is_advance boolean DEFAULT false
)
RETURNS public.payments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inv public.invoices;
  v_pay public.payments;
  v_seq integer;
  v_pay_num text;
  v_new_received numeric(14,2);
  v_new_outstanding numeric(14,2);
  v_new_status text;
BEGIN
  IF NOT public.has_tenant_role(p_tenant_id, ARRAY['owner','admin','accountant']) THEN
    RAISE EXCEPTION 'Insufficient permissions to record payment';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Payment amount must be greater than zero';
  END IF;

  IF p_invoice_id IS NOT NULL THEN
    SELECT * INTO v_inv FROM public.invoices WHERE id = p_invoice_id AND tenant_id = p_tenant_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Invoice not found';
    END IF;
    IF v_inv.status IN ('draft', 'cancelled') THEN
      RAISE EXCEPTION 'Cannot record payment against a % invoice', v_inv.status;
    END IF;
    IF p_amount > v_inv.outstanding_amount THEN
      RAISE EXCEPTION 'Payment amount (%) exceeds invoice outstanding balance (%)', p_amount, v_inv.outstanding_amount;
    END IF;
  END IF;

  INSERT INTO public.tenant_counters (tenant_id, next_payment_seq)
  VALUES (p_tenant_id, 2)
  ON CONFLICT (tenant_id) DO UPDATE
    SET next_payment_seq = public.tenant_counters.next_payment_seq + 1
  RETURNING next_payment_seq - 1 INTO v_seq;

  v_pay_num := 'PAY-' || lpad(v_seq::text, 5, '0');

  INSERT INTO public.payments (
    tenant_id, financial_year_id, customer_id, invoice_id, payment_number,
    payment_date, amount, payment_method, transaction_reference, remarks, is_advance, recorded_by
  ) VALUES (
    p_tenant_id, p_financial_year_id, p_customer_id, p_invoice_id, v_pay_num,
    coalesce(p_payment_date, CURRENT_DATE), round(p_amount, 2), p_payment_method,
    coalesce(p_transaction_reference, ''), coalesce(p_remarks, ''), coalesce(p_is_advance, false), auth.uid()
  )
  RETURNING * INTO v_pay;

  IF p_invoice_id IS NOT NULL THEN
    v_new_received := round(v_inv.received_amount + p_amount, 2);
    v_new_outstanding := greatest(0, round(v_inv.grand_total - v_new_received, 2));
    v_new_status := CASE WHEN v_new_outstanding = 0 THEN 'paid' ELSE 'partial' END;

    PERFORM set_config('app.bypass_invoice_lock', 'true', true);
    UPDATE public.invoices
    SET received_amount = v_new_received,
        outstanding_amount = v_new_outstanding,
        status = v_new_status
    WHERE id = p_invoice_id;
  END IF;

  INSERT INTO public.ledger_entries (
    tenant_id, financial_year_id, customer_id, entry_date,
    source_type, source_id, reference_number, description, debit, credit
  ) VALUES (
    p_tenant_id, p_financial_year_id, p_customer_id, coalesce(p_payment_date, CURRENT_DATE),
    'payment', v_pay.id, v_pay.payment_number,
    'Payment Received (' || p_payment_method || ')' || CASE WHEN p_invoice_id IS NOT NULL THEN ' for ' || v_inv.invoice_number ELSE ' (Advance)' END,
    0.00, round(p_amount, 2)
  );

  INSERT INTO public.audit_logs (tenant_id, actor_id, entity_type, entity_id, action, summary, after_data)
  VALUES (p_tenant_id, auth.uid(), 'payment', v_pay.id, 'recorded', 'Recorded payment ' || v_pay.payment_number, to_jsonb(v_pay));

  RETURN v_pay;
END;
$$;

-- ============================================================================
-- RPC 5: Cancel Issued Invoice via Credit Note (Maintains Audit Trail)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.cancel_invoice_with_credit_note(
  p_invoice_id uuid,
  p_reason text
)
RETURNS public.credit_notes
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inv public.invoices;
  v_cn public.credit_notes;
  v_seq integer;
  v_cn_num text;
BEGIN
  SELECT * INTO v_inv FROM public.invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice not found';
  END IF;

  IF NOT public.has_tenant_role(v_inv.tenant_id, ARRAY['owner','admin']) THEN
    RAISE EXCEPTION 'Only owner or admin can cancel issued invoices';
  END IF;

  IF v_inv.status IN ('draft', 'cancelled') THEN
    RAISE EXCEPTION 'Invoice is already %', v_inv.status;
  END IF;

  IF v_inv.outstanding_amount <= 0 THEN
    RAISE EXCEPTION 'Fully paid invoices require a manual refund/adjustment credit note';
  END IF;

  INSERT INTO public.tenant_counters (tenant_id, next_credit_note_seq)
  VALUES (v_inv.tenant_id, 2)
  ON CONFLICT (tenant_id) DO UPDATE
    SET next_credit_note_seq = public.tenant_counters.next_credit_note_seq + 1
  RETURNING next_credit_note_seq - 1 INTO v_seq;

  v_cn_num := 'CN-' || lpad(v_seq::text, 5, '0');

  INSERT INTO public.credit_notes (
    tenant_id, financial_year_id, customer_id, invoice_id, credit_note_number, amount, reason, created_by
  ) VALUES (
    v_inv.tenant_id, v_inv.financial_year_id, v_inv.customer_id, v_inv.id, v_cn_num, v_inv.outstanding_amount, p_reason, auth.uid()
  )
  RETURNING * INTO v_cn;

  PERFORM set_config('app.bypass_invoice_lock', 'true', true);
  UPDATE public.invoices
  SET status = 'cancelled', outstanding_amount = 0.00, cancelled_at = now()
  WHERE id = p_invoice_id;

  INSERT INTO public.ledger_entries (
    tenant_id, financial_year_id, customer_id, entry_date,
    source_type, source_id, reference_number, description, debit, credit
  ) VALUES (
    v_inv.tenant_id, v_inv.financial_year_id, v_inv.customer_id, CURRENT_DATE,
    'credit_note', v_cn.id, v_cn.credit_note_number, 'Cancellation Credit Note for ' || v_inv.invoice_number || ': ' || p_reason,
    0.00, v_cn.amount
  );

  INSERT INTO public.audit_logs (tenant_id, actor_id, entity_type, entity_id, action, summary, after_data)
  VALUES (v_inv.tenant_id, auth.uid(), 'invoice', v_inv.id, 'cancelled', 'Cancelled ' || v_inv.invoice_number || ' via ' || v_cn.credit_note_number, to_jsonb(v_cn));

  RETURN v_cn;
END;
$$;

-- ============================================================================
-- RPC 6: Customer Ledger Statement (Opening Balance + FY Transactions)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_customer_ledger(
  p_tenant_id uuid,
  p_customer_id uuid,
  p_financial_year_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
AS $$
DECLARE
  v_cust public.customers;
  v_fy public.financial_years;
  v_prior_net numeric(14,2);
  v_opening_balance numeric(14,2);
  v_entries jsonb;
  v_total_debit numeric(14,2);
  v_total_credit numeric(14,2);
BEGIN
  IF NOT public.is_tenant_member(p_tenant_id) THEN
    RAISE EXCEPTION 'Access denied';
  END IF;

  SELECT * INTO v_cust FROM public.customers WHERE id = p_customer_id AND tenant_id = p_tenant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Customer not found';
  END IF;

  SELECT * INTO v_fy FROM public.financial_years WHERE id = p_financial_year_id AND tenant_id = p_tenant_id;

  -- Sum entries from financial years ending before the selected FY
  SELECT coalesce(sum(le.debit - le.credit), 0)
  INTO v_prior_net
  FROM public.ledger_entries le
  JOIN public.financial_years fy ON fy.id = le.financial_year_id
  WHERE le.tenant_id = p_tenant_id
    AND le.customer_id = p_customer_id
    AND fy.end_date < v_fy.start_date;

  v_opening_balance := round(v_cust.opening_balance + v_prior_net, 2);

  SELECT
    coalesce(jsonb_agg(to_jsonb(le) ORDER BY le.entry_date ASC, le.created_at ASC), '[]'::jsonb),
    coalesce(sum(le.debit), 0),
    coalesce(sum(le.credit), 0)
  INTO v_entries, v_total_debit, v_total_credit
  FROM public.ledger_entries le
  WHERE le.tenant_id = p_tenant_id
    AND le.customer_id = p_customer_id
    AND le.financial_year_id = p_financial_year_id;

  RETURN jsonb_build_object(
    'customer', to_jsonb(v_cust),
    'opening_balance', v_opening_balance,
    'total_billed', v_total_debit,
    'total_received', v_total_credit,
    'closing_balance', round(v_opening_balance + v_total_debit - v_total_credit, 2),
    'entries', v_entries
  );
END;
$$;

-- ============================================================================
-- 005_rls_policies.sql
-- Idempotent Row Level Security policies enforcing Tenant-Level Data Isolation

ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financial_years ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.custom_billing_fields ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_item_presets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.credit_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ledger_entries ENABLE ROW LEVEL SECURITY;

-- TENANTS
DROP POLICY IF EXISTS tenants_select_member ON public.tenants;
CREATE POLICY tenants_select_member ON public.tenants
  FOR SELECT USING (public.is_tenant_member(id));

DROP POLICY IF EXISTS tenants_update_admin ON public.tenants;
CREATE POLICY tenants_update_admin ON public.tenants
  FOR UPDATE USING (public.has_tenant_role(id, ARRAY['owner','admin']))
  WITH CHECK (public.has_tenant_role(id, ARRAY['owner','admin']));

-- TENANT USERS
DROP POLICY IF EXISTS tenant_users_select_member ON public.tenant_users;
CREATE POLICY tenant_users_select_member ON public.tenant_users
  FOR SELECT USING (public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS tenant_users_manage_owner ON public.tenant_users;
CREATE POLICY tenant_users_manage_owner ON public.tenant_users
  FOR ALL USING (public.has_tenant_role(tenant_id, ARRAY['owner','admin']))
  WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner','admin']));

-- AUDIT LOGS (Read-only for members; inserts for staff roles only)
DROP POLICY IF EXISTS audit_logs_select_member ON public.audit_logs;
CREATE POLICY audit_logs_select_member ON public.audit_logs
  FOR SELECT USING (public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS audit_logs_insert_member ON public.audit_logs;
DROP POLICY IF EXISTS audit_logs_insert_staff ON public.audit_logs;
CREATE POLICY audit_logs_insert_staff ON public.audit_logs
  FOR INSERT WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner','admin','accountant']));

-- FINANCIAL YEARS
DROP POLICY IF EXISTS fy_select_member ON public.financial_years;
CREATE POLICY fy_select_member ON public.financial_years
  FOR SELECT USING (public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS fy_write_admin ON public.financial_years;
CREATE POLICY fy_write_admin ON public.financial_years
  FOR ALL USING (public.has_tenant_role(tenant_id, ARRAY['owner','admin']))
  WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner','admin']));

-- TENANT COUNTERS
DROP POLICY IF EXISTS counters_select_member ON public.tenant_counters;
CREATE POLICY counters_select_member ON public.tenant_counters
  FOR SELECT USING (public.is_tenant_member(tenant_id));

-- CUSTOMERS
DROP POLICY IF EXISTS customers_select_member ON public.customers;
CREATE POLICY customers_select_member ON public.customers
  FOR SELECT USING (public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS customers_write_staff ON public.customers;
CREATE POLICY customers_write_staff ON public.customers
  FOR INSERT WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner','admin','accountant']));

DROP POLICY IF EXISTS customers_update_staff ON public.customers;
CREATE POLICY customers_update_staff ON public.customers
  FOR UPDATE USING (public.has_tenant_role(tenant_id, ARRAY['owner','admin','accountant']))
  WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner','admin','accountant']));

DROP POLICY IF EXISTS customers_delete_admin ON public.customers;
CREATE POLICY customers_delete_admin ON public.customers
  FOR DELETE USING (public.has_tenant_role(tenant_id, ARRAY['owner','admin']));

-- CUSTOM BILLING FIELDS & PRESETS & TEMPLATES
DROP POLICY IF EXISTS cbf_select_member ON public.custom_billing_fields;
CREATE POLICY cbf_select_member ON public.custom_billing_fields
  FOR SELECT USING (public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS cbf_write_admin ON public.custom_billing_fields;
CREATE POLICY cbf_write_admin ON public.custom_billing_fields
  FOR ALL USING (public.has_tenant_role(tenant_id, ARRAY['owner','admin']))
  WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner','admin']));

DROP POLICY IF EXISTS presets_select_member ON public.service_item_presets;
CREATE POLICY presets_select_member ON public.service_item_presets
  FOR SELECT USING (public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS presets_write_staff ON public.service_item_presets;
CREATE POLICY presets_write_staff ON public.service_item_presets
  FOR ALL USING (public.has_tenant_role(tenant_id, ARRAY['owner','admin','accountant']))
  WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner','admin','accountant']));

DROP POLICY IF EXISTS templates_select_member ON public.invoice_templates;
CREATE POLICY templates_select_member ON public.invoice_templates
  FOR SELECT USING (public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS templates_write_admin ON public.invoice_templates;
CREATE POLICY templates_write_admin ON public.invoice_templates
  FOR ALL USING (public.has_tenant_role(tenant_id, ARRAY['owner','admin']))
  WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner','admin']));

-- INVOICES (Drafts editable by staff; issued invoices protected by trigger)
DROP POLICY IF EXISTS invoices_select_member ON public.invoices;
CREATE POLICY invoices_select_member ON public.invoices
  FOR SELECT USING (public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS invoices_insert_staff ON public.invoices;
CREATE POLICY invoices_insert_staff ON public.invoices
  FOR INSERT WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner','admin','accountant']));

DROP POLICY IF EXISTS invoices_update_staff ON public.invoices;
CREATE POLICY invoices_update_staff ON public.invoices
  FOR UPDATE USING (public.has_tenant_role(tenant_id, ARRAY['owner','admin','accountant']))
  WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner','admin','accountant']));

DROP POLICY IF EXISTS invoices_delete_draft_only ON public.invoices;
CREATE POLICY invoices_delete_draft_only ON public.invoices
  FOR DELETE USING (status = 'draft' AND public.has_tenant_role(tenant_id, ARRAY['owner','admin','accountant']));

-- INVOICE ITEMS
DROP POLICY IF EXISTS invoice_items_select_member ON public.invoice_items;
CREATE POLICY invoice_items_select_member ON public.invoice_items
  FOR SELECT USING (public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS invoice_items_write_draft ON public.invoice_items;
CREATE POLICY invoice_items_write_draft ON public.invoice_items
  FOR ALL USING (
    public.has_tenant_role(tenant_id, ARRAY['owner','admin','accountant'])
    AND EXISTS (SELECT 1 FROM public.invoices i WHERE i.id = invoice_id AND i.status = 'draft')
  )
  WITH CHECK (
    public.has_tenant_role(tenant_id, ARRAY['owner','admin','accountant'])
    AND EXISTS (SELECT 1 FROM public.invoices i WHERE i.id = invoice_id AND i.status = 'draft')
  );

-- PAYMENTS, CREDIT NOTES, LEDGER ENTRIES (Read via RLS; mutations via atomic RPCs)
DROP POLICY IF EXISTS payments_select_member ON public.payments;
CREATE POLICY payments_select_member ON public.payments
  FOR SELECT USING (public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS credit_notes_select_member ON public.credit_notes;
CREATE POLICY credit_notes_select_member ON public.credit_notes
  FOR SELECT USING (public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS ledger_select_member ON public.ledger_entries;
CREATE POLICY ledger_select_member ON public.ledger_entries
  FOR SELECT USING (public.is_tenant_member(tenant_id));

-- ============================================================================
-- 006_duplicate_invoice_rpc.sql
-- Duplicate any invoice (draft, issued, partial, paid, cancelled) into a fresh draft

CREATE OR REPLACE FUNCTION public.duplicate_invoice_as_draft(p_invoice_id uuid)
RETURNS public.invoices
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_src public.invoices;
  v_new public.invoices;
  v_draft_num text;
BEGIN
  SELECT * INTO v_src FROM public.invoices WHERE id = p_invoice_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Source invoice not found';
  END IF;

  IF NOT public.has_tenant_role(v_src.tenant_id, ARRAY['owner','admin','accountant']) THEN
    RAISE EXCEPTION 'Insufficient permissions';
  END IF;

  v_draft_num := 'DRAFT-' || to_char(now(), 'YYYYMMDDHH24MISS') || '-' || substr(gen_random_uuid()::text, 1, 4);

  INSERT INTO public.invoices (
    tenant_id, financial_year_id, customer_id, template_id, template_category,
    invoice_number, status, invoice_date, due_date,
    subtotal, discount_type, discount_value, discount_amount,
    taxable_amount, tax_enabled, tax_label, tax_rate, tax_amount,
    additional_charges, grand_total, received_amount, outstanding_amount,
    custom_fields_data, notes, terms_and_conditions, created_by
  ) VALUES (
    v_src.tenant_id, v_src.financial_year_id, v_src.customer_id, v_src.template_id, v_src.template_category,
    v_draft_num, 'draft', CURRENT_DATE, CURRENT_DATE + 15,
    v_src.subtotal, v_src.discount_type, v_src.discount_value, v_src.discount_amount,
    v_src.taxable_amount, v_src.tax_enabled, v_src.tax_label, v_src.tax_rate, v_src.tax_amount,
    v_src.additional_charges, v_src.grand_total, 0.00, 0.00,
    v_src.custom_fields_data, v_src.notes, v_src.terms_and_conditions, auth.uid()
  )
  RETURNING * INTO v_new;

  INSERT INTO public.invoice_items (
    tenant_id, invoice_id, sort_order, description, rate, quantity, is_taxable, amount, remarks, metadata
  )
  SELECT
    v_src.tenant_id, v_new.id, sort_order, description, rate, quantity, is_taxable, amount, remarks, metadata
  FROM public.invoice_items
  WHERE invoice_id = v_src.id
  ORDER BY sort_order ASC;

  INSERT INTO public.audit_logs (tenant_id, actor_id, entity_type, entity_id, action, summary)
  VALUES (v_src.tenant_id, auth.uid(), 'invoice', v_new.id, 'duplicated', 'Duplicated ' || v_src.invoice_number || ' as draft ' || v_new.invoice_number);

  RETURN v_new;
END;
$$;

-- ============================================================================
-- 007_security_hardening_and_indexes.sql
-- Idempotent composite tenant-scoped foreign keys, missing indexes, function privilege hardening, and edge-case fixes

-- 1. Helper to add a constraint only if it does not already exist
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_financial_years_tenant_id' AND conrelid = 'public.financial_years'::regclass) THEN
    ALTER TABLE public.financial_years ADD CONSTRAINT uq_financial_years_tenant_id UNIQUE (tenant_id, id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_customers_tenant_id' AND conrelid = 'public.customers'::regclass) THEN
    ALTER TABLE public.customers ADD CONSTRAINT uq_customers_tenant_id UNIQUE (tenant_id, id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_invoice_templates_tenant_id' AND conrelid = 'public.invoice_templates'::regclass) THEN
    ALTER TABLE public.invoice_templates ADD CONSTRAINT uq_invoice_templates_tenant_id UNIQUE (tenant_id, id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_invoices_tenant_id' AND conrelid = 'public.invoices'::regclass) THEN
    ALTER TABLE public.invoices ADD CONSTRAINT uq_invoices_tenant_id UNIQUE (tenant_id, id);
  END IF;

  -- 2. Tenant-consistent composite foreign keys
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_invoices_tenant_fy' AND conrelid = 'public.invoices'::regclass) THEN
    ALTER TABLE public.invoices
      ADD CONSTRAINT fk_invoices_tenant_fy FOREIGN KEY (tenant_id, financial_year_id)
      REFERENCES public.financial_years(tenant_id, id) ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_invoices_tenant_customer' AND conrelid = 'public.invoices'::regclass) THEN
    ALTER TABLE public.invoices
      ADD CONSTRAINT fk_invoices_tenant_customer FOREIGN KEY (tenant_id, customer_id)
      REFERENCES public.customers(tenant_id, id) ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_invoice_items_tenant_invoice' AND conrelid = 'public.invoice_items'::regclass) THEN
    ALTER TABLE public.invoice_items
      ADD CONSTRAINT fk_invoice_items_tenant_invoice FOREIGN KEY (tenant_id, invoice_id)
      REFERENCES public.invoices(tenant_id, id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_payments_tenant_fy' AND conrelid = 'public.payments'::regclass) THEN
    ALTER TABLE public.payments
      ADD CONSTRAINT fk_payments_tenant_fy FOREIGN KEY (tenant_id, financial_year_id)
      REFERENCES public.financial_years(tenant_id, id) ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_payments_tenant_customer' AND conrelid = 'public.payments'::regclass) THEN
    ALTER TABLE public.payments
      ADD CONSTRAINT fk_payments_tenant_customer FOREIGN KEY (tenant_id, customer_id)
      REFERENCES public.customers(tenant_id, id) ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_credit_notes_tenant_fy' AND conrelid = 'public.credit_notes'::regclass) THEN
    ALTER TABLE public.credit_notes
      ADD CONSTRAINT fk_credit_notes_tenant_fy FOREIGN KEY (tenant_id, financial_year_id)
      REFERENCES public.financial_years(tenant_id, id) ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_credit_notes_tenant_customer' AND conrelid = 'public.credit_notes'::regclass) THEN
    ALTER TABLE public.credit_notes
      ADD CONSTRAINT fk_credit_notes_tenant_customer FOREIGN KEY (tenant_id, customer_id)
      REFERENCES public.customers(tenant_id, id) ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_credit_notes_tenant_invoice' AND conrelid = 'public.credit_notes'::regclass) THEN
    ALTER TABLE public.credit_notes
      ADD CONSTRAINT fk_credit_notes_tenant_invoice FOREIGN KEY (tenant_id, invoice_id)
      REFERENCES public.invoices(tenant_id, id) ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_ledger_tenant_fy' AND conrelid = 'public.ledger_entries'::regclass) THEN
    ALTER TABLE public.ledger_entries
      ADD CONSTRAINT fk_ledger_tenant_fy FOREIGN KEY (tenant_id, financial_year_id)
      REFERENCES public.financial_years(tenant_id, id) ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_ledger_tenant_customer' AND conrelid = 'public.ledger_entries'::regclass) THEN
    ALTER TABLE public.ledger_entries
      ADD CONSTRAINT fk_ledger_tenant_customer FOREIGN KEY (tenant_id, customer_id)
      REFERENCES public.customers(tenant_id, id) ON DELETE RESTRICT;
  END IF;
END $$;

-- 3. Additional performance indexes
CREATE INDEX IF NOT EXISTS idx_custom_billing_fields_tenant ON public.custom_billing_fields(tenant_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_service_item_presets_tenant ON public.service_item_presets(tenant_id, template_category);
CREATE INDEX IF NOT EXISTS idx_invoice_templates_tenant ON public.invoice_templates(tenant_id, category);
CREATE INDEX IF NOT EXISTS idx_invoices_template ON public.invoices(template_id);
CREATE INDEX IF NOT EXISTS idx_invoice_items_tenant ON public.invoice_items(tenant_id);
CREATE INDEX IF NOT EXISTS idx_credit_notes_tenant_invoice ON public.credit_notes(tenant_id, invoice_id);
CREATE INDEX IF NOT EXISTS idx_credit_notes_tenant_customer ON public.credit_notes(tenant_id, customer_id);

-- 4. Tighten audit_logs insert policy to staff roles only (idempotent)
DROP POLICY IF EXISTS audit_logs_insert_member ON public.audit_logs;
DROP POLICY IF EXISTS audit_logs_insert_staff ON public.audit_logs;
CREATE POLICY audit_logs_insert_staff ON public.audit_logs
  FOR INSERT WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner','admin','accountant']));

-- 5. Guard get_customer_ledger if financial_year_id does not belong to p_tenant_id
CREATE OR REPLACE FUNCTION public.get_customer_ledger(
  p_tenant_id uuid,
  p_customer_id uuid,
  p_financial_year_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
AS $$
DECLARE
  v_cust public.customers;
  v_fy public.financial_years;
  v_prior_net numeric(14,2);
  v_opening_balance numeric(14,2);
  v_entries jsonb;
  v_total_debit numeric(14,2);
  v_total_credit numeric(14,2);
BEGIN
  IF NOT public.is_tenant_member(p_tenant_id) THEN
    RAISE EXCEPTION 'Access denied';
  END IF;

  SELECT * INTO v_cust FROM public.customers WHERE id = p_customer_id AND tenant_id = p_tenant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Customer not found';
  END IF;

  SELECT * INTO v_fy FROM public.financial_years WHERE id = p_financial_year_id AND tenant_id = p_tenant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Financial year not found';
  END IF;

  SELECT coalesce(sum(le.debit - le.credit), 0)
  INTO v_prior_net
  FROM public.ledger_entries le
  JOIN public.financial_years fy ON fy.id = le.financial_year_id
  WHERE le.tenant_id = p_tenant_id
    AND le.customer_id = p_customer_id
    AND fy.end_date < v_fy.start_date;

  v_opening_balance := round(v_cust.opening_balance + v_prior_net, 2);

  SELECT
    coalesce(jsonb_agg(to_jsonb(le) ORDER BY le.entry_date ASC, le.created_at ASC), '[]'::jsonb),
    coalesce(sum(le.debit), 0),
    coalesce(sum(le.credit), 0)
  INTO v_entries, v_total_debit, v_total_credit
  FROM public.ledger_entries le
  WHERE le.tenant_id = p_tenant_id
    AND le.customer_id = p_customer_id
    AND le.financial_year_id = p_financial_year_id;

  RETURN jsonb_build_object(
    'customer', to_jsonb(v_cust),
    'opening_balance', v_opening_balance,
    'total_billed', v_total_debit,
    'total_received', v_total_credit,
    'closing_balance', round(v_opening_balance + v_total_debit - v_total_credit, 2),
    'entries', v_entries
  );
END;
$$;

-- 6. Revoke anonymous/PUBLIC execution on all RPCs; allow authenticated users only
REVOKE ALL ON FUNCTION public.is_tenant_member(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.has_tenant_role(uuid, text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_tenant_workspace(text, text, text, text, text, date, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_dashboard_summary(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.issue_invoice(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_payment(uuid, uuid, uuid, uuid, date, numeric, text, text, text, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cancel_invoice_with_credit_note(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.duplicate_invoice_as_draft(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_customer_ledger(uuid, uuid, uuid) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.is_tenant_member(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_tenant_role(uuid, text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_tenant_workspace(text, text, text, text, text, date, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_dashboard_summary(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.issue_invoice(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_payment(uuid, uuid, uuid, uuid, date, numeric, text, text, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_invoice_with_credit_note(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.duplicate_invoice_as_draft(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_customer_ledger(uuid, uuid, uuid) TO authenticated;

-- ============================================================================
-- 008_phase2_templates_and_custom_fields.sql
-- Phase 2: Dynamic Invoice Template Designer schema extensions, customer-specific rate presets, and transactional draft RPCs

-- 1. Extend invoice_templates with rich designer config (fields, columns, formulas, header/footer labels)
ALTER TABLE public.invoice_templates
  ADD COLUMN IF NOT EXISTS config jsonb NOT NULL DEFAULT '{}'::jsonb;

-- 2. Extend service_item_presets with optional customer_id for customer-specific rates
ALTER TABLE public.service_item_presets
  ADD COLUMN IF NOT EXISTS customer_id uuid REFERENCES public.customers(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_service_presets_customer ON public.service_item_presets(tenant_id, customer_id);

-- 3. Seed or upgrade rich default configs for the 4 standard school service templates
CREATE OR REPLACE FUNCTION public.seed_default_invoice_templates(p_tenant_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_timetable_cfg jsonb := '{
    "title_en": "CASH MEMO / BILL",
    "title_mr": "à¤•à¥…à¤¶ à¤®à¥‡à¤®à¥‹ / à¤¬à¤¿à¤²",
    "subtitle": "School Timetable Preparation & Academic Scheduling",
    "show_udise": true,
    "show_qr": true,
    "show_bank_details": true,
    "columns": {
      "description_label": "Service / Work Description (à¤•à¤¾à¤®à¤¾à¤šà¤¾ à¤¤à¤ªà¤¶à¥€à¤²)",
      "rate_label": "Rate (â‚¹)",
      "quantity_label": "Qty / Periods",
      "amount_label": "Amount (â‚¹)",
      "show_taxable": true,
      "show_remarks": true
    },
    "fields": [
      { "key": "year_of_timetable", "label": "Year of Timetable", "label_mr": "à¤µà¥‡à¤³à¤¾à¤ªà¤¤à¥à¤°à¤• à¤µà¤°à¥à¤·", "type": "text", "placeholder": "2026-27", "required": false },
      { "key": "starting_class", "label": "Starting Class", "label_mr": "à¤¸à¥à¤°à¥à¤µà¤¾à¤¤à¥€à¤šà¤¾ à¤µà¤°à¥à¤—", "type": "number", "placeholder": "1", "required": false },
      { "key": "ending_class", "label": "Ending Class", "label_mr": "à¤¶à¥‡à¤µà¤Ÿà¤šà¤¾ à¤µà¤°à¥à¤—", "type": "number", "placeholder": "10", "required": false },
      { "key": "total_classes", "label": "Total Number of Classes", "label_mr": "à¤à¤•à¥‚à¤£ à¤µà¤°à¥à¤—", "type": "number", "formula": "ending_class - starting_class + 1", "required": false },
      { "key": "periods_per_class", "label": "Periods Per Class", "label_mr": "à¤¤à¤¾à¤¸à¤¿à¤•à¤¾ à¤ªà¥à¤°à¤¤à¤¿ à¤µà¤°à¥à¤—", "type": "number", "placeholder": "8", "required": false },
      { "key": "extra_periods", "label": "Extra Periods", "label_mr": "à¤…à¤¤à¤¿à¤°à¤¿à¤•à¥à¤¤ à¤¤à¤¾à¤¸à¤¿à¤•à¤¾", "type": "number", "placeholder": "0", "required": false },
      { "key": "total_periods", "label": "Total Periods of School", "label_mr": "à¤¶à¤¾à¤³à¥‡à¤šà¥à¤¯à¤¾ à¤à¤•à¥‚à¤£ à¤¤à¤¾à¤¸à¤¿à¤•à¤¾", "type": "number", "formula": "total_classes * periods_per_class + extra_periods", "required": false }
    ],
    "default_qty_formula": "total_periods",
    "default_items": [
      { "description": "School Master Timetable & Class-wise Timetable Design", "rate": 25, "quantity": 1, "is_taxable": false, "remarks": "Per Period / Class" }
    ]
  }'::jsonb;

  v_exam_cfg jsonb := '{
    "title_en": "EXAMINATION SERVICE BILL",
    "title_mr": "à¤ªà¤°à¥€à¤•à¥à¤·à¤¾ à¤¸à¥‡à¤µà¤¾ à¤¬à¤¿à¤² / à¤•à¥…à¤¶ à¤®à¥‡à¤®à¥‹",
    "subtitle": "NMMS, Scholarship & School Examination Services",
    "show_udise": true,
    "show_qr": true,
    "show_bank_details": true,
    "columns": {
      "description_label": "Examination Service Description",
      "rate_label": "Fee / Rate (â‚¹)",
      "quantity_label": "Students / Qty",
      "amount_label": "Amount (â‚¹)",
      "show_taxable": true,
      "show_remarks": true
    },
    "fields": [
      { "key": "examination_name", "label": "Examination Name", "label_mr": "à¤ªà¤°à¥€à¤•à¥à¤·à¥‡à¤šà¥‡ à¤¨à¤¾à¤µ", "type": "text", "placeholder": "NMMS Examination 2026", "required": false },
      { "key": "examination_year", "label": "Examination Year", "label_mr": "à¤ªà¤°à¥€à¤•à¥à¤·à¤¾ à¤µà¤°à¥à¤·", "type": "text", "placeholder": "2026", "required": false },
      { "key": "examination_category", "label": "Examination Category", "label_mr": "à¤ªà¤°à¥€à¤•à¥à¤·à¤¾ à¤ªà¥à¤°à¤•à¤¾à¤°", "type": "select", "options": ["NMMS", "Scholarship", "Navodaya", "Annual Exam", "Other"], "required": false }
    ],
    "default_qty_formula": "",
    "default_items": [
      { "description": "NMMS Examination 2026 â€” Registration & Processing", "rate": 150, "quantity": 1, "is_taxable": false, "remarks": "" }
    ]
  }'::jsonb;

  v_affiliation_cfg jsonb := '{
    "title_en": "AFFILIATION FEE INVOICE",
    "title_mr": "à¤¸à¤‚à¤²à¤—à¥à¤¨à¤¤à¤¾ à¤¶à¥à¤²à¥à¤• à¤¬à¤¿à¤²",
    "subtitle": "School Affiliation, Renewal & Board Documentation",
    "show_udise": true,
    "show_qr": true,
    "show_bank_details": true,
    "columns": {
      "description_label": "Affiliation / Documentation Item",
      "rate_label": "Fee (â‚¹)",
      "quantity_label": "Qty",
      "amount_label": "Amount (â‚¹)",
      "show_taxable": true,
      "show_remarks": true
    },
    "fields": [
      { "key": "school_name", "label": "School Name (on Certificate)", "label_mr": "à¤¶à¤¾à¤³à¥‡à¤šà¥‡ à¤¨à¤¾à¤µ", "type": "text", "placeholder": "", "required": false },
      { "key": "affiliation_type", "label": "Affiliation Type", "label_mr": "à¤¸à¤‚à¤²à¤—à¥à¤¨à¤¤à¤¾ à¤ªà¥à¤°à¤•à¤¾à¤°", "type": "select", "options": ["New Affiliation", "Renewal", "Extension", "Board NOC", "Other"], "required": false },
      { "key": "academic_year", "label": "Academic Year", "label_mr": "à¤¶à¥ˆà¤•à¥à¤·à¤£à¤¿à¤• à¤µà¤°à¥à¤·", "type": "text", "placeholder": "2026-27", "required": false }
    ],
    "default_qty_formula": "",
    "default_items": [
      { "description": "School Affiliation Fee & Documentation", "rate": 5000, "quantity": 1, "is_taxable": false, "remarks": "" }
    ]
  }'::jsonb;

  v_general_cfg jsonb := '{
    "title_en": "CASH MEMO / SERVICE INVOICE",
    "title_mr": "à¤¸à¥‡à¤µà¤¾ à¤¬à¤¿à¤² / à¤•à¥…à¤¶ à¤®à¥‡à¤®à¥‹",
    "subtitle": "General School & Multiservice Billing",
    "show_udise": true,
    "show_qr": true,
    "show_bank_details": true,
    "columns": {
      "description_label": "Service Description (à¤¸à¥‡à¤µà¥‡à¤šà¤¾ à¤¤à¤ªà¤¶à¥€à¤²)",
      "rate_label": "Price / Rate (â‚¹)",
      "quantity_label": "Quantity",
      "amount_label": "Amount (â‚¹)",
      "show_taxable": true,
      "show_remarks": true
    },
    "fields": [
      { "key": "service_year", "label": "Service Year", "label_mr": "à¤¸à¥‡à¤µà¤¾ à¤µà¤°à¥à¤·", "type": "text", "placeholder": "2026-27", "required": false }
    ],
    "default_qty_formula": "",
    "default_items": [
      { "description": "School Multiservice Support", "rate": 1000, "quantity": 1, "is_taxable": false, "remarks": "" }
    ]
  }'::jsonb;
BEGIN
  IF NOT public.is_tenant_member(p_tenant_id) THEN
    RAISE EXCEPTION 'Access denied';
  END IF;

  INSERT INTO public.invoice_templates (tenant_id, slug, name, category, description, visible_fields, config, is_default)
  VALUES
    (p_tenant_id, 'school-timetable', 'School Timetable Invoice', 'school_timetable',
     'Template for school timetable preparation with class and period fields.',
     '["year_of_timetable","starting_class","ending_class","total_classes","periods_per_class","extra_periods","total_periods"]'::jsonb,
     v_timetable_cfg, true),
    (p_tenant_id, 'school-examination', 'School Examination Invoice', 'school_examination',
     'Template for school examinations such as NMMS, Scholarship, and annual exams.',
     '["examination_name","examination_year","examination_category"]'::jsonb,
     v_exam_cfg, false),
    (p_tenant_id, 'school-affiliation', 'School Affiliation Fee Invoice', 'school_affiliation',
     'Template for school affiliation, renewal, and board documentation fees.',
     '["school_name","affiliation_type","academic_year"]'::jsonb,
     v_affiliation_cfg, false),
    (p_tenant_id, 'general-school-service', 'General School Service Invoice', 'general_service',
     'Flexible cash memo / invoice for general school services.',
     '["service_year"]'::jsonb,
     v_general_cfg, false)
  ON CONFLICT (tenant_id, slug) DO UPDATE
    SET config = CASE
      WHEN public.invoice_templates.config = '{}'::jsonb THEN EXCLUDED.config
      ELSE public.invoice_templates.config
    END;
END;
$$;

-- 4. Duplicate an existing invoice template
CREATE OR REPLACE FUNCTION public.duplicate_invoice_template(p_template_id uuid)
RETURNS public.invoice_templates
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_src public.invoice_templates;
  v_new public.invoice_templates;
  v_slug text;
BEGIN
  SELECT * INTO v_src FROM public.invoice_templates WHERE id = p_template_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Template not found';
  END IF;

  IF NOT public.has_tenant_role(v_src.tenant_id, ARRAY['owner','admin']) THEN
    RAISE EXCEPTION 'Insufficient permissions';
  END IF;

  v_slug := v_src.slug || '-copy-' || substr(gen_random_uuid()::text, 1, 4);

  INSERT INTO public.invoice_templates (
    tenant_id, slug, name, category, description, visible_fields,
    layout_style, color_palette, config, is_default, is_active
  ) VALUES (
    v_src.tenant_id, v_slug, v_src.name || ' (Copy)', v_src.category, v_src.description,
    v_src.visible_fields, v_src.layout_style, v_src.color_palette, v_src.config, false, true
  )
  RETURNING * INTO v_new;

  RETURN v_new;
END;
$$;

-- 5. Set default template atomically
CREATE OR REPLACE FUNCTION public.set_default_invoice_template(p_template_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tpl public.invoice_templates;
BEGIN
  SELECT * INTO v_tpl FROM public.invoice_templates WHERE id = p_template_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Template not found';
  END IF;

  IF NOT public.has_tenant_role(v_tpl.tenant_id, ARRAY['owner','admin']) THEN
    RAISE EXCEPTION 'Insufficient permissions';
  END IF;

  UPDATE public.invoice_templates
  SET is_default = (id = p_template_id)
  WHERE tenant_id = v_tpl.tenant_id;
END;
$$;

-- 6. Transactional Draft Save (Header + Items replaced atomically in one transaction)
CREATE OR REPLACE FUNCTION public.save_invoice_draft(
  p_invoice_id uuid,
  p_tenant_id uuid,
  p_financial_year_id uuid,
  p_customer_id uuid,
  p_template_id uuid,
  p_template_category text,
  p_invoice_date date,
  p_due_date date,
  p_discount_type text,
  p_discount_value numeric,
  p_tax_enabled boolean,
  p_tax_label text,
  p_tax_rate numeric,
  p_additional_charges numeric,
  p_custom_fields_data jsonb,
  p_notes text,
  p_terms_and_conditions text,
  p_items jsonb
)
RETURNS public.invoices
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inv public.invoices;
  v_draft_num text;
  v_subtotal numeric(14,2) := 0;
  v_taxable_base numeric(14,2) := 0;
  v_discount_amt numeric(14,2) := 0;
  v_tax_amt numeric(14,2) := 0;
  v_grand_total numeric(14,2) := 0;
  v_item jsonb;
  v_idx integer := 0;
  v_rate numeric(14,2);
  v_qty numeric(12,2);
  v_amt numeric(14,2);
  v_taxable boolean;
BEGIN
  IF NOT public.has_tenant_role(p_tenant_id, ARRAY['owner','admin','accountant']) THEN
    RAISE EXCEPTION 'Insufficient permissions to save invoice';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'At least one invoice line item is required';
  END IF;

  -- Compute totals from submitted items
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_rate := greatest(0, coalesce((v_item->>'rate')::numeric, 0));
    v_qty := greatest(0.01, coalesce((v_item->>'quantity')::numeric, 1));
    v_amt := round(v_rate * v_qty, 2);
    v_taxable := coalesce((v_item->>'is_taxable')::boolean, false);
    v_subtotal := v_subtotal + v_amt;
    IF v_taxable THEN
      v_taxable_base := v_taxable_base + v_amt;
    END IF;
  END LOOP;

  IF coalesce(p_discount_type, 'flat') = 'percent' THEN
    v_discount_amt := round(v_subtotal * (least(greatest(coalesce(p_discount_value, 0), 0), 100) / 100.0), 2);
  ELSE
    v_discount_amt := least(greatest(coalesce(p_discount_value, 0), 0), v_subtotal);
  END IF;

  v_taxable_base := greatest(0, round(v_taxable_base - (v_discount_amt * (CASE WHEN v_subtotal > 0 THEN v_taxable_base / v_subtotal ELSE 0 END)), 2));

  IF coalesce(p_tax_enabled, false) AND coalesce(p_tax_rate, 0) > 0 THEN
    v_tax_amt := round(v_taxable_base * (p_tax_rate / 100.0), 2);
  ELSE
    v_tax_amt := 0.00;
  END IF;

  v_grand_total := greatest(0, round(v_subtotal - v_discount_amt + v_tax_amt + greatest(0, coalesce(p_additional_charges, 0)), 2));

  IF p_invoice_id IS NULL THEN
    v_draft_num := 'DRAFT-' || to_char(now(), 'YYYYMMDDHH24MISS') || '-' || substr(gen_random_uuid()::text, 1, 4);

    INSERT INTO public.invoices (
      tenant_id, financial_year_id, customer_id, template_id, template_category,
      invoice_number, status, invoice_date, due_date,
      subtotal, discount_type, discount_value, discount_amount,
      taxable_amount, tax_enabled, tax_label, tax_rate, tax_amount,
      additional_charges, grand_total, received_amount, outstanding_amount,
      custom_fields_data, notes, terms_and_conditions, created_by
    ) VALUES (
      p_tenant_id, p_financial_year_id, p_customer_id, p_template_id, coalesce(p_template_category, 'general_service'),
      v_draft_num, 'draft', coalesce(p_invoice_date, CURRENT_DATE), coalesce(p_due_date, CURRENT_DATE + 15),
      v_subtotal, coalesce(p_discount_type, 'flat'), coalesce(p_discount_value, 0), v_discount_amt,
      v_taxable_base, coalesce(p_tax_enabled, false), coalesce(nullif(p_tax_label, ''), 'GST'), coalesce(p_tax_rate, 0), v_tax_amt,
      greatest(0, coalesce(p_additional_charges, 0)), v_grand_total, 0.00, 0.00,
      coalesce(p_custom_fields_data, '{}'::jsonb), coalesce(p_notes, ''), coalesce(p_terms_and_conditions, ''), auth.uid()
    )
    RETURNING * INTO v_inv;
  ELSE
    SELECT * INTO v_inv FROM public.invoices WHERE id = p_invoice_id AND tenant_id = p_tenant_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Draft invoice not found';
    END IF;
    IF v_inv.status <> 'draft' THEN
      RAISE EXCEPTION 'Cannot edit an issued or closed invoice';
    END IF;

    UPDATE public.invoices
    SET
      financial_year_id = p_financial_year_id,
      customer_id = p_customer_id,
      template_id = p_template_id,
      template_category = coalesce(p_template_category, 'general_service'),
      invoice_date = coalesce(p_invoice_date, CURRENT_DATE),
      due_date = coalesce(p_due_date, CURRENT_DATE + 15),
      subtotal = v_subtotal,
      discount_type = coalesce(p_discount_type, 'flat'),
      discount_value = coalesce(p_discount_value, 0),
      discount_amount = v_discount_amt,
      taxable_amount = v_taxable_base,
      tax_enabled = coalesce(p_tax_enabled, false),
      tax_label = coalesce(nullif(p_tax_label, ''), 'GST'),
      tax_rate = coalesce(p_tax_rate, 0),
      tax_amount = v_tax_amt,
      additional_charges = greatest(0, coalesce(p_additional_charges, 0)),
      grand_total = v_grand_total,
      custom_fields_data = coalesce(p_custom_fields_data, '{}'::jsonb),
      notes = coalesce(p_notes, ''),
      terms_and_conditions = coalesce(p_terms_and_conditions, '')
    WHERE id = p_invoice_id
    RETURNING * INTO v_inv;

    DELETE FROM public.invoice_items WHERE invoice_id = p_invoice_id;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_idx := v_idx + 1;
    v_rate := greatest(0, coalesce((v_item->>'rate')::numeric, 0));
    v_qty := greatest(0.01, coalesce((v_item->>'quantity')::numeric, 1));
    v_amt := round(v_rate * v_qty, 2);

    INSERT INTO public.invoice_items (
      tenant_id, invoice_id, sort_order, description, rate, quantity, is_taxable, amount, remarks, metadata
    ) VALUES (
      p_tenant_id,
      v_inv.id,
      v_idx,
      coalesce(nullif(trim(v_item->>'description'), ''), 'Service Item ' || v_idx),
      v_rate,
      v_qty,
      coalesce((v_item->>'is_taxable')::boolean, false),
      v_amt,
      coalesce(v_item->>'remarks', ''),
      coalesce(v_item->'metadata', '{}'::jsonb)
    );
  END LOOP;

  RETURN v_inv;
END;
$$;

-- Restrict new RPCs to authenticated users only
REVOKE ALL ON FUNCTION public.seed_default_invoice_templates(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.duplicate_invoice_template(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.set_default_invoice_template(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.save_invoice_draft(uuid, uuid, uuid, uuid, uuid, text, date, date, text, numeric, boolean, text, numeric, numeric, jsonb, text, text, jsonb) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.seed_default_invoice_templates(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.duplicate_invoice_template(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_default_invoice_template(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_invoice_draft(uuid, uuid, uuid, uuid, uuid, text, date, date, text, numeric, boolean, text, numeric, numeric, jsonb, text, text, jsonb) TO authenticated;

-- ============================================================================
-- 009_fix_terms_newline.sql
-- Replace literal '\n' stored in existing tenant terms_and_conditions with actual newline characters

UPDATE public.tenants
SET terms_and_conditions = replace(terms_and_conditions, '\n', E'\n')
WHERE terms_and_conditions LIKE '%\n%';

UPDATE public.invoices
SET terms_and_conditions = replace(terms_and_conditions, '\n', E'\n')
WHERE status = 'draft' AND terms_and_conditions LIKE '%\n%';

