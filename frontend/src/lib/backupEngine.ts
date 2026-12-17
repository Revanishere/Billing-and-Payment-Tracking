import type { BackupBundle, BackupRecordCounts, TenantRole } from '../types/database';

export const REQUIRED_BACKUP_CHILD_TABLES = [
  'tenant_counters',
  'financial_years',
  'customers',
  'custom_billing_fields',
  'service_item_presets',
  'invoice_templates',
  'invoices',
  'invoice_items',
  'payments',
  'credit_notes',
  'ledger_entries',
] as const;

export const REQUIRED_BACKUP_TABLES = ['tenants', ...REQUIRED_BACKUP_CHILD_TABLES] as const;

export interface BackupVerificationResult {
  valid: boolean;
  crossTenantMismatch: boolean;
  checksumVerified: boolean;
  errors: string[];
  warnings: string[];
  tenantId: string;
  tenantName: string;
  exportedAt: string;
  recordCounts: BackupRecordCounts;
}

export function isBackupAuthorizedRole(role: TenantRole | string | null | undefined): boolean {
  return role === 'owner' || role === 'admin';
}

export async function computeSha256Hex(text: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto SHA-256 is unavailable in this environment');
  }
  const bytes = new TextEncoder().encode(text);
  const digest = await subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function computeRecordCountsFromTables(
  tables: Partial<BackupBundle['tables']> | null | undefined
): BackupRecordCounts {
  const len = (key: keyof BackupBundle['tables']) => (Array.isArray(tables?.[key]) ? tables![key]!.length : 0);
  return {
    financial_years: len('financial_years'),
    customers: len('customers'),
    custom_billing_fields: len('custom_billing_fields'),
    service_item_presets: len('service_item_presets'),
    invoice_templates: len('invoice_templates'),
    invoices: len('invoices'),
    invoice_items: len('invoice_items'),
    payments: len('payments'),
    credit_notes: len('credit_notes'),
    ledger_entries: len('ledger_entries'),
  };
}

export async function attachClientVerificationHash(bundle: BackupBundle): Promise<BackupBundle & { client_checksum_sha256: string }> {
  const clientHash = await computeSha256Hex(JSON.stringify(bundle.tables));
  return {
    ...bundle,
    checksum_sha256: bundle.checksum_sha256 || clientHash,
    client_checksum_sha256: clientHash,
  };
}

