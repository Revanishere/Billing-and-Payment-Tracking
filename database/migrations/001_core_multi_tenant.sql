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
