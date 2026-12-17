import { useCallback, useEffect, useState } from 'react';
import { Download, Printer, IndianRupee, RefreshCw } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { formatDate, formatINR, roundMoney } from '../lib/formatters';
import { exportLedgerToExcel } from '../lib/exportHelpers';
import { useAuth } from '../contexts/AuthContext';
import { RecordPaymentModal } from '../components/RecordPaymentModal';
import type { Customer, CustomerLedgerResult } from '../types/database';

interface LedgerPageProps {
  initialCustomerId?: string | null;
}

export function LedgerPage({ initialCustomerId }: LedgerPageProps = {}) {
  const { activeTenant, activeFinancialYear, activeRole } = useAuth();
  const canEdit = activeRole === 'owner' || activeRole === 'admin' || activeRole === 'accountant';

  const [customers, setCustomers] = useState<Customer[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(initialCustomerId ?? '');
  const [ledger, setLedger] = useState<CustomerLedgerResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [advanceOpen, setAdvanceOpen] = useState(false);

  useEffect(() => {
    if (initialCustomerId) {
      setSelectedCustomerId(initialCustomerId);
    }
  }, [initialCustomerId]);

  useEffect(() => {
    if (!supabase || !activeTenant) return;
    supabase
      .from('customers')
      .select('*')
      .eq('tenant_id', activeTenant.id)
      .order('customer_name')
      .then(({ data, error: err }) => {
        if (err) {
          setError(err.message);
          return;
        }
        const list = (data ?? []) as Customer[];
        setCustomers(list);
        if (list.length > 0 && !selectedCustomerId) {
          setSelectedCustomerId(list[0].id);
        }
      });
  }, [activeTenant, selectedCustomerId]);

  const loadLedger = useCallback(async () => {
    if (!supabase || !activeTenant || !activeFinancialYear || !selectedCustomerId) {
      setLedger(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const { data, error: rpcErr } = await supabase.rpc('get_customer_ledger', {
        p_tenant_id: activeTenant.id,
        p_customer_id: selectedCustomerId,
        p_financial_year_id: activeFinancialYear.id,
      });
      if (rpcErr) throw rpcErr;
      setLedger(data as CustomerLedgerResult);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load customer ledger');
    } finally {
      setLoading(false);
    }
  }, [activeTenant, activeFinancialYear, selectedCustomerId]);

  useEffect(() => {
    if (initialCustomerId) {
      setSelectedCustomerId(initialCustomerId);
    }
  }, [initialCustomerId]);

  useEffect(() => {
    loadLedger();
  }, [loadLedger]);

  let runningBalance = Number(ledger?.opening_balance ?? 0);

  return (
    <div className="stack-lg">
      <div className="toolbar no-print">
        <div style={{ minWidth: 300, flex: 1 }}>
          <label className="field">
            <span>Select Customer / School Ledger</span>
            <select value={selectedCustomerId} onChange={(e) => setSelectedCustomerId(e.target.value)}>
              <option value="">-- Select Customer --</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.customer_name} ({c.customer_code})
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="btn-row">
          <button type="button" className="btn btn-secondary" onClick={loadLedger} disabled={loading}>
            <RefreshCw size={15} className={loading ? 'spin' : ''} /> Refresh
          </button>
          {canEdit && selectedCustomerId && (
            <button type="button" className="btn btn-secondary" onClick={() => setAdvanceOpen(true)}>
              <IndianRupee size={15} /> Record Advance / On-Account Payment
            </button>
          )}
          {ledger && (
            <>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => exportLedgerToExcel(ledger, activeFinancialYear?.code ?? 'FY')}
              >
                <Download size={15} /> Export Excel
              </button>
              <button type="button" className="btn btn-primary" onClick={() => window.print()}>
                <Printer size={15} /> Print / PDF Statement
              </button>
            </>
          )}
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {ledger && (
        <div className="stack-lg print-ledger-area">
          <div className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-head">
                <span>Opening Balance</span>
              </div>
              <div className="kpi-value">{formatINR(ledger.opening_balance)}</div>
              <div className="kpi-sub">Carried into {activeFinancialYear?.label}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-head">
                <span>Total Billed (Debit)</span>
              </div>
              <div className="kpi-value">{formatINR(ledger.total_billed)}</div>
              <div className="kpi-sub">Issued invoices in {activeFinancialYear?.code}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-head">
                <span>Total Received / Credits</span>
              </div>
              <div className="kpi-value">{formatINR(ledger.total_received)}</div>
              <div className="kpi-sub">Payments &amp; credit notes</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-head">
                <span>Current Outstanding</span>
              </div>
              <div className="kpi-value">{formatINR(ledger.closing_balance)}</div>
              <div className="kpi-sub">{ledger.customer.customer_name}</div>
            </div>
          </div>

          <section className="card">
            <div className="card-header">
              <div>
                <h3>
                  Statement of Account: {ledger.customer.customer_name} ({ledger.customer.customer_code})
                </h3>
                <p className="muted">
                  {activeTenant?.name} · {activeFinancialYear?.label}
                </p>
              </div>
            </div>

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Reference</th>
                    <th>Type</th>
                    <th>Description</th>
                    <th className="num">Debit (₹)</th>
                    <th className="num">Credit (₹)</th>
                    <th className="num">Balance (₹)</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>{activeFinancialYear?.start_date}</td>
                    <td>
                      <code>OPENING</code>
                    </td>
                    <td>OPENING</td>
                    <td>Opening Balance</td>
                    <td className="num">—</td>
                    <td className="num">—</td>
                    <td className="num">
                      <strong>{formatINR(ledger.opening_balance)}</strong>
                    </td>
                  </tr>
                  {ledger.entries.map((entry) => {
                    runningBalance = roundMoney(
                      runningBalance + Number(entry.debit || 0) - Number(entry.credit || 0)
                    );
                    return (
                      <tr key={entry.id}>
                        <td>{formatDate(entry.entry_date)}</td>
                        <td>
                          <code>{entry.reference_number}</code>
                        </td>
                        <td style={{ textTransform: 'uppercase' }}>{entry.source_type.replace('_', ' ')}</td>
                        <td>{entry.description}</td>
                        <td className="num">{entry.debit > 0 ? formatINR(entry.debit) : '—'}</td>
                        <td className="num">{entry.credit > 0 ? formatINR(entry.credit) : '—'}</td>
                        <td className="num">
                          <strong>{formatINR(runningBalance)}</strong>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      <RecordPaymentModal
        open={advanceOpen}
        onClose={() => setAdvanceOpen(false)}
        invoice={null}
        customerId={selectedCustomerId}
        customerName={ledger?.customer.customer_name}
        onSaved={loadLedger}
      />
    </div>
  );
}
