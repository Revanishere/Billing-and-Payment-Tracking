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
