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
    "title_mr": "कॅश मेमो / बिल",
    "subtitle": "School Timetable Preparation & Academic Scheduling",
    "show_udise": true,
    "show_qr": true,
    "show_bank_details": true,
    "columns": {
      "description_label": "Service / Work Description (कामाचा तपशील)",
      "rate_label": "Rate (₹)",
      "quantity_label": "Qty / Periods",
      "amount_label": "Amount (₹)",
      "show_taxable": true,
      "show_remarks": true
    },
    "fields": [
      { "key": "year_of_timetable", "label": "Year of Timetable", "label_mr": "वेळापत्रक वर्ष", "type": "text", "placeholder": "2026-27", "required": false },
      { "key": "starting_class", "label": "Starting Class", "label_mr": "सुरुवातीचा वर्ग", "type": "number", "placeholder": "1", "required": false },
      { "key": "ending_class", "label": "Ending Class", "label_mr": "शेवटचा वर्ग", "type": "number", "placeholder": "10", "required": false },
      { "key": "total_classes", "label": "Total Number of Classes", "label_mr": "एकूण वर्ग", "type": "number", "formula": "ending_class - starting_class + 1", "required": false },
      { "key": "periods_per_class", "label": "Periods Per Class", "label_mr": "तासिका प्रति वर्ग", "type": "number", "placeholder": "8", "required": false },
      { "key": "extra_periods", "label": "Extra Periods", "label_mr": "अतिरिक्त तासिका", "type": "number", "placeholder": "0", "required": false },
      { "key": "total_periods", "label": "Total Periods of School", "label_mr": "शाळेच्या एकूण तासिका", "type": "number", "formula": "total_classes * periods_per_class + extra_periods", "required": false }
    ],
    "default_qty_formula": "total_periods",
    "default_items": [
      { "description": "School Master Timetable & Class-wise Timetable Design", "rate": 25, "quantity": 1, "is_taxable": false, "remarks": "Per Period / Class" }
    ]
  }'::jsonb;

  v_exam_cfg jsonb := '{
    "title_en": "EXAMINATION SERVICE BILL",
    "title_mr": "परीक्षा सेवा बिल / कॅश मेमो",
    "subtitle": "NMMS, Scholarship & School Examination Services",
    "show_udise": true,
    "show_qr": true,
    "show_bank_details": true,
    "columns": {
      "description_label": "Examination Service Description",
      "rate_label": "Fee / Rate (₹)",
      "quantity_label": "Students / Qty",
      "amount_label": "Amount (₹)",
      "show_taxable": true,
      "show_remarks": true
    },
    "fields": [
      { "key": "examination_name", "label": "Examination Name", "label_mr": "परीक्षेचे नाव", "type": "text", "placeholder": "NMMS Examination 2026", "required": false },
      { "key": "examination_year", "label": "Examination Year", "label_mr": "परीक्षा वर्ष", "type": "text", "placeholder": "2026", "required": false },
      { "key": "examination_category", "label": "Examination Category", "label_mr": "परीक्षा प्रकार", "type": "select", "options": ["NMMS", "Scholarship", "Navodaya", "Annual Exam", "Other"], "required": false }
    ],
    "default_qty_formula": "",
    "default_items": [
      { "description": "NMMS Examination 2026 — Registration & Processing", "rate": 150, "quantity": 1, "is_taxable": false, "remarks": "" }
    ]
  }'::jsonb;

  v_affiliation_cfg jsonb := '{
    "title_en": "AFFILIATION FEE INVOICE",
    "title_mr": "संलग्नता शुल्क बिल",
    "subtitle": "School Affiliation, Renewal & Board Documentation",
    "show_udise": true,
    "show_qr": true,
    "show_bank_details": true,
    "columns": {
      "description_label": "Affiliation / Documentation Item",
      "rate_label": "Fee (₹)",
      "quantity_label": "Qty",
      "amount_label": "Amount (₹)",
      "show_taxable": true,
      "show_remarks": true
    },
    "fields": [
      { "key": "school_name", "label": "School Name (on Certificate)", "label_mr": "शाळेचे नाव", "type": "text", "placeholder": "", "required": false },
      { "key": "affiliation_type", "label": "Affiliation Type", "label_mr": "संलग्नता प्रकार", "type": "select", "options": ["New Affiliation", "Renewal", "Extension", "Board NOC", "Other"], "required": false },
      { "key": "academic_year", "label": "Academic Year", "label_mr": "शैक्षणिक वर्ष", "type": "text", "placeholder": "2026-27", "required": false }
    ],
    "default_qty_formula": "",
    "default_items": [
      { "description": "School Affiliation Fee & Documentation", "rate": 5000, "quantity": 1, "is_taxable": false, "remarks": "" }
    ]
  }'::jsonb;

  v_general_cfg jsonb := '{
    "title_en": "CASH MEMO / SERVICE INVOICE",
    "title_mr": "सेवा बिल / कॅश मेमो",
    "subtitle": "General School & Multiservice Billing",
    "show_udise": true,
    "show_qr": true,
    "show_bank_details": true,
    "columns": {
      "description_label": "Service Description (सेवेचा तपशील)",
      "rate_label": "Price / Rate (₹)",
      "quantity_label": "Quantity",
      "amount_label": "Amount (₹)",
      "show_taxable": true,
      "show_remarks": true
    },
    "fields": [
      { "key": "service_year", "label": "Service Year", "label_mr": "सेवा वर्ष", "type": "text", "placeholder": "2026-27", "required": false }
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
