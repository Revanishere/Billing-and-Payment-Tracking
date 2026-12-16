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
