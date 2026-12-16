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