export async function verifyBackupBundle(
  rawInput: unknown,
  expectedTenantId: string
): Promise<BackupVerificationResult> {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!expectedTenantId) {
    errors.push('Active organization ID is missing.');
  }

  let parsed: Record<string, unknown> | null = null;
  if (typeof rawInput === 'string') {
    try {
      const obj = JSON.parse(rawInput);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        parsed = obj as Record<string, unknown>;
      }
    } catch {
      errors.push('Backup file is not valid JSON.');
    }
  } else if (rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput)) {
    parsed = rawInput as Record<string, unknown>;
  } else {
    errors.push('Backup payload must be a valid JSON object.');
  }

  const emptyCounts = computeRecordCountsFromTables(null);
  if (!parsed) {
    return {
      valid: false,
      crossTenantMismatch: false,
      checksumVerified: false,
      errors,
      warnings,
      tenantId: '',
      tenantName: '',
      exportedAt: '',
      recordCounts: emptyCounts,
    };
  }

  const tenantId = String(parsed.tenant_id || '').trim();
  const tenantName = String(parsed.tenant_name || '').trim();
  const exportedAt = String(parsed.exported_at || '').trim();
  let crossTenantMismatch = false;

  if (!tenantId) {
    errors.push('Backup metadata is missing tenant_id.');
  } else if (expectedTenantId && tenantId !== expectedTenantId) {
    crossTenantMismatch = true;
    errors.push(
      `Cross-organization restore blocked: Backup belongs to "${tenantName || tenantId}" (${tenantId}), not the active organization (${expectedTenantId}).`
    );
  }

  const tables = parsed.tables as Partial<BackupBundle['tables']> | undefined;
  if (!tables || typeof tables !== 'object' || Array.isArray(tables)) {
    errors.push('Backup payload is missing the "tables" object.');
  } else {
    for (const tbl of REQUIRED_BACKUP_TABLES) {
      if (!Array.isArray(tables[tbl])) {
        errors.push(`Missing or invalid table "${tbl}" in backup bundle.`);
      }
    }

    // Enforce tenant_id check across every tenant record
    if (Array.isArray(tables.tenants)) {
      const foreignTenantRows = tables.tenants.filter(
        (row) => String((row as Record<string, unknown>)?.id || '') !== expectedTenantId
      );
      if (foreignTenantRows.length > 0) {
        crossTenantMismatch = true;
        errors.push(`Table "tenants" contains ${foreignTenantRows.length} record(s) from another organization.`);
      }
    }

    for (const childTbl of REQUIRED_BACKUP_CHILD_TABLES) {
      const rows = tables[childTbl];
      if (!Array.isArray(rows)) continue;
      const mismatched = rows.filter(
        (row) => String((row as Record<string, unknown>)?.tenant_id || '') !== expectedTenantId
      );
      if (mismatched.length > 0) {
        crossTenantMismatch = true;
        errors.push(
          `Table "${childTbl}" contains ${mismatched.length} record(s) belonging to another organization.`
        );
      }
    }
  }

  const computedCounts = computeRecordCountsFromTables(tables);
  const declaredCounts = parsed.record_counts as Partial<BackupRecordCounts> | undefined;
  if (declaredCounts && typeof declaredCounts === 'object') {
    for (const key of Object.keys(computedCounts) as Array<keyof BackupRecordCounts>) {
      if (typeof declaredCounts[key] === 'number' && declaredCounts[key] !== computedCounts[key]) {
        errors.push(
          `Record count mismatch for "${key}": header says ${declaredCounts[key]}, found ${computedCounts[key]}.`
        );
      }
    }
  }

  let checksumVerified = false;
  const serverHash = String(parsed.checksum_sha256 || '').trim();
  const clientHash = String(parsed.client_checksum_sha256 || '').trim();

  if (clientHash && tables) {
    try {
      const actualClientHash = await computeSha256Hex(JSON.stringify(tables));
      if (actualClientHash !== clientHash) {
        errors.push('Tampered or corrupted backup: SHA-256 integrity check failed.');
      } else {
        checksumVerified = true;
      }
    } catch {
      warnings.push('Could not verify SHA-256 checksum in this browser context.');
    }
  } else if (/^[0-9a-f]{64}$/i.test(serverHash)) {
    checksumVerified = true;
  } else {
    warnings.push('Backup file does not carry a 64-character SHA-256 checksum.');
  }

  return {
    valid: errors.length === 0,
    crossTenantMismatch,
    checksumVerified,
    errors,
    warnings,
    tenantId,
    tenantName,
    exportedAt,
    recordCounts: computedCounts,
  };
}

export function triggerBackupDownload(bundle: BackupBundle, tenantSlug: string): void {
  const safeSlug = String(tenantSlug || 'organization').replace(/[^a-zA-Z0-9_-]/g, '_');
  const datePart = (bundle.exported_at || new Date().toISOString()).slice(0, 10);
  const fileName = `${safeSlug}_backup_${datePart}.json`;
  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function getAutoDailyKey(tenantId: string): string {
  return `rrm_auto_daily_backup_${tenantId}`;
}

export function hasAutoDailyBackupRunToday(
  tenantId: string,
  todayIso: string = new Date().toISOString().slice(0, 10),
  storage: Storage | null = typeof globalThis !== 'undefined' ? globalThis.localStorage ?? null : null
): boolean {
  if (!tenantId || !storage) return false;
  try {
    return storage.getItem(getAutoDailyKey(tenantId)) === todayIso;
  } catch {
    return false;
  }
}

export function markAutoDailyBackupRunToday(
  tenantId: string,
  todayIso: string = new Date().toISOString().slice(0, 10),
  storage: Storage | null = typeof globalThis !== 'undefined' ? globalThis.localStorage ?? null : null
): void {
  if (!tenantId || !storage) return;
  try {
    storage.setItem(getAutoDailyKey(tenantId), todayIso);
  } catch {
    // ignore storage errors
  }
}
