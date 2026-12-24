-- 011_delete_invoice_rpc.sql
-- Transactional deletion of drafts (staff) or issued/paid/cancelled invoices (owner/admin only)
-- Cleans linked payments, credit notes, and ledger entries atomically while preserving an immutable audit log.

CREATE OR REPLACE FUNCTION public.delete_invoice_or_draft(
  p_invoice_id uuid,
  p_reason text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inv public.invoices;
  v_reason text := coalesce(nullif(trim(p_reason), ''), 'Deleted by administrator');
BEGIN
  SELECT * INTO v_inv FROM public.invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice not found';
  END IF;

  IF v_inv.status = 'draft' THEN
    IF NOT public.has_tenant_role(v_inv.tenant_id, ARRAY['owner','admin','accountant']) THEN
      RAISE EXCEPTION 'Insufficient permissions to delete draft';
    END IF;

    DELETE FROM public.invoices WHERE id = p_invoice_id AND status = 'draft';

    INSERT INTO public.audit_logs (tenant_id, actor_id, entity_type, entity_id, action, summary, before_data)
    VALUES (
      v_inv.tenant_id,
      auth.uid(),
      'invoice',
      v_inv.id,
      'deleted',
      'Deleted draft ' || v_inv.invoice_number,
      to_jsonb(v_inv)
    );

    RETURN jsonb_build_object('deleted', true, 'invoice_number', v_inv.invoice_number, 'status', v_inv.status);
  END IF;

  IF NOT public.has_tenant_role(v_inv.tenant_id, ARRAY['owner','admin']) THEN
    RAISE EXCEPTION 'Only tenant owner or admin can delete an issued or paid invoice';
  END IF;

  -- Remove ledger entries linked to this invoice, its payments, and its credit notes
  DELETE FROM public.ledger_entries
  WHERE tenant_id = v_inv.tenant_id
    AND (
      (source_type = 'invoice' AND source_id = p_invoice_id)
      OR (source_type = 'payment' AND source_id IN (
        SELECT id FROM public.payments WHERE invoice_id = p_invoice_id
      ))
      OR (source_type = 'credit_note' AND source_id IN (
        SELECT id FROM public.credit_notes WHERE invoice_id = p_invoice_id
      ))
    );

  DELETE FROM public.credit_notes WHERE invoice_id = p_invoice_id;
  DELETE FROM public.payments WHERE invoice_id = p_invoice_id;
  DELETE FROM public.invoices WHERE id = p_invoice_id;

  INSERT INTO public.audit_logs (tenant_id, actor_id, entity_type, entity_id, action, summary, before_data)
  VALUES (
    v_inv.tenant_id,
    auth.uid(),
    'invoice',
    v_inv.id,
    'deleted',
    'Deleted ' || v_inv.status || ' invoice ' || v_inv.invoice_number || ': ' || v_reason,
    to_jsonb(v_inv)
  );

  RETURN jsonb_build_object('deleted', true, 'invoice_number', v_inv.invoice_number, 'status', v_inv.status);
END;
$$;

REVOKE ALL ON FUNCTION public.delete_invoice_or_draft(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_invoice_or_draft(uuid, text) TO authenticated;
