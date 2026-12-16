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
