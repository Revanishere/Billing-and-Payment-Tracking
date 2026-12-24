import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const schemaPath = path.join(rootDir, 'database', 'schema_all.sql');

const sql = fs.readFileSync(schemaPath, 'utf8');

const requiredTables = [
  'tenants',
  'tenant_users',
  'audit_logs',
  'financial_years',
  'tenant_counters',
  'customers',
  'custom_billing_fields',
  'service_item_presets',
  'invoice_templates',
  'invoices',
  'invoice_items',
  'payments',
  'credit_notes',
  'ledger_entries',
  'tenant_backups',
];

const requiredRpcs = [
  'create_tenant_workspace',
  'get_dashboard_summary',
  'issue_invoice',
  'record_payment',
  'cancel_invoice_with_credit_note',
  'duplicate_invoice_as_draft',
  'get_customer_ledger',
  'seed_default_invoice_templates',
  'duplicate_invoice_template',
  'set_default_invoice_template',
  'save_invoice_draft',
  'export_tenant_backup_bundle',
  'create_tenant_cloud_backup',
  'ensure_daily_cloud_backup',
  'restore_tenant_backup',
  'delete_invoice_or_draft',
];

const requiredConstraints = [
  'fk_invoices_tenant_fy',
  'fk_invoices_tenant_customer',
  'fk_invoice_items_tenant_invoice',
  'fk_payments_tenant_fy',
  'fk_payments_tenant_customer',
  'fk_credit_notes_tenant_invoice',
  'fk_ledger_tenant_fy',
  'fk_ledger_tenant_customer',
];

let failed = false;

for (const table of requiredTables) {
  const regex = new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${table}\\b`);
  const rlsRegex = new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY`);
  if (!regex.test(sql)) {
    console.error(`MISSING TABLE: ${table}`);
    failed = true;
  }
  if (!rlsRegex.test(sql)) {
    console.error(`MISSING RLS: ${table}`);
    failed = true;
  }
}

for (const rpc of requiredRpcs) {
  const regex = new RegExp(`CREATE OR REPLACE FUNCTION public\\.${rpc}\\b`);
  const revokeRegex = new RegExp(`REVOKE ALL ON FUNCTION public\\.${rpc}\\(`);
  if (!regex.test(sql)) {
    console.error(`MISSING RPC: ${rpc}`);
    failed = true;
  }
  if (!revokeRegex.test(sql)) {
    console.error(`MISSING PUBLIC REVOKE ON RPC: ${rpc}`);
    failed = true;
  }
}

for (const fk of requiredConstraints) {
  if (!sql.includes(fk)) {
    console.error(`MISSING COMPOSITE TENANT FK: ${fk}`);
    failed = true;
  }
}

// Idempotency checks
for (const m of sql.matchAll(/CREATE TRIGGER (\w+)\s+[\s\S]*?ON public\.(\w+)/g)) {
  const trig = m[1];
  const tbl = m[2];
  if (!sql.includes(`DROP TRIGGER IF EXISTS ${trig} ON public.${tbl};`)) {
    console.error(`NON-IDEMPOTENT TRIGGER: ${trig} on ${tbl}`);
    failed = true;
  }
}

for (const m of sql.matchAll(/CREATE POLICY (\w+) ON public\.(\w+)/g)) {
  const pol = m[1];
  const tbl = m[2];
  if (!sql.includes(`DROP POLICY IF EXISTS ${pol} ON public.${tbl};`)) {
    console.error(`NON-IDEMPOTENT POLICY: ${pol} on ${tbl}`);
    failed = true;
  }
}

if (failed) {
  process.exit(1);
}

console.log(
  `Schema check passed: ${requiredTables.length} RLS-protected tables, ${requiredRpcs.length} hardened RPCs, ${requiredConstraints.length} tenant-scoped composite FKs, and 100% idempotent triggers/policies verified.`
);
