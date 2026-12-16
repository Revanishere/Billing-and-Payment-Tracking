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

if (!SUPABASE_URL || !SUPABASE_ANON_KEY || SUPABASE_URL.includes('your-project-ref')) {
  console.error('BLOCKED: frontend/.env is not configured with real VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.');
  console.error('Please follow documentation/SUPABASE_SETUP.md first, then re-run: node backend/test-phase1-live.mjs');
  process.exit(2);
}

const supabasePkgPath = require.resolve('@supabase/supabase-js', {
  paths: [path.join(rootDir, 'frontend')],
});
const { createClient } = require(supabasePkgPath);

const makeClient = () =>
  createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

const results = [];
const record = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name}${detail ? ` — ${detail}` : ''}`);
};

const runId = Date.now();
const emailA = process.env.TEST_USER_A_EMAIL || `phase1.tenantA.${runId}@example.com`;
const emailB = process.env.TEST_USER_B_EMAIL || `phase1.tenantB.${runId}@example.com`;
const password = process.env.TEST_USER_PASSWORD || 'Phase1Test!2026';

const anon = makeClient();
const clientA = makeClient();
const clientB = makeClient();

try {
  // 1. Verify anonymous access returns 0 rows / denied
  const { data: anonCust, error: anonErr } = await anon.from('customers').select('*');
  record(
    'Unauthenticated RLS block (customers)',
    !anonErr && Array.isArray(anonCust) && anonCust.length === 0,
    anonErr ? anonErr.message : `rows=${anonCust?.length}`
  );

  // 2. Sign up / sign in User A
  let authA = await clientA.auth.signUp({ email: emailA, password });
  if (!authA.data.session) {
    authA = await clientA.auth.signInWithPassword({ email: emailA, password });
  }
  if (authA.error || !authA.data.session) {
    record(
      'Supabase Auth (User A)',
      false,
      authA.error?.message || 'Email confirmation is enabled; disable "Confirm email" for automated test accounts or supply TEST_USER_A_EMAIL.'
    );
    process.exit(1);
  }
  record('Supabase Auth (User A)', true, emailA);

  // 3. Create Tenant A workspace
  const { data: wsA, error: wsAErr } = await clientA.rpc('create_tenant_workspace', {
    p_business_name: `RushiRaj Test Tenant A ${runId}`,
    p_phone: '9876543210',
    p_email: emailA,
    p_address: 'Pune, Maharashtra',
    p_fy_code: '2026-27',
    p_fy_start: '2026-04-01',
    p_fy_end: '2027-03-31',
  });
  record('Tenant A workspace creation RPC', !wsAErr && Boolean(wsA?.tenant_id), wsAErr?.message || wsA?.tenant_id);
  const tenantAId = wsA.tenant_id;
  const fyAId = wsA.financial_year_id;

  // 4. Customer creation (with Marathi Unicode + auto code)
  const { data: cust, error: custInsErr } = await clientA
    .from('customers')
    .insert({
      tenant_id: tenantAId,
      customer_code: '',
      customer_name: 'श्री शिवाजी माध्यमिक विद्यालय',
      school_or_organization: 'शिक्षण प्रसारक मंडळ',
      phone: '9822001122',
      city: 'पुणे',
      opening_balance: 1500,
    })
    .select('*')
    .single();
  record(
    'Customer creation + auto CUST code',
    !custInsErr && cust?.customer_code === 'CUST-0001',
    custInsErr?.message || cust?.customer_code
  );

  // 5. Customer edit + search + archive/restore
  const { data: custUpd, error: custUpdErr } = await clientA
    .from('customers')
    .update({ city: 'सातारा' })
    .eq('id', cust.id)
    .select('*')
    .single();
  record('Customer edit', !custUpdErr && custUpd?.city === 'सातारा', custUpdErr?.message || custUpd?.city);

  const { data: searchRes, error: searchErr } = await clientA
    .from('customers')
    .select('*')
    .eq('tenant_id', tenantAId)
    .ilike('customer_name', '%शिवाजी%');
  record('Customer Marathi search', !searchErr && searchRes?.length === 1, searchErr?.message || `found=${searchRes?.length}`);

  const { data: archived, error: archErr } = await clientA
    .from('customers')
    .update({ is_active: false })
    .eq('id', cust.id)
    .select('is_active')
    .single();
  record('Customer archive toggle', !archErr && archived?.is_active === false, archErr?.message || 'archived=true');

  await clientA.from('customers').update({ is_active: true }).eq('id', cust.id);

  // 6. Financial Year creation & Dashboard RPC verification
  const { data: fy2, error: fy2Err } = await clientA
    .from('financial_years')
    .insert({
      tenant_id: tenantAId,
      code: '2027-28',
      label: 'FY 2027-28',
      start_date: '2027-04-01',
      end_date: '2028-03-31',
      invoice_prefix: 'INV',
      is_active: false,
    })
    .select('*')
    .single();
  record('Financial Year creation (2027-28)', !fy2Err && fy2?.code === '2027-28', fy2Err?.message || fy2?.id);

  const { data: dash, error: dashErr } = await clientA.rpc('get_dashboard_summary', {
    p_tenant_id: tenantAId,
    p_financial_year_id: fyAId,
  });
  record(
    'Dashboard RPC matches DB records',
    !dashErr && Number(dash?.customer_count) === 1 && Number(dash?.opening_receivables) === 1500,
    dashErr?.message || JSON.stringify(dash)
  );

  // 7. User B + Tenant B cross-tenant RLS isolation checks
  let authB = await clientB.auth.signUp({ email: emailB, password });
  if (!authB.data.session) {
    authB = await clientB.auth.signInWithPassword({ email: emailB, password });
  }
  if (authB.error || !authB.data.session) {
    record('Supabase Auth (User B)', false, authB.error?.message || 'Session missing');
    process.exit(1);
  }
  record('Supabase Auth (User B)', true, emailB);

  await clientB.rpc('create_tenant_workspace', {
    p_business_name: `Tenant B School ${runId}`,
    p_phone: '9999999999',
    p_email: emailB,
    p_address: 'Nashik',
    p_fy_code: '2026-27',
    p_fy_start: '2026-04-01',
    p_fy_end: '2027-03-31',
  });

  const { data: crossCust } = await clientB.from('customers').select('*').eq('tenant_id', tenantAId);
  record('RLS blocks User B reading Tenant A customers', Array.isArray(crossCust) && crossCust.length === 0, `rows=${crossCust?.length}`);

  const { error: crossInsertErr } = await clientB.from('customers').insert({
    tenant_id: tenantAId,
    customer_code: '',
    customer_name: 'Malicious Insert',
  });
  record('RLS blocks User B inserting into Tenant A', Boolean(crossInsertErr), crossInsertErr?.message || 'UNEXPECTEDLY ALLOWED');

  const { error: crossDashErr } = await clientB.rpc('get_dashboard_summary', {
    p_tenant_id: tenantAId,
    p_financial_year_id: fyAId,
  });
  record('RPC blocks User B reading Tenant A dashboard', Boolean(crossDashErr), crossDashErr?.message || 'UNEXPECTEDLY ALLOWED');
} finally {
  const failed = results.filter((r) => !r.ok);
  console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed.`);
  if (failed.length > 0) process.exit(1);
}
