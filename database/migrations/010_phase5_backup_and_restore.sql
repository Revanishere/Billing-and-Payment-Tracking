-- 010_phase5_backup_and_restore.sql
-- Phase 5: Tenant-Isolated Cloud Backups, Daily Auto Backup, Pre-Restore Safety Snapshot & Atomic Verified Restore

-- 1. Tenant Backups Metadata & Snapshot Table (strictly isolated per tenant)
CREATE TABLE IF NOT EXISTS public.tenant_backups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  backup_type text NOT NULL CHECK (backup_type IN ('manual_cloud', 'auto_daily', 'pre_restore_safety')),
  backup_date date NOT NULL DEFAULT CURRENT_DATE,
  schema_version text NOT NULL DEFAULT '5.0',
  checksum_sha256 text NOT NULL,
  size_bytes integer NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  record_counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  payload jsonb NOT NULL,
  notes text DEFAULT '',
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tenant_backups_tenant_created
  ON public.tenant_backups(tenant_id, created_at DESC);

-- Ensure at most one automatic daily backup per tenant per calendar date
CREATE UNIQUE INDEX IF NOT EXISTS uq_tenant_backups_auto_daily
  ON public.tenant_backups(tenant_id, backup_date)
  WHERE backup_type = 'auto_daily';

ALTER TABLE public.tenant_backups ENABLE ROW LEVEL SECURITY;

-- Strict Admin/Owner-only RLS (Accountants & Viewers cannot read, create, or delete backups)
DROP POLICY IF EXISTS tenant_backups_select_admin ON public.tenant_backups;
CREATE POLICY tenant_backups_select_admin ON public.tenant_backups
  FOR SELECT USING (public.has_tenant_role(tenant_id, ARRAY['owner','admin']));

DROP POLICY IF EXISTS tenant_backups_insert_admin ON public.tenant_backups;
CREATE POLICY tenant_backups_insert_admin ON public.tenant_backups
  FOR INSERT WITH CHECK (public.has_tenant_role(tenant_id, ARRAY['owner','admin']));

DROP POLICY IF EXISTS tenant_backups_delete_admin ON public.tenant_backups;
CREATE POLICY tenant_backups_delete_admin ON public.tenant_backups
  FOR DELETE USING (public.has_tenant_role(tenant_id, ARRAY['owner','admin']));

