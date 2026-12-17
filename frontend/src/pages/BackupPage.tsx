import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  CloudUpload,
  Download,
  HardDriveDownload,
  History,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { formatDate } from '../lib/formatters';
import { extractErrorMessage, isMissingRpcError } from '../lib/invoiceSaveHelpers';
import {
  attachClientVerificationHash,
  computeRecordCountsFromTables,
  computeSha256Hex,
  hasAutoDailyBackupRunToday,
  isBackupAuthorizedRole,
  markAutoDailyBackupRunToday,
  triggerBackupDownload,
  verifyBackupBundle,
  type BackupVerificationResult,
} from '../lib/backupEngine';
import { useAuth } from '../contexts/AuthContext';
import type { BackupBundle, TenantBackup } from '../types/database';

export function BackupPage() {
  const { activeTenant, activeRole } = useAuth();
  const isAuthorized = isBackupAuthorizedRole(activeRole);

  const [cloudBackups, setCloudBackups] = useState<TenantBackup[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [candidateBundle, setCandidateBundle] = useState<BackupBundle | null>(null);
  const [candidateSourceLabel, setCandidateSourceLabel] = useState<string>('');
  const [verification, setVerification] = useState<BackupVerificationResult | null>(null);
  const [confirmAck, setConfirmAck] = useState(false);
  const [confirmWord, setConfirmWord] = useState('');

  const todayIso = new Date().toISOString().slice(0, 10);
  const hasTodayAutoBackup =
    cloudBackups.some((b) => b.backup_type === 'auto_daily' && b.backup_date === todayIso) ||
    (activeTenant ? hasAutoDailyBackupRunToday(activeTenant.id, todayIso) : false);

  const loadCloudBackups = useCallback(async () => {
    if (!supabase || !activeTenant || !isAuthorized) return;
    setLoadingHistory(true);
    try {
      const { data, error: qErr } = await supabase
        .from('tenant_backups')
        .select('id, tenant_id, backup_type, backup_date, schema_version, checksum_sha256, size_bytes, record_counts, notes, created_by, created_at')
        .eq('tenant_id', activeTenant.id)
        .order('created_at', { ascending: false })
        .limit(30);

      if (qErr) throw qErr;
      setCloudBackups((data ?? []) as TenantBackup[]);
    } catch (err) {
      const msg = extractErrorMessage(err, '');
      if (msg && !/does not exist|relation/i.test(msg)) {
        setError(msg);
      }
    } finally {
      setLoadingHistory(false);
    }
  }, [activeTenant, isAuthorized]);

  useEffect(() => {
    loadCloudBackups();
  }, [loadCloudBackups]);

  const buildClientFallbackBundle = async (): Promise<BackupBundle> => {
    if (!supabase || !activeTenant) throw new Error('Workspace not initialized');
    const tid = activeTenant.id;
    const [
      tRes, tcRes, fyRes, custRes, cbfRes, sipRes, tplRes, invRes, itemRes, payRes, cnRes, leRes,
    ] = await Promise.all([
      supabase.from('tenants').select('*').eq('id', tid),
      supabase.from('tenant_counters').select('*').eq('tenant_id', tid),
      supabase.from('financial_years').select('*').eq('tenant_id', tid),
      supabase.from('customers').select('*').eq('tenant_id', tid),
      supabase.from('custom_billing_fields').select('*').eq('tenant_id', tid),
      supabase.from('service_item_presets').select('*').eq('tenant_id', tid),
      supabase.from('invoice_templates').select('*').eq('tenant_id', tid),
      supabase.from('invoices').select('*').eq('tenant_id', tid),
      supabase.from('invoice_items').select('*').eq('tenant_id', tid),
      supabase.from('payments').select('*').eq('tenant_id', tid),
      supabase.from('credit_notes').select('*').eq('tenant_id', tid),
      supabase.from('ledger_entries').select('*').eq('tenant_id', tid),
    ]);

    const firstErr = [tRes, tcRes, fyRes, custRes, cbfRes, sipRes, tplRes, invRes, itemRes, payRes, cnRes, leRes].find((r) => r.error)?.error;
    if (firstErr) throw firstErr;

    const tables: BackupBundle['tables'] = {
      tenants: (tRes.data ?? []) as Record<string, unknown>[],
      tenant_counters: (tcRes.data ?? []) as Record<string, unknown>[],
      financial_years: (fyRes.data ?? []) as Record<string, unknown>[],
      customers: (custRes.data ?? []) as Record<string, unknown>[],
      custom_billing_fields: (cbfRes.data ?? []) as Record<string, unknown>[],
      service_item_presets: (sipRes.data ?? []) as Record<string, unknown>[],
      invoice_templates: (tplRes.data ?? []) as Record<string, unknown>[],
      invoices: (invRes.data ?? []) as Record<string, unknown>[],
      invoice_items: (itemRes.data ?? []) as Record<string, unknown>[],
      payments: (payRes.data ?? []) as Record<string, unknown>[],
      credit_notes: (cnRes.data ?? []) as Record<string, unknown>[],
      ledger_entries: (leRes.data ?? []) as Record<string, unknown>[],
    };

    const sha = await computeSha256Hex(JSON.stringify(tables));
    return {
      schema_version: '5.0',
      tenant_id: tid,
      tenant_name: activeTenant.name,
      exported_at: new Date().toISOString(),
      checksum_sha256: sha,
      record_counts: computeRecordCountsFromTables(tables),
      tables,
    };
  };

  const handleManualLocalBackup = async () => {
    if (!supabase || !activeTenant || !isAuthorized) return;
    setError(null);
    setStatusMsg(null);
    setBusyAction('local');
    try {
      let bundle: BackupBundle;
      const { data, error: rpcErr } = await supabase.rpc('export_tenant_backup_bundle', {
        p_tenant_id: activeTenant.id,
      });
      if (rpcErr) {
        if (isMissingRpcError(rpcErr)) {
          bundle = await buildClientFallbackBundle();
        } else {
          throw rpcErr;
        }
      } else {
        bundle = data as BackupBundle;
      }

      const verifiedBundle = await attachClientVerificationHash(bundle);
      triggerBackupDownload(verifiedBundle, activeTenant.slug || activeTenant.name);
      setStatusMsg(
        `Local backup downloaded for "${activeTenant.name}" (${verifiedBundle.record_counts.invoices} invoices, ${verifiedBundle.record_counts.customers} customers).`
      );
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to export local backup'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleCloudBackup = async (backupType: 'manual_cloud' | 'auto_daily') => {
    if (!supabase || !activeTenant || !isAuthorized) return;
    setError(null);
    setStatusMsg(null);
    setBusyAction(backupType);
    try {
      const rpcName = backupType === 'auto_daily' ? 'ensure_daily_cloud_backup' : 'create_tenant_cloud_backup';
      const args =
        backupType === 'auto_daily'
          ? { p_tenant_id: activeTenant.id }
          : { p_tenant_id: activeTenant.id, p_backup_type: 'manual_cloud', p_notes: 'Manual cloud snapshot' };

      const { data, error: rpcErr } = await supabase.rpc(rpcName, args);
      if (rpcErr) throw rpcErr;

      if (backupType === 'auto_daily') {
        markAutoDailyBackupRunToday(activeTenant.id, todayIso);
      }

      const rec = data as TenantBackup;
      setStatusMsg(
        `${backupType === 'auto_daily' ? 'Daily Cloud Backup' : 'Cloud Backup'} saved (${rec.checksum_sha256.slice(0, 12)}...).`
      );
      await loadCloudBackups();
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to create Supabase cloud backup. Ensure migration 010 is applied.'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadCloudBackup = async (backupId: string) => {
    if (!supabase || !activeTenant || !isAuthorized) return;
    setError(null);
    setBusyAction(`dl-${backupId}`);
    try {
      const { data, error: qErr } = await supabase
        .from('tenant_backups')
        .select('payload')
        .eq('id', backupId)
        .eq('tenant_id', activeTenant.id)
        .single();
      if (qErr) throw qErr;
      const verified = await attachClientVerificationHash(data.payload as BackupBundle);
      triggerBackupDownload(verified, activeTenant.slug || activeTenant.name);
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to download cloud backup'));
    } finally {
      setBusyAction(null);
    }
  };

  const inspectCandidateBundle = async (rawPayload: unknown, label: string) => {
    if (!activeTenant) return;
    setError(null);
    setStatusMsg(null);
    setConfirmAck(false);
    setConfirmWord('');
    const result = await verifyBackupBundle(rawPayload, activeTenant.id);
    setVerification(result);
    setCandidateSourceLabel(label);
    if (typeof rawPayload === 'string') {
      try {
        setCandidateBundle(JSON.parse(rawPayload) as BackupBundle);
      } catch {
        setCandidateBundle(null);
      }
    } else if (rawPayload && typeof rawPayload === 'object') {
      setCandidateBundle(rawPayload as BackupBundle);
    } else {
      setCandidateBundle(null);
    }
  };

  const handleSelectCloudForRestore = async (backupId: string, label: string) => {
    if (!supabase || !activeTenant || !isAuthorized) return;
    setBusyAction(`load-${backupId}`);
    try {
      const { data, error: qErr } = await supabase
        .from('tenant_backups')
        .select('payload')
        .eq('id', backupId)
        .eq('tenant_id', activeTenant.id)
        .single();
      if (qErr) throw qErr;
      await inspectCandidateBundle(data.payload, label);
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to load cloud backup for verification'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleUploadLocalFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    await inspectCandidateBundle(text, `Local File: ${file.name}`);
    e.target.value = '';
  };

  const handleExecuteRestore = async () => {
    if (!supabase || !activeTenant || !isAuthorized || !candidateBundle || !verification?.valid) return;
    if (!confirmAck || confirmWord.trim().toUpperCase() !== 'RESTORE') return;

    setError(null);
    setStatusMsg(null);
    setBusyAction('restore');
    try {
      const { data, error: rpcErr } = await supabase.rpc('restore_tenant_backup', {
        p_tenant_id: activeTenant.id,
        p_backup_bundle: candidateBundle,
      });
      if (rpcErr) throw rpcErr;

      const res = data as { safety_backup_id?: string };
      setStatusMsg(
        `Backup restored safely for "${activeTenant.name}". Pre-restore safety snapshot ID: ${res.safety_backup_id || 'created'}.`
      );
      setCandidateBundle(null);
      setVerification(null);
      setConfirmAck(false);
      setConfirmWord('');
      await loadCloudBackups();
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to restore backup'));
    } finally {
      setBusyAction(null);
    }
  };

  if (!isAuthorized) {
    return (
      <div className="card empty-state">
        <Lock size={34} />
        <h3>Admin / Owner Authorization Required</h3>
        <p className="muted">
          फक्त Authorized Owner किंवा Admin लाच Organization Backup आणि Restore चे अधिकार आहेत (Current role: <strong>{activeRole}</strong>).
        </p>
      </div>
    );
  }

  return (
    <div className="stack-lg">
      {/* Security Assurance Card */}
      <div className="card" style={{ background: '#f8fafc', borderColor: '#cbd5e1' }}>
        <div className="card-header" style={{ marginBottom: 8 }}>
          <div>
            <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <ShieldCheck size={20} color="#0f766e" /> Organization Backup &amp; Verified Restore ({activeTenant?.name})
            </h3>
            <p className="muted">
              प्रत्येक Organization चा स्वतंत्र Backup · Cross-Organization Restore Blocked · Pre-Restore Safety Snapshot · SHA-256 Verification
            </p>
          </div>
          <span className={`badge ${hasTodayAutoBackup ? 'badge-success' : 'badge-amber'}`}>
            {hasTodayAutoBackup ? `Auto Daily Backup: Done (${todayIso})` : `Auto Daily Backup: Pending (${todayIso})`}
          </span>
        </div>

        <div className="btn-row">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={handleManualLocalBackup}
            disabled={busyAction !== null}
          >
            <HardDriveDownload size={16} />
            {busyAction === 'local' ? 'Exporting...' : 'Manual Local Backup (.json)'}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => handleCloudBackup('manual_cloud')}
            disabled={busyAction !== null}
          >
            <CloudUpload size={16} />
            {busyAction === 'manual_cloud' ? 'Uploading...' : 'Supabase Cloud Backup'}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => handleCloudBackup('auto_daily')}
            disabled={busyAction !== null}
          >
            <Cloud size={16} />
            {busyAction === 'auto_daily' ? 'Checking...' : 'Run Daily Cloud Backup'}
          </button>
          <button type="button" className="btn btn-secondary" onClick={loadCloudBackups} disabled={loadingHistory}>
            <RefreshCw size={15} className={loadingHistory ? 'spin' : ''} /> Refresh History
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="alert alert-success">
          <CheckCircle2 size={16} /> {statusMsg}
        </div>
      )}
      {error && (
        <div className="alert alert-error">
          <AlertTriangle size={16} /> {error}
        </div>
      )}

      {/* Restore & Verification Panel */}
      <section className="card">
        <div className="card-header">
          <div>
            <h3>Verify &amp; Restore Backup</h3>
            <p className="muted">
              Upload a local `.json` backup or select a Cloud Snapshot below to verify integrity &amp; organization match before restoring.
            </p>
          </div>
          <label className="btn btn-secondary" style={{ cursor: 'pointer' }}>
            <Upload size={15} /> Upload Backup JSON
            <input type="file" accept=".json,application/json" style={{ display: 'none' }} onChange={handleUploadLocalFile} />
          </label>
        </div>

        {verification && (
          <div
            className="card"
            style={{
              background: verification.valid ? '#f0fdf4' : '#fef2f2',
              borderColor: verification.valid ? '#86efac' : '#fca5a5',
              marginTop: 8,
            }}
          >
            <div className="card-header">
              <div>
                <h4>
                  {verification.valid ? '✓ Backup Verified' : '✕ Backup Verification Failed'} — {candidateSourceLabel}
                </h4>
                <p className="muted">
                  Organization in Backup: <strong>{verification.tenantName || 'Unknown'}</strong> ({verification.tenantId || 'No ID'})
                  {verification.exportedAt ? ` · Exported: ${formatDate(verification.exportedAt)}` : ''}
                </p>
              </div>
              <span className={`badge ${verification.checksumVerified ? 'badge-success' : 'badge-amber'}`}>
                {verification.checksumVerified ? 'SHA-256 Verified' : 'Checksum Unverified'}
              </span>
            </div>

            {verification.errors.length > 0 && (
              <ul style={{ margin: '0 0 12px 18px', color: '#991b1b', fontWeight: 600 }}>
                {verification.errors.map((errLine, idx) => (
                  <li key={idx}>{errLine}</li>
                ))}
              </ul>
            )}

            <div className="grid-4" style={{ marginBottom: 12 }}>
              <div className="muted-sm">Customers: <strong>{verification.recordCounts.customers}</strong></div>
              <div className="muted-sm">Invoices: <strong>{verification.recordCounts.invoices}</strong></div>
              <div className="muted-sm">Line Items: <strong>{verification.recordCounts.invoice_items}</strong></div>
              <div className="muted-sm">Payments: <strong>{verification.recordCounts.payments}</strong></div>
              <div className="muted-sm">Ledger Entries: <strong>{verification.recordCounts.ledger_entries}</strong></div>
              <div className="muted-sm">Templates: <strong>{verification.recordCounts.invoice_templates}</strong></div>
              <div className="muted-sm">Financial Years: <strong>{verification.recordCounts.financial_years}</strong></div>
              <div className="muted-sm">Credit Notes: <strong>{verification.recordCounts.credit_notes}</strong></div>
            </div>

            {verification.valid && (
              <div className="stack-md" style={{ borderTop: '1px solid #bbf7d0', paddingTop: 12 }}>
                <div className="alert" style={{ background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e' }}>
                  <strong>Safety Guarantee:</strong> Restore करण्यापूर्वी सध्याच्या डेटाचा Automatic <code>Pre-Restore Safety Backup</code> Supabase मध्ये तयार केला जाईल.
                </div>
                <label className="checkbox-row">
                  <input type="checkbox" checked={confirmAck} onChange={(e) => setConfirmAck(e.target.checked)} />
                  <span>
                    I confirm restoring this verified snapshot into <strong>{activeTenant?.name}</strong>.
                  </span>
                </label>
                <div className="btn-row">
                  <input
                    type="text"
                    placeholder="Type RESTORE to confirm"
                    value={confirmWord}
                    onChange={(e) => setConfirmWord(e.target.value)}
                    style={{ maxWidth: 220 }}
                  />
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!confirmAck || confirmWord.trim().toUpperCase() !== 'RESTORE' || busyAction !== null}
                    onClick={handleExecuteRestore}
                  >
                    <RotateCcw size={15} />
                    {busyAction === 'restore' ? 'Restoring Safely...' : 'Confirm & Restore Backup'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      setVerification(null);
                      setCandidateBundle(null);
                      setConfirmAck(false);
                      setConfirmWord('');
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Cloud Backup History */}
      <section className="card">
        <div className="card-header">
          <div>
            <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <History size={18} /> Supabase Cloud Backup History ({cloudBackups.length})
            </h3>
            <p className="muted">Isolated cloud snapshots accessible only to {activeTenant?.name} Owner / Admin</p>
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Created At</th>
                <th>Type</th>
                <th>Records</th>
                <th>Checksum (SHA-256)</th>
                <th>Size</th>
                <th className="num">Actions</th>
              </tr>
            </thead>
            <tbody>
              {cloudBackups.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
                    No cloud backups recorded yet. Click &quot;Supabase Cloud Backup&quot; above to create your first snapshot.
                  </td>
                </tr>
              ) : (
                cloudBackups.map((bk) => (
                  <tr key={bk.id}>
                    <td>{formatDate(bk.created_at)}</td>
                    <td>
                      <span
                        className={`badge ${
                          bk.backup_type === 'pre_restore_safety'
                            ? 'badge-amber'
                            : bk.backup_type === 'auto_daily'
                            ? 'badge-info'
                            : 'badge-success'
                        }`}
                      >
                        {bk.backup_type.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="muted-sm">
                      {bk.record_counts?.customers ?? 0} cust · {bk.record_counts?.invoices ?? 0} inv ·{' '}
                      {bk.record_counts?.payments ?? 0} pay
                    </td>
                    <td><code>{bk.checksum_sha256.slice(0, 14)}…</code></td>
                    <td>{Math.max(1, Math.round((bk.size_bytes || 0) / 1024))} KB</td>
                    <td className="num">
                      <div className="btn-row" style={{ justifyContent: 'flex-end' }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => handleDownloadCloudBackup(bk.id)}
                          disabled={busyAction !== null}
                        >
                          <Download size={13} /> Download
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() =>
                            handleSelectCloudForRestore(bk.id, `Cloud Snapshot (${formatDate(bk.created_at)})`)
                          }
                          disabled={busyAction !== null}
                        >
                          <ShieldCheck size={13} /> Verify &amp; Restore
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
