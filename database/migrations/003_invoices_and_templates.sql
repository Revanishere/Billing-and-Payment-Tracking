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