-- 2. Private Storage Bucket for optional tenant backup files (restricted to tenant owner/admin)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'buckets') THEN
    INSERT INTO storage.buckets (id, name, public)
    VALUES ('tenant-backups', 'tenant-backups', false)
    ON CONFLICT (id) DO NOTHING;
  END IF;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'objects') THEN
    DROP POLICY IF EXISTS tenant_backups_storage_select ON storage.objects;
    CREATE POLICY tenant_backups_storage_select ON storage.objects
      FOR SELECT USING (
        bucket_id = 'tenant-backups'
        AND (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND public.has_tenant_role(((storage.foldername(name))[1])::uuid, ARRAY['owner','admin'])
      );

    DROP POLICY IF EXISTS tenant_backups_storage_insert ON storage.objects;
    CREATE POLICY tenant_backups_storage_insert ON storage.objects
      FOR INSERT WITH CHECK (
        bucket_id = 'tenant-backups'
        AND (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND public.has_tenant_role(((storage.foldername(name))[1])::uuid, ARRAY['owner','admin'])
      );

    DROP POLICY IF EXISTS tenant_backups_storage_delete ON storage.objects;
    CREATE POLICY tenant_backups_storage_delete ON storage.objects
      FOR DELETE USING (
        bucket_id = 'tenant-backups'
        AND (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND public.has_tenant_role(((storage.foldername(name))[1])::uuid, ARRAY['owner','admin'])
      );
  END IF;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

-- 3. RPC: Export Full Tenant-Isolated Backup Bundle (All billing & config tables)
CREATE OR REPLACE FUNCTION public.export_tenant_backup_bundle(p_tenant_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tenant public.tenants;
  v_tables jsonb;
  v_counts jsonb;
BEGIN
  IF NOT public.has_tenant_role(p_tenant_id, ARRAY['owner','admin']) THEN
    RAISE EXCEPTION 'Only Owner or Admin can export organization backups';
  END IF;

  SELECT * INTO v_tenant FROM public.tenants WHERE id = p_tenant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Organization not found';
  END IF;

  v_tables := jsonb_build_object(
    'tenants', coalesce((SELECT jsonb_agg(to_jsonb(t)) FROM public.tenants t WHERE t.id = p_tenant_id), '[]'::jsonb),
    'tenant_counters', coalesce((SELECT jsonb_agg(to_jsonb(tc)) FROM public.tenant_counters tc WHERE tc.tenant_id = p_tenant_id), '[]'::jsonb),
    'financial_years', coalesce((SELECT jsonb_agg(to_jsonb(fy) ORDER BY fy.start_date) FROM public.financial_years fy WHERE fy.tenant_id = p_tenant_id), '[]'::jsonb),
    'customers', coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.customer_code) FROM public.customers c WHERE c.tenant_id = p_tenant_id), '[]'::jsonb),
    'custom_billing_fields', coalesce((SELECT jsonb_agg(to_jsonb(cbf) ORDER BY cbf.sort_order) FROM public.custom_billing_fields cbf WHERE cbf.tenant_id = p_tenant_id), '[]'::jsonb),
    'service_item_presets', coalesce((SELECT jsonb_agg(to_jsonb(sip) ORDER BY sip.created_at) FROM public.service_item_presets sip WHERE sip.tenant_id = p_tenant_id), '[]'::jsonb),
    'invoice_templates', coalesce((SELECT jsonb_agg(to_jsonb(it) ORDER BY it.created_at) FROM public.invoice_templates it WHERE it.tenant_id = p_tenant_id), '[]'::jsonb),
    'invoices', coalesce((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.created_at) FROM public.invoices i WHERE i.tenant_id = p_tenant_id), '[]'::jsonb),
    'invoice_items', coalesce((SELECT jsonb_agg(to_jsonb(ii) ORDER BY ii.invoice_id, ii.sort_order) FROM public.invoice_items ii WHERE ii.tenant_id = p_tenant_id), '[]'::jsonb),
    'payments', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.payment_date, p.created_at) FROM public.payments p WHERE p.tenant_id = p_tenant_id), '[]'::jsonb),
    'credit_notes', coalesce((SELECT jsonb_agg(to_jsonb(cn) ORDER BY cn.issue_date, cn.created_at) FROM public.credit_notes cn WHERE cn.tenant_id = p_tenant_id), '[]'::jsonb),
    'ledger_entries', coalesce((SELECT jsonb_agg(to_jsonb(le) ORDER BY le.entry_date, le.created_at) FROM public.ledger_entries le WHERE le.tenant_id = p_tenant_id), '[]'::jsonb)
  );

  v_counts := jsonb_build_object(
    'financial_years', jsonb_array_length(v_tables->'financial_years'),
    'customers', jsonb_array_length(v_tables->'customers'),
    'custom_billing_fields', jsonb_array_length(v_tables->'custom_billing_fields'),
    'service_item_presets', jsonb_array_length(v_tables->'service_item_presets'),
    'invoice_templates', jsonb_array_length(v_tables->'invoice_templates'),
    'invoices', jsonb_array_length(v_tables->'invoices'),
    'invoice_items', jsonb_array_length(v_tables->'invoice_items'),
    'payments', jsonb_array_length(v_tables->'payments'),
    'credit_notes', jsonb_array_length(v_tables->'credit_notes'),
    'ledger_entries', jsonb_array_length(v_tables->'ledger_entries')
  );

  RETURN jsonb_build_object(
    'schema_version', '5.0',
    'tenant_id', p_tenant_id,
    'tenant_name', v_tenant.name,
    'exported_at', now(),
    'checksum_sha256', encode(sha256(convert_to((v_tables)::text, 'UTF8')), 'hex'),
    'record_counts', v_counts,
    'tables', v_tables
  );
END;
$$;

-- 4. RPC: Create Cloud Backup Snapshot in Supabase
CREATE OR REPLACE FUNCTION public.create_tenant_cloud_backup(
  p_tenant_id uuid,
  p_backup_type text DEFAULT 'manual_cloud',
  p_notes text DEFAULT ''
)
RETURNS public.tenant_backups
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_bundle jsonb;
  v_existing public.tenant_backups;
  v_inserted public.tenant_backups;
  v_type text := coalesce(nullif(trim(p_backup_type), ''), 'manual_cloud');
