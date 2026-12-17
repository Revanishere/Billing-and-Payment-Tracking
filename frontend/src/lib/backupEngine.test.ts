import { describe, expect, it } from 'vitest';
import {
  attachClientVerificationHash,
  isBackupAuthorizedRole,
  verifyBackupBundle,
} from './backupEngine';
import type { BackupBundle } from '../types/database';

function makeValidBundle(tenantId = 'tenant-A'): BackupBundle {
  const tables: BackupBundle['tables'] = {
    tenants: [{ id: tenantId, name: 'RushiRaj Org A' }],
    tenant_counters: [{ tenant_id: tenantId, next_customer_seq: 2 }],
    financial_years: [{ id: 'fy-1', tenant_id: tenantId, code: '2026-27' }],
    customers: [{ id: 'cust-1', tenant_id: tenantId, customer_code: 'CUST-0001' }],
    custom_billing_fields: [],
    service_item_presets: [],
    invoice_templates: [{ id: 'tpl-1', tenant_id: tenantId, slug: 'school-timetable' }],
    invoices: [{ id: 'inv-1', tenant_id: tenantId, invoice_number: 'INV/2026-27/0001' }],
    invoice_items: [{ id: 'item-1', tenant_id: tenantId, invoice_id: 'inv-1' }],
    payments: [],
    credit_notes: [],
    ledger_entries: [],
  };

  return {
    schema_version: '5.0',
    tenant_id: tenantId,
    tenant_name: 'RushiRaj Org A',
    exported_at: '2026-12-17T09:00:00.000Z',
    checksum_sha256: 'a'.repeat(64),
    record_counts: {
      financial_years: 1,
      customers: 1,
      custom_billing_fields: 0,
      service_item_presets: 0,
      invoice_templates: 1,
      invoices: 1,
      invoice_items: 1,
      payments: 0,
      credit_notes: 0,
      ledger_entries: 0,
    },
    tables,
  };
}

describe('backupEngine security & verification', () => {
  it('authorizes only owner and admin roles for backup/restore operations', () => {
    expect(isBackupAuthorizedRole('owner')).toBe(true);
    expect(isBackupAuthorizedRole('admin')).toBe(true);
    expect(isBackupAuthorizedRole('accountant')).toBe(false);
    expect(isBackupAuthorizedRole('viewer')).toBe(false);
    expect(isBackupAuthorizedRole(null)).toBe(false);
  });

  it('verifies intact same-organization backup bundles with SHA-256 hash', async () => {
    const bundle = await attachClientVerificationHash(makeValidBundle('tenant-A'));
    const res = await verifyBackupBundle(bundle, 'tenant-A');
    expect(res.valid).toBe(true);
    expect(res.crossTenantMismatch).toBe(false);
    expect(res.checksumVerified).toBe(true);
    expect(res.recordCounts.invoices).toBe(1);
  });

  it('blocks restoring a backup belonging to another organization (header or nested rows)', async () => {
    const bundleOther = await attachClientVerificationHash(makeValidBundle('tenant-B'));
    const resHeader = await verifyBackupBundle(bundleOther, 'tenant-A');
    expect(resHeader.valid).toBe(false);
    expect(resHeader.crossTenantMismatch).toBe(true);

    // Even if header tenant_id is forged to tenant-A, mismatched row tenant_id must still fail!
    const forged = makeValidBundle('tenant-A');
    forged.tables.customers.push({ id: 'cust-foreign', tenant_id: 'tenant-B', customer_code: 'CUST-9999' });
    forged.record_counts.customers = 2;
    const forgedWithHash = await attachClientVerificationHash(forged);
    const resRow = await verifyBackupBundle(forgedWithHash, 'tenant-A');
    expect(resRow.valid).toBe(false);
    expect(resRow.crossTenantMismatch).toBe(true);
  });

  it('rejects tampered backup payloads whose content no longer matches SHA-256 hash', async () => {
    const bundle = await attachClientVerificationHash(makeValidBundle('tenant-A'));
    bundle.tables.invoices.push({ id: 'inv-injected', tenant_id: 'tenant-A' });
    const res = await verifyBackupBundle(bundle, 'tenant-A');
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => /SHA-256/i.test(e))).toBe(true);
  });
});
