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
