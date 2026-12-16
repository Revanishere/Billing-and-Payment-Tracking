import { useCallback, useEffect, useState } from 'react';
import {
  IndianRupee,
  Clock,
  CheckCircle2,
  Users,
  FilePlus2,
  UserPlus,
  Settings,
  RefreshCw,
  AlertTriangle,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { formatDate, formatINR } from '../lib/formatters';
import { useAuth } from '../contexts/AuthContext';
import type { AuditLog, Customer, DashboardSummary } from '../types/database';
import type { NavTab } from '../components/AppLayout';

interface DashboardPageProps {
  onNavigate: (tab: NavTab) => void;
}

export function DashboardPage({ onNavigate }: DashboardPageProps) {
  const { activeTenant, activeFinancialYear } = useAuth();
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [recentCustomers, setRecentCustomers] = useState<Customer[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchDashboard = useCallback(async () => {
    if (!supabase || !activeTenant || !activeFinancialYear) return;
    setLoading(true);
    setError(null);
    try {
      const [rpcRes, custRes, auditRes] = await Promise.all([
        supabase.rpc('get_dashboard_summary', {
          p_tenant_id: activeTenant.id,
          p_financial_year_id: activeFinancialYear.id,
        }),
        supabase
          .from('customers')
          .select('*')
          .eq('tenant_id', activeTenant.id)
          .eq('is_active', true)
          .order('created_at', { ascending: false })
          .limit(5),
        supabase
          .from('audit_logs')
          .select('*')
          .eq('tenant_id', activeTenant.id)
          .order('created_at', { ascending: false })
          .limit(6),
      ]);

      if (rpcRes.error) throw rpcRes.error;
      if (custRes.error) throw custRes.error;
      if (auditRes.error) throw auditRes.error;

      setSummary(rpcRes.data as DashboardSummary);
      setRecentCustomers((custRes.data ?? []) as Customer[]);
      setAuditLogs((auditRes.data ?? []) as AuditLog[]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard data');
    } finally {
      setLoading(false);
    }
  }, [activeTenant, activeFinancialYear]);

  useEffect(() => {
    fetchDashboard();
  }, [fetchDashboard]);

  return (
    <div className="stack-lg">
      <div className="page-actions-bar">
        <div>
          <span className="badge badge-info">{activeFinancialYear?.label ?? 'No FY Selected'}</span>
          <p className="muted" style={{ marginTop: 4 }}>
            Live figures from Supabase PostgreSQL · Tenant-isolated ({activeTenant?.name})
          </p>
        </div>
        <div className="btn-row">
          <button type="button" className="btn btn-secondary" onClick={fetchDashboard} disabled={loading}>
            <RefreshCw size={15} className={loading ? 'spin' : ''} /> Refresh
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => onNavigate('customers')}>
            <UserPlus size={15} /> Customers
          </button>
          <button type="button" className="btn btn-primary" onClick={() => onNavigate('create-invoice')}>
            <FilePlus2 size={15} /> Create Invoice
          </button>
        </div>
      </div>

      {error && (
        <div className="alert alert-error">
          <AlertTriangle size={16} /> {error}
        </div>
      )}

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-head">
            <span>Total Billed ({activeFinancialYear?.code})</span>
            <IndianRupee size={18} className="kpi-icon blue" />
          </div>
          <div className="kpi-value">{formatINR(summary?.total_billed ?? 0)}</div>
          <div className="kpi-sub">
            {summary?.issued_count ?? 0} issued · {summary?.draft_count ?? 0} draft(s)
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-head">
            <span>Total Received</span>
            <CheckCircle2 size={18} className="kpi-icon green" />
          </div>
          <div className="kpi-value">{formatINR(summary?.total_received ?? 0)}</div>
          <div className="kpi-sub">Payments recorded in {activeFinancialYear?.label}</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-head">
            <span>Total Outstanding</span>
            <Clock size={18} className="kpi-icon amber" />
          </div>
          <div className="kpi-value">{formatINR(summary?.total_outstanding ?? 0)}</div>
          <div className="kpi-sub">
            {summary?.overdue_count ?? 0} overdue · Opening Bal: {formatINR(summary?.opening_receivables ?? 0)}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-head">
            <span>Active Customers / Schools</span>
            <Users size={18} className="kpi-icon teal" />
          </div>
          <div className="kpi-value">{summary?.customer_count ?? 0}</div>
          <div className="kpi-sub">Synced with cloud customer directory</div>
        </div>
      </div>

      <div className="dashboard-split">
        <section className="card">
          <div className="card-header">
            <div>
              <h3>Recent Customers &amp; Schools</h3>
              <p className="muted">Latest entries in your tenant directory</p>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onNavigate('customers')}>
              View All
            </button>
          </div>

          {recentCustomers.length === 0 ? (
            <div className="empty-state">
              <Users size={28} />
              <p>No customers added yet.</p>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => onNavigate('customers')}>
                <UserPlus size={14} /> Add First Customer
              </button>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Customer / School</th>
                    <th>Phone</th>
                    <th className="num">Opening Bal</th>
                  </tr>
                </thead>
                <tbody>
                  {recentCustomers.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <code>{c.customer_code}</code>
                      </td>
                      <td>
                        <strong>{c.customer_name}</strong>
                        {c.school_or_organization && <div className="muted-sm">{c.school_or_organization}</div>}
                      </td>
                      <td>{c.phone || '—'}</td>
                      <td className="num">{formatINR(c.opening_balance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="card">
          <div className="card-header">
            <div>
              <h3>Recent Audit Trail</h3>
              <p className="muted">Immutable cloud activity log</p>
            </div>
          </div>

          {auditLogs.length === 0 ? (
            <div className="empty-state">
              <FilePlus2 size={28} />
              <p>No activity recorded yet.</p>
            </div>
          ) : (
            <ul className="audit-list">
              {auditLogs.map((log) => (
                <li key={log.id} className="audit-item">
                  <div>
                    <span className="badge badge-neutral">{log.entity_type}</span>{' '}
                    <strong>{log.action}</strong>
                    <div className="muted-sm">{log.summary}</div>
                  </div>
                  <time className="muted-sm">{formatDate(log.created_at)}</time>
                </li>
              ))}
            </ul>
          )}

          <div className="card-footer-hint">
            <Settings size={15} />
            <span>
              Tax is currently{' '}
              <strong>{activeTenant?.tax_config?.enabled ? `Enabled (${activeTenant.tax_config.default_rate}%)` : 'Disabled (Non-GST)'}</strong>.
              Manage in{' '}
              <button type="button" className="link-btn" onClick={() => onNavigate('settings')}>
                Business Settings
              </button>
              .
            </span>
          </div>
        </section>
      </div>
    </div>
  );
}