BEGIN
  IF NOT public.has_tenant_role(p_tenant_id, ARRAY['owner','admin']) THEN
    RAISE EXCEPTION 'Only Owner or Admin can create cloud backups';
  END IF;

  IF v_type NOT IN ('manual_cloud', 'auto_daily', 'pre_restore_safety') THEN
    RAISE EXCEPTION 'Invalid backup type: %', v_type;
  END IF;

  IF v_type = 'auto_daily' THEN
    SELECT * INTO v_existing
    FROM public.tenant_backups
    WHERE tenant_id = p_tenant_id
      AND backup_type = 'auto_daily'
      AND backup_date = CURRENT_DATE
    LIMIT 1;
    IF FOUND THEN
      RETURN v_existing;
    END IF;
  END IF;

  v_bundle := public.export_tenant_backup_bundle(p_tenant_id);

  INSERT INTO public.tenant_backups (
    tenant_id, backup_type, backup_date, schema_version,
    checksum_sha256, size_bytes, record_counts, payload, notes, created_by
  ) VALUES (
    p_tenant_id,
    v_type,
    CURRENT_DATE,
    '5.0',
    v_bundle->>'checksum_sha256',
    octet_length(v_bundle::text),
    v_bundle->'record_counts',
    v_bundle,
    coalesce(p_notes, ''),
    auth.uid()
  )
  RETURNING * INTO v_inserted;

  INSERT INTO public.audit_logs (tenant_id, actor_id, entity_type, entity_id, action, summary)
  VALUES (p_tenant_id, auth.uid(), 'backup', v_inserted.id, 'created', 'Cloud backup created (' || v_type || ')');

  RETURN v_inserted;
END;
$$;

-- 5. RPC: Idempotent Automatic Daily Cloud Backup Trigger
CREATE OR REPLACE FUNCTION public.ensure_daily_cloud_backup(p_tenant_id uuid)
RETURNS public.tenant_backups
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.has_tenant_role(p_tenant_id, ARRAY['owner','admin']) THEN
    RAISE EXCEPTION 'Only Owner or Admin can trigger daily cloud backups';
  END IF;

  RETURN public.create_tenant_cloud_backup(p_tenant_id, 'auto_daily', 'Automatic daily cloud backup');
END;
$$;

