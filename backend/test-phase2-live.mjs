import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const envPath = path.join(rootDir, 'frontend', '.env');
const require = createRequire(import.meta.url);

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const out = {};
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf('=');
    if (idx === -1) continue;
    out[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim();
  }
  return out;
}

const fileEnv = loadEnvFile(envPath);
const SUPABASE_URL = process.env.VITE_SUPABASE_URL || fileEnv.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY || fileEnv.VITE_SUPABASE_ANON_KEY;

if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !/^https?:\/\//i.test(SUPABASE_URL)) {
  console.error('BLOCKED: Valid VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY required in frontend/.env.');
  process.exit(2);
}

const supabasePkgPath = require.resolve('@supabase/supabase-js', {
  paths: [path.join(rootDir, 'frontend')],
});
const { createClient } = require(supabasePkgPath);

const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const email = process.env.TEST_USER_A_EMAIL;
const password = process.env.TEST_USER_PASSWORD;

if (!email || !password) {
  console.log('INFO: Set TEST_USER_A_EMAIL and TEST_USER_PASSWORD (a confirmed Supabase user) to run the automated ₹10,000 acceptance test against live DB.');
  process.exit(0);
}

const { data: authData, error: authErr } = await client.auth.signInWithPassword({ email, password });
if (authErr || !authData.session) {
  console.error('FAIL | Auth:', authErr?.message || 'No session');
  process.exit(1);
}

const { data: ws, error: wsErr } = await client.rpc('create_tenant_workspace', {
  p_business_name: `RushiRaj Acceptance ${Date.now()}`,
  p_phone: '9876543210',
  p_email: email,
  p_address: 'Pune',
  p_fy_code: '2026-27',
  p_fy_start: '2026-04-01',
  p_fy_end: '2027-03-31',
});
if (wsErr) throw wsErr;

const tenantId = ws.tenant_id;
const fyId = ws.financial_year_id;

// 1. Create Customer
const { data: cust, error: custErr } = await client
  .from('customers')
  .insert({
    tenant_id: tenantId,
    customer_code: '',
    customer_name: 'Acceptance Test High School',
    phone: '9876543210',
  })
  .select('*')
  .single();
if (custErr) throw custErr;

// 2. Save Draft ₹10,000 Timetable Invoice & verify dashboard stays 0 before issuing
const { data: tpls } = await client
  .from('invoice_templates')
  .select('*')
  .eq('tenant_id', tenantId)
  .eq('category', 'school_timetable');
const tplId = tpls[0].id;

const { data: draft, error: draftErr } = await client.rpc('save_invoice_draft', {
  p_invoice_id: null,
  p_tenant_id: tenantId,
  p_financial_year_id: fyId,
  p_customer_id: cust.id,
  p_template_id: tplId,
  p_template_category: 'school_timetable',
  p_invoice_date: '2026-12-16',
  p_due_date: '2026-12-31',
  p_discount_type: 'flat',
  p_discount_value: 0,
  p_tax_enabled: false,
  p_tax_label: 'GST',
  p_tax_rate: 0,
  p_additional_charges: 0,
  p_custom_fields_data: { starting_class: 1, ending_class: 10, total_classes: 10, periods_per_class: 8, total_periods: 80 },
  p_notes: 'Acceptance test',
  p_terms_and_conditions: '',
  p_items: [{ description: 'School Timetable 2026-27', rate: 125, quantity: 80, is_taxable: false, remarks: '' }],
});
if (draftErr) throw draftErr;

const { data: dashBefore } = await client.rpc('get_dashboard_summary', { p_tenant_id: tenantId, p_financial_year_id: fyId });
if (Number(dashBefore.total_outstanding) !== 0) {
  throw new Error(`Expected 0 outstanding for draft, got ${dashBefore.total_outstanding}`);
}

// 3. Issue Invoice -> verify ₹10,000 outstanding
const { data: issued, error: issueErr } = await client.rpc('issue_invoice', { p_invoice_id: draft.id });
if (issueErr) throw issueErr;
if (Number(issued.outstanding_amount) !== 10000) {
  throw new Error(`Expected 10000 outstanding, got ${issued.outstanding_amount}`);
}

// 4. Record ₹4,000 payment -> verify ₹6,000 outstanding & partial status
await client.rpc('record_payment', {
  p_tenant_id: tenantId,
  p_financial_year_id: fyId,
  p_customer_id: cust.id,
  p_invoice_id: issued.id,
  p_payment_date: '2026-12-16',
  p_amount: 4000,
  p_payment_method: 'upi',
  p_transaction_reference: 'UTR-1001',
  p_remarks: '1st installment',
  p_is_advance: false,
});

const { data: afterP1 } = await client.from('invoices').select('*').eq('id', issued.id).single();
if (afterP1.status !== 'partial' || Number(afterP1.received_amount) !== 4000 || Number(afterP1.outstanding_amount) !== 6000) {
  throw new Error(`Unexpected state after 1st payment: ${JSON.stringify(afterP1)}`);
}

// 5. Record ₹6,000 payment -> verify status = paid & ledger balance = 0
await client.rpc('record_payment', {
  p_tenant_id: tenantId,
  p_financial_year_id: fyId,
  p_customer_id: cust.id,
  p_invoice_id: issued.id,
  p_payment_date: '2026-12-16',
  p_amount: 6000,
  p_payment_method: 'bank_transfer',
  p_transaction_reference: 'NEFT-2002',
  p_remarks: 'Final settlement',
  p_is_advance: false,
});

const { data: afterP2 } = await client.from('invoices').select('*').eq('id', issued.id).single();
const { data: ledger } = await client.rpc('get_customer_ledger', {
  p_tenant_id: tenantId,
  p_customer_id: cust.id,
  p_financial_year_id: fyId,
});

if (afterP2.status !== 'paid' || Number(afterP2.outstanding_amount) !== 0 || Number(ledger.closing_balance) !== 0) {
  throw new Error(`Unexpected state after 2nd payment: status=${afterP2.status}, closing=${ledger.closing_balance}`);
}

console.log(`PASS | Acceptance Test Complete: ${issued.invoice_number} (₹10,000 -> ₹4,000 -> ₹6,000 -> PAID, Ledger Closing = ₹0.00)`);
