-- audit_live_db.sql
-- Read-only inspection query to check which Phase 1 objects exist vs are missing in Supabase.
-- Run this in Supabase Dashboard -> SQL Editor (makes zero changes to your database).

WITH expected_tables(name) AS (
  VALUES
    ('tenants'), ('tenant_users'), ('audit_logs'), ('financial_years'),
    ('tenant_counters'), ('customers'), ('custom_billing_fields'),
    ('service_item_presets'), ('invoice_templates'), ('invoices'),
    ('invoice_items'), ('payments'), ('credit_notes'), ('ledger_entries')
),
expected_triggers(name, tbl) AS (
  VALUES
    ('trg_tenants_updated_at', 'tenants'),
    ('trg_tenant_users_updated_at', 'tenant_users'),
    ('trg_financial_years_updated_at', 'financial_years'),
    ('trg_customers_updated_at', 'customers'),
    ('trg_customers_assign_code', 'customers'),
    ('trg_custom_billing_fields_updated_at', 'custom_billing_fields'),
    ('trg_service_item_presets_updated_at', 'service_item_presets'),
    ('trg_invoice_templates_updated_at', 'invoice_templates'),
    ('trg_invoices_updated_at', 'invoices'),
    ('trg_invoice_items_updated_at', 'invoice_items'),
    ('trg_invoices_immutable_guard', 'invoices'),
    ('trg_payments_updated_at', 'payments')
),
expected_functions(name) AS (
  VALUES
    ('set_updated_at'), ('is_tenant_member'), ('has_tenant_role'),
    ('assign_customer_code'), ('guard_issued_invoice_mutation'),
    ('create_tenant_workspace'), ('get_dashboard_summary'),
    ('issue_invoice'), ('record_payment'),
    ('cancel_invoice_with_credit_note'), ('duplicate_invoice_as_draft'),
    ('get_customer_ledger')
)
SELECT
  'table' AS object_type,
  et.name AS object_name,
  CASE WHEN c.relname IS NOT NULL THEN 'EXISTS' ELSE 'MISSING' END AS status
FROM expected_tables et
LEFT JOIN pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
  ON c.relname = et.name AND c.relkind = 'r'

UNION ALL

SELECT
  'trigger' AS object_type,
  etr.name || ' ON ' || etr.tbl AS object_name,
  CASE WHEN t.tgname IS NOT NULL THEN 'EXISTS' ELSE 'MISSING' END AS status
FROM expected_triggers etr
LEFT JOIN pg_trigger t
  JOIN pg_class c ON c.oid = t.tgrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
  ON t.tgname = etr.name AND c.relname = etr.tbl AND NOT t.tgisinternal

UNION ALL

SELECT
  'function' AS object_type,
  ef.name AS object_name,
  CASE WHEN p.proname IS NOT NULL THEN 'EXISTS' ELSE 'MISSING' END AS status
FROM expected_functions ef
LEFT JOIN pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
  ON p.proname = ef.name

ORDER BY object_type, status DESC, object_name;