-- 6. RPC: Verified Tenant-Isolated Restore (Pre-Restore Safety Backup + Cross-Tenant Block + Atomic Replace)
CREATE OR REPLACE FUNCTION public.restore_tenant_backup(
  p_tenant_id uuid,
  p_backup_bundle jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_bundle_tenant_id uuid;
  v_tables jsonb;
  v_safety public.tenant_backups;
  v_tenant_row jsonb;
  v_tbl text;
  v_bad_count integer;
BEGIN
  IF NOT public.has_tenant_role(p_tenant_id, ARRAY['owner','admin']) THEN
    RAISE EXCEPTION 'Only Owner or Admin can restore organization backups';
  END IF;

  IF p_backup_bundle IS NULL OR jsonb_typeof(p_backup_bundle) <> 'object' THEN
    RAISE EXCEPTION 'Invalid backup payload';
  END IF;

  BEGIN
    v_bundle_tenant_id := (p_backup_bundle->>'tenant_id')::uuid;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'Backup payload missing valid tenant_id';
  END;

  IF v_bundle_tenant_id IS NULL OR v_bundle_tenant_id <> p_tenant_id THEN
    RAISE EXCEPTION 'Cross-organization restore blocked: backup belongs to another organization (%)', v_bundle_tenant_id;
  END IF;

  v_tables := p_backup_bundle->'tables';
  IF v_tables IS NULL OR jsonb_typeof(v_tables) <> 'object' THEN
    RAISE EXCEPTION 'Backup payload missing tables collection';
  END IF;

  -- Verify every child record in every table belongs strictly to p_tenant_id
  FOREACH v_tbl IN ARRAY ARRAY[
    'financial_years', 'tenant_counters', 'customers', 'custom_billing_fields',
    'service_item_presets', 'invoice_templates', 'invoices', 'invoice_items',
    'payments', 'credit_notes', 'ledger_entries'
  ]
  LOOP
    IF v_tables ? v_tbl AND jsonb_typeof(v_tables->v_tbl) = 'array' THEN
      SELECT count(*) INTO v_bad_count
      FROM jsonb_array_elements(v_tables->v_tbl) elem
      WHERE coalesce((elem->>'tenant_id')::uuid, '00000000-0000-0000-0000-000000000000'::uuid) <> p_tenant_id;

      IF v_bad_count > 0 THEN
        RAISE EXCEPTION 'Cross-organization data detected in table % (% mismatched rows). Restore aborted.', v_tbl, v_bad_count;
      END IF;
    END IF;
  END LOOP;

  -- Mandatory Pre-Restore Safety Backup BEFORE modifying existing data
  v_safety := public.create_tenant_cloud_backup(p_tenant_id, 'pre_restore_safety', 'Automatic safety backup before restore');

  -- Bypass issued-invoice lock strictly inside this trusted atomic restore transaction
  PERFORM set_config('app.bypass_invoice_lock', 'true', true);

  -- Delete existing organization data in reverse FK order (strictly scoped to p_tenant_id)
  DELETE FROM public.ledger_entries WHERE tenant_id = p_tenant_id;
  DELETE FROM public.credit_notes WHERE tenant_id = p_tenant_id;
  DELETE FROM public.payments WHERE tenant_id = p_tenant_id;
  DELETE FROM public.invoice_items WHERE tenant_id = p_tenant_id;
  DELETE FROM public.invoices WHERE tenant_id = p_tenant_id;
  DELETE FROM public.service_item_presets WHERE tenant_id = p_tenant_id;
  DELETE FROM public.custom_billing_fields WHERE tenant_id = p_tenant_id;
  DELETE FROM public.invoice_templates WHERE tenant_id = p_tenant_id;
  DELETE FROM public.customers WHERE tenant_id = p_tenant_id;
  DELETE FROM public.financial_years WHERE tenant_id = p_tenant_id;
  DELETE FROM public.tenant_counters WHERE tenant_id = p_tenant_id;

  -- Restore organization branding/config metadata safely if provided
  IF jsonb_typeof(v_tables->'tenants') = 'array' AND jsonb_array_length(v_tables->'tenants') > 0 THEN
    v_tenant_row := (v_tables->'tenants')->0;
    IF (v_tenant_row->>'id')::uuid = p_tenant_id THEN
      UPDATE public.tenants
      SET
        name = coalesce(nullif(trim(v_tenant_row->>'name'), ''), name),
        tagline = coalesce(v_tenant_row->>'tagline', tagline),
        logo_url = v_tenant_row->>'logo_url',
        address = coalesce(v_tenant_row->>'address', address),
        city = coalesce(v_tenant_row->>'city', city),
        state = coalesce(v_tenant_row->>'state', state),
        pincode = coalesce(v_tenant_row->>'pincode', pincode),
        phone = coalesce(v_tenant_row->>'phone', phone),
        email = coalesce(v_tenant_row->>'email', email),
        website = coalesce(v_tenant_row->>'website', website),
        gstin = coalesce(v_tenant_row->>'gstin', gstin),
        brand_primary_color = coalesce(v_tenant_row->>'brand_primary_color', brand_primary_color),
        brand_accent_color = coalesce(v_tenant_row->>'brand_accent_color', brand_accent_color),
        bank_details = coalesce(v_tenant_row->'bank_details', bank_details),
        upi_id = coalesce(v_tenant_row->>'upi_id', upi_id),
        upi_payee_name = coalesce(v_tenant_row->>'upi_payee_name', upi_payee_name),
        payment_instructions = coalesce(v_tenant_row->>'payment_instructions', payment_instructions),
        terms_and_conditions = coalesce(v_tenant_row->>'terms_and_conditions', terms_and_conditions),
        authorized_signatory = coalesce(v_tenant_row->>'authorized_signatory', authorized_signatory),
        tax_config = coalesce(v_tenant_row->'tax_config', tax_config)
      WHERE id = p_tenant_id;
    END IF;
  END IF;

  -- Re-insert parent-to-child in strict FK order, forcing tenant_id = p_tenant_id
  IF jsonb_typeof(v_tables->'tenant_counters') = 'array' AND jsonb_array_length(v_tables->'tenant_counters') > 0 THEN
    INSERT INTO public.tenant_counters (tenant_id, next_customer_seq, next_payment_seq, next_credit_note_seq)
    SELECT p_tenant_id, coalesce(next_customer_seq, 1), coalesce(next_payment_seq, 1), coalesce(next_credit_note_seq, 1)
    FROM jsonb_to_recordset(v_tables->'tenant_counters') AS x(
      next_customer_seq integer, next_payment_seq integer, next_credit_note_seq integer
    )
    LIMIT 1;
  ELSE
    INSERT INTO public.tenant_counters (tenant_id) VALUES (p_tenant_id) ON CONFLICT (tenant_id) DO NOTHING;
  END IF;

  IF jsonb_typeof(v_tables->'financial_years') = 'array' AND jsonb_array_length(v_tables->'financial_years') > 0 THEN
    INSERT INTO public.financial_years (
      id, tenant_id, code, label, start_date, end_date, invoice_prefix, next_invoice_seq, is_active, is_closed, created_at, updated_at
    )
    SELECT
      id, p_tenant_id, code, label, start_date, end_date, coalesce(invoice_prefix, 'INV'),
      greatest(1, coalesce(next_invoice_seq, 1)), coalesce(is_active, false), coalesce(is_closed, false),
      coalesce(created_at, now()), coalesce(updated_at, now())
    FROM jsonb_to_recordset(v_tables->'financial_years') AS x(
      id uuid, code text, label text, start_date date, end_date date, invoice_prefix text,
      next_invoice_seq integer, is_active boolean, is_closed boolean, created_at timestamptz, updated_at timestamptz
    );
  END IF;

  IF jsonb_typeof(v_tables->'customers') = 'array' AND jsonb_array_length(v_tables->'customers') > 0 THEN
    INSERT INTO public.customers (
      id, tenant_id, customer_code, customer_name, school_or_organization, udise_code,
      contact_person, phone, alternate_phone, email, address, city, district, state, pincode,
      gstin, opening_balance, notes, is_active, created_at, updated_at
    )
    SELECT
      id, p_tenant_id, customer_code, customer_name, coalesce(school_or_organization, ''), coalesce(udise_code, ''),
      coalesce(contact_person, ''), coalesce(phone, ''), coalesce(alternate_phone, ''), coalesce(email, ''),
      coalesce(address, ''), coalesce(city, ''), coalesce(district, ''), coalesce(state, 'Maharashtra'), coalesce(pincode, ''),
      coalesce(gstin, ''), coalesce(opening_balance, 0), coalesce(notes, ''), coalesce(is_active, true),
      coalesce(created_at, now()), coalesce(updated_at, now())
    FROM jsonb_to_recordset(v_tables->'customers') AS x(
      id uuid, customer_code text, customer_name text, school_or_organization text, udise_code text,
      contact_person text, phone text, alternate_phone text, email text, address text, city text,
      district text, state text, pincode text, gstin text, opening_balance numeric(14,2),
      notes text, is_active boolean, created_at timestamptz, updated_at timestamptz
    );
  END IF;

  IF jsonb_typeof(v_tables->'invoice_templates') = 'array' AND jsonb_array_length(v_tables->'invoice_templates') > 0 THEN
    INSERT INTO public.invoice_templates (
      id, tenant_id, slug, name, category, description, visible_fields, layout_style, color_palette, config, is_default, is_active, created_at, updated_at
    )
    SELECT
      id, p_tenant_id, slug, name, category, coalesce(description, ''),
      coalesce(visible_fields, '[]'::jsonb), coalesce(layout_style, 'classic_memo'),
      coalesce(color_palette, '{"primary":"#1e3a8a","accent":"#0f766e"}'::jsonb),
      coalesce(config, '{}'::jsonb), coalesce(is_default, false), coalesce(is_active, true),
      coalesce(created_at, now()), coalesce(updated_at, now())
    FROM jsonb_to_recordset(v_tables->'invoice_templates') AS x(
      id uuid, slug text, name text, category text, description text, visible_fields jsonb,
      layout_style text, color_palette jsonb, config jsonb, is_default boolean, is_active boolean,
      created_at timestamptz, updated_at timestamptz
    );
  END IF;

  IF jsonb_typeof(v_tables->'custom_billing_fields') = 'array' AND jsonb_array_length(v_tables->'custom_billing_fields') > 0 THEN
    INSERT INTO public.custom_billing_fields (
      id, tenant_id, field_key, field_label, field_label_mr, field_type, options, template_category, is_required, is_active, sort_order, created_at, updated_at
    )
    SELECT
      id, p_tenant_id, field_key, field_label, coalesce(field_label_mr, ''), coalesce(field_type, 'text'),
      coalesce(options, '[]'::jsonb), coalesce(template_category, 'all'), coalesce(is_required, false),
      coalesce(is_active, true), coalesce(sort_order, 0), coalesce(created_at, now()), coalesce(updated_at, now())
    FROM jsonb_to_recordset(v_tables->'custom_billing_fields') AS x(
      id uuid, field_key text, field_label text, field_label_mr text, field_type text, options jsonb,
      template_category text, is_required boolean, is_active boolean, sort_order integer,
      created_at timestamptz, updated_at timestamptz
    );
  END IF;

  IF jsonb_typeof(v_tables->'service_item_presets') = 'array' AND jsonb_array_length(v_tables->'service_item_presets') > 0 THEN
    INSERT INTO public.service_item_presets (
      id, tenant_id, customer_id, template_category, title, description, default_rate, default_quantity, is_taxable, is_active, created_at, updated_at
    )
    SELECT
      id, p_tenant_id, customer_id, coalesce(template_category, 'general_service'), title, description,
      coalesce(default_rate, 0), greatest(0.01, coalesce(default_quantity, 1)), coalesce(is_taxable, false),
      coalesce(is_active, true), coalesce(created_at, now()), coalesce(updated_at, now())
    FROM jsonb_to_recordset(v_tables->'service_item_presets') AS x(
      id uuid, customer_id uuid, template_category text, title text, description text,
      default_rate numeric(14,2), default_quantity numeric(12,2), is_taxable boolean, is_active boolean,
      created_at timestamptz, updated_at timestamptz
    );
  END IF;

  IF jsonb_typeof(v_tables->'invoices') = 'array' AND jsonb_array_length(v_tables->'invoices') > 0 THEN
    INSERT INTO public.invoices (
      id, tenant_id, financial_year_id, customer_id, template_id, template_category,
      invoice_number, status, invoice_date, due_date, subtotal, discount_type, discount_value,
      discount_amount, taxable_amount, tax_enabled, tax_label, tax_rate, tax_amount,
      additional_charges, grand_total, received_amount, outstanding_amount, custom_fields_data,
      notes, terms_and_conditions, template_snapshot, business_snapshot, customer_snapshot,
      issued_at, cancelled_at, created_at, updated_at
    )
    SELECT
      id, p_tenant_id, financial_year_id, customer_id, template_id, coalesce(template_category, 'general_service'),
      invoice_number, status, invoice_date, due_date, coalesce(subtotal, 0), coalesce(discount_type, 'flat'),
      coalesce(discount_value, 0), coalesce(discount_amount, 0), coalesce(taxable_amount, 0),
      coalesce(tax_enabled, false), coalesce(tax_label, 'GST'), coalesce(tax_rate, 0), coalesce(tax_amount, 0),
      coalesce(additional_charges, 0), coalesce(grand_total, 0), coalesce(received_amount, 0), coalesce(outstanding_amount, 0),
      coalesce(custom_fields_data, '{}'::jsonb), coalesce(notes, ''), coalesce(terms_and_conditions, ''),
      template_snapshot, business_snapshot, customer_snapshot, issued_at, cancelled_at,
      coalesce(created_at, now()), coalesce(updated_at, now())
    FROM jsonb_to_recordset(v_tables->'invoices') AS x(
      id uuid, financial_year_id uuid, customer_id uuid, template_id uuid, template_category text,
      invoice_number text, status text, invoice_date date, due_date date, subtotal numeric(14,2),
      discount_type text, discount_value numeric(14,2), discount_amount numeric(14,2), taxable_amount numeric(14,2),
      tax_enabled boolean, tax_label text, tax_rate numeric(6,2), tax_amount numeric(14,2),
      additional_charges numeric(14,2), grand_total numeric(14,2), received_amount numeric(14,2),
      outstanding_amount numeric(14,2), custom_fields_data jsonb, notes text, terms_and_conditions text,
      template_snapshot jsonb, business_snapshot jsonb, customer_snapshot jsonb,
      issued_at timestamptz, cancelled_at timestamptz, created_at timestamptz, updated_at timestamptz
    );
  END IF;

  IF jsonb_typeof(v_tables->'invoice_items') = 'array' AND jsonb_array_length(v_tables->'invoice_items') > 0 THEN
    INSERT INTO public.invoice_items (
      id, tenant_id, invoice_id, sort_order, description, rate, quantity, is_taxable, amount, remarks, metadata, created_at, updated_at
    )
    SELECT
      id, p_tenant_id, invoice_id, coalesce(sort_order, 0), description, coalesce(rate, 0),
      greatest(0.01, coalesce(quantity, 1)), coalesce(is_taxable, false), coalesce(amount, 0),
      coalesce(remarks, ''), coalesce(metadata, '{}'::jsonb), coalesce(created_at, now()), coalesce(updated_at, now())
    FROM jsonb_to_recordset(v_tables->'invoice_items') AS x(
      id uuid, invoice_id uuid, sort_order integer, description text, rate numeric(14,2),
      quantity numeric(12,2), is_taxable boolean, amount numeric(14,2), remarks text,
      metadata jsonb, created_at timestamptz, updated_at timestamptz
    );
  END IF;

  IF jsonb_typeof(v_tables->'payments') = 'array' AND jsonb_array_length(v_tables->'payments') > 0 THEN
    INSERT INTO public.payments (
      id, tenant_id, financial_year_id, customer_id, invoice_id, payment_number, payment_date,
      amount, payment_method, transaction_reference, remarks, is_advance, created_at, updated_at
    )
    SELECT
      id, p_tenant_id, financial_year_id, customer_id, invoice_id, payment_number, payment_date,
      amount, payment_method, coalesce(transaction_reference, ''), coalesce(remarks, ''),
      coalesce(is_advance, false), coalesce(created_at, now()), coalesce(updated_at, now())
    FROM jsonb_to_recordset(v_tables->'payments') AS x(
      id uuid, financial_year_id uuid, customer_id uuid, invoice_id uuid, payment_number text,
      payment_date date, amount numeric(14,2), payment_method text, transaction_reference text,
      remarks text, is_advance boolean, created_at timestamptz, updated_at timestamptz
    );
  END IF;

  IF jsonb_typeof(v_tables->'credit_notes') = 'array' AND jsonb_array_length(v_tables->'credit_notes') > 0 THEN
    INSERT INTO public.credit_notes (
      id, tenant_id, financial_year_id, customer_id, invoice_id, credit_note_number, issue_date, amount, reason, created_at
    )
    SELECT
      id, p_tenant_id, financial_year_id, customer_id, invoice_id, credit_note_number, issue_date,
      amount, reason, coalesce(created_at, now())
    FROM jsonb_to_recordset(v_tables->'credit_notes') AS x(
      id uuid, financial_year_id uuid, customer_id uuid, invoice_id uuid, credit_note_number text,
      issue_date date, amount numeric(14,2), reason text, created_at timestamptz
    );
  END IF;

  IF jsonb_typeof(v_tables->'ledger_entries') = 'array' AND jsonb_array_length(v_tables->'ledger_entries') > 0 THEN
    INSERT INTO public.ledger_entries (
      id, tenant_id, financial_year_id, customer_id, entry_date, source_type, source_id, reference_number, description, debit, credit, created_at
    )
    SELECT
      id, p_tenant_id, financial_year_id, customer_id, entry_date, source_type, source_id,
      reference_number, description, coalesce(debit, 0), coalesce(credit, 0), coalesce(created_at, now())
    FROM jsonb_to_recordset(v_tables->'ledger_entries') AS x(
      id uuid, financial_year_id uuid, customer_id uuid, entry_date date, source_type text,
      source_id uuid, reference_number text, description text, debit numeric(14,2),
      credit numeric(14,2), created_at timestamptz
    );
  END IF;

  INSERT INTO public.audit_logs (tenant_id, actor_id, entity_type, entity_id, action, summary)
  VALUES (
    p_tenant_id,
    auth.uid(),
    'backup',
    v_safety.id,
    'restored',
    'Restored organization backup safely (pre-restore safety backup: ' || v_safety.id::text || ')'
  );

  RETURN jsonb_build_object(
    'restored', true,
    'tenant_id', p_tenant_id,
    'safety_backup_id', v_safety.id,
    'restored_counts', coalesce(p_backup_bundle->'record_counts', '{}'::jsonb)
  );
END;
$$;

-- Restrict Phase 5 RPCs to authenticated users only
REVOKE ALL ON FUNCTION public.export_tenant_backup_bundle(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_tenant_cloud_backup(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ensure_daily_cloud_backup(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.restore_tenant_backup(uuid, jsonb) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.export_tenant_backup_bundle(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_tenant_cloud_backup(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_daily_cloud_backup(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.restore_tenant_backup(uuid, jsonb) TO authenticated;
