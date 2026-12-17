import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  IndianRupee,
  Printer,
  RefreshCw,
  Search,
  AlertTriangle,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { formatDate, formatINR, roundMoney } from '../lib/formatters';
import { exportReportSheetsToExcel } from '../lib/exportHelpers';
import { extractErrorMessage } from '../lib/invoiceSaveHelpers';
import {
  buildCustomerLedgerSummary,
  buildOutstandingAgingReport,
  buildPeriodicReport,
  computeReportSummary,
  filterInvoicesForReport,
  type ReportPeriodGranularity,
  type ReportStatusFilter,
} from '../lib/reportsEngine';
import { useAuth } from '../contexts/AuthContext';
import type { Customer, Invoice, LedgerEntry, Payment } from '../types/database';

type ReportTab = 'periodic' | 'invoices' | 'status' | 'ledger' | 'outstanding';

interface ReportsPageProps {
  onOpenCustomerLedger?: (customerId: string) => void;
}

export function ReportsPage({ onOpenCustomerLedger }: ReportsPageProps) {
  const { activeTenant, activeFinancialYear } = useAuth();

  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [ledgerEntries, setLedgerEntries] = useState<LedgerEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [activeReportTab, setActiveReportTab] = useState<ReportTab>('periodic');
  const [granularity, setGranularity] = useState<ReportPeriodGranularity>('monthly');
  const [statusFilter, setStatusFilter] = useState<ReportStatusFilter>('all');
  const [search, setSearch] = useState('');
  const [startDate, setStartDate] = useState(() => activeFinancialYear?.start_date ?? '');
  const [endDate, setEndDate] = useState(() => activeFinancialYear?.end_date ?? '');

  useEffect(() => {
    if (activeFinancialYear) {
      setStartDate(activeFinancialYear.start_date);
      setEndDate(activeFinancialYear.end_date);
    }
  }, [activeFinancialYear]);

  const loadReportsData = useCallback(async () => {
    if (!supabase || !activeTenant || !activeFinancialYear) return;
    setLoading(true);
    setError(null);
    try {
      const [invRes, payRes, custRes, ledgerRes] = await Promise.all([
        supabase
          .from('invoices')
          .select('*, customer:customers(*)')
          .eq('tenant_id', activeTenant.id)
          .eq('financial_year_id', activeFinancialYear.id)
          .order('invoice_date', { ascending: false }),
        supabase
          .from('payments')
          .select('*')
          .eq('tenant_id', activeTenant.id)
          .eq('financial_year_id', activeFinancialYear.id)
          .order('payment_date', { ascending: false }),
        supabase
          .from('customers')
          .select('*')
          .eq('tenant_id', activeTenant.id)
          .eq('is_active', true)
          .order('customer_name'),
        supabase
          .from('ledger_entries')
          .select('*')
          .eq('tenant_id', activeTenant.id)
          .eq('financial_year_id', activeFinancialYear.id)
          .order('entry_date', { ascending: true }),
      ]);

      if (invRes.error) throw invRes.error;
      if (payRes.error) throw payRes.error;
      if (custRes.error) throw custRes.error;
      if (ledgerRes.error) throw ledgerRes.error;

      setInvoices((invRes.data ?? []) as Invoice[]);
      setPayments((payRes.data ?? []) as Payment[]);
      setCustomers((custRes.data ?? []) as Customer[]);
      setLedgerEntries((ledgerRes.data ?? []) as LedgerEntry[]);
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to load financial reports'));
    } finally {
      setLoading(false);
    }
  }, [activeTenant, activeFinancialYear]);

  useEffect(() => {
    loadReportsData();
  }, [loadReportsData]);

  const summary = useMemo(
    () => computeReportSummary(invoices, payments, { startDate, endDate }),
    [invoices, payments, startDate, endDate]
  );

  const periodicRows = useMemo(
    () => buildPeriodicReport(invoices, payments, granularity, { startDate, endDate }),
    [invoices, payments, granularity, startDate, endDate]
  );

  const filteredInvoices = useMemo(
    () =>
      filterInvoicesForReport(invoices, {
        startDate,
        endDate,
        statusFilter: activeReportTab === 'status' && statusFilter === 'all' ? 'paid' : statusFilter,
        search,
      }),
    [invoices, startDate, endDate, statusFilter, search, activeReportTab]
  );

  const customerLedgerRows = useMemo(
    () => buildCustomerLedgerSummary(customers, invoices, ledgerEntries, { startDate, endDate, search }),
    [customers, invoices, ledgerEntries, startDate, endDate, search]
  );

  const outstandingRows = useMemo(
    () => buildOutstandingAgingReport(invoices, { startDate, endDate, search }),
    [invoices, startDate, endDate, search]
  );

  const applyPresetRange = (preset: 'today' | 'month' | 'fy') => {
    const today = new Date().toISOString().slice(0, 10);
    if (preset === 'today') {
      setStartDate(today);
      setEndDate(today);
    } else if (preset === 'month') {
      setStartDate(`${today.slice(0, 7)}-01`);
      setEndDate(today);
    } else if (activeFinancialYear) {
      setStartDate(activeFinancialYear.start_date);
      setEndDate(activeFinancialYear.end_date);
    }
  };

  const handleExportExcel = () => {
    const fyCode = activeFinancialYear?.code ?? 'FY';
    const summaryRows = [
      { Metric: 'Organization', Value: activeTenant?.name ?? '' },
      { Metric: 'Financial Year', Value: activeFinancialYear?.label ?? '' },
      { Metric: 'Date Range', Value: `${startDate || 'All'} to ${endDate || 'All'}` },
      { Metric: 'Total Sales (₹)', Value: summary.totalSales.toFixed(2) },
      { Metric: 'Total Received (₹)', Value: summary.totalReceived.toFixed(2) },
      { Metric: 'Total Outstanding (₹)', Value: summary.totalOutstanding.toFixed(2) },
      { Metric: 'Overdue Amount (₹)', Value: summary.overdueAmount.toFixed(2) },
    ];

    const detailSheets: Array<{ name: string; rows: Array<Record<string, string | number>> }> = [
      { name: 'Summary', rows: summaryRows },
      {
        name: `Periodic_${granularity}`,
        rows: periodicRows.map((r) => ({
          Period: r.periodLabel,
          'Invoices Count': r.invoiceCount,
          'Total Sales (₹)': r.totalSales.toFixed(2),
          'Total Received (₹)': r.totalReceived.toFixed(2),
          'Outstanding (₹)': r.totalOutstanding.toFixed(2),
        })),
      },
      {
        name: 'Invoice_Wise',
        rows: filteredInvoices.map((inv) => ({
          Date: inv.invoice_date,
          'Due Date': inv.due_date,
          'Invoice #': inv.invoice_number,
          Customer: inv.customer?.customer_name ?? '',
          Code: inv.customer?.customer_code ?? '',
          Category: inv.template_category,
          'Grand Total (₹)': Number(inv.grand_total || 0).toFixed(2),
          'Received (₹)': Number(inv.received_amount || 0).toFixed(2),
          'Outstanding (₹)': Number(inv.outstanding_amount || 0).toFixed(2),
          Status: inv.status.toUpperCase(),
        })),
      },
      {
        name: 'Customer_Ledger',
        rows: customerLedgerRows.map((r) => ({
          Code: r.customerCode,
          'Customer / School': r.customerName,
          City: r.city,
          Phone: r.phone,
          Invoices: r.invoiceCount,
          'Opening Bal (₹)': r.openingBalance.toFixed(2),
          'Total Billed (₹)': r.totalBilled.toFixed(2),
          'Total Received (₹)': r.totalReceived.toFixed(2),
          'Closing Balance (₹)': r.closingOutstanding.toFixed(2),
        })),
      },
      {
        name: 'Outstanding_Aging',
        rows: outstandingRows.map((r) => ({
          'Invoice #': r.invoiceNumber,
          'Invoice Date': r.invoiceDate,
          'Due Date': r.dueDate,
          Customer: r.customerName,
          Phone: r.phone,
          'Total (₹)': r.grandTotal.toFixed(2),
          'Received (₹)': r.receivedAmount.toFixed(2),
          'Balance Due (₹)': r.outstandingAmount.toFixed(2),
          'Days Overdue': r.daysOverdue,
          Bucket: r.agingBucket,
        })),
      },
    ];

    exportReportSheetsToExcel({
      fileName: `${activeTenant?.slug || 'billing'}_Reports_${fyCode}.xlsx`,
      sheets: detailSheets,
    });
  };

  return (
    <div className="stack-lg">
      {/* Print-only Report Banner */}
      <div className="print-only-header">
        <h2>{activeTenant?.name} — Financial Reports</h2>
        <p>
          {activeFinancialYear?.label} · Period: {startDate || 'Start'} to {endDate || 'End'} · Printed on{' '}
          {formatDate(new Date().toISOString().slice(0, 10))}
        </p>
      </div>

      {/* Filters & Export Bar */}
      <div className="card no-print">
        <div className="page-actions-bar">
          <div className="btn-row">
            <label className="field-inline">
              <span>From</span>
              <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </label>
            <label className="field-inline">
              <span>To</span>
              <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </label>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => applyPresetRange('today')}>
              Today
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => applyPresetRange('month')}>
              This Month
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => applyPresetRange('fy')}>
              Full FY
            </button>
          </div>

          <div className="btn-row">
            <button type="button" className="btn btn-secondary" onClick={loadReportsData} disabled={loading}>
              <RefreshCw size={15} className={loading ? 'spin' : ''} /> Refresh
            </button>
            <button type="button" className="btn btn-secondary" onClick={handleExportExcel} disabled={loading}>
              <Download size={15} /> Excel (.xlsx)
            </button>
            <button type="button" className="btn btn-primary" onClick={() => window.print()} disabled={loading}>
              <Printer size={15} /> Print / PDF
            </button>
          </div>
        </div>

        <div className="toolbar" style={{ marginTop: 12 }}>
          <div className="search-box">
            <Search size={15} />
            <input
              type="search"
              placeholder="Filter by invoice #, customer name, code, or category..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="btn-row">
            <button
              type="button"
              className={`btn btn-sm ${activeReportTab === 'periodic' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setActiveReportTab('periodic')}
            >
              Daily / Monthly / Yearly
            </button>
            <button
              type="button"
              className={`btn btn-sm ${activeReportTab === 'invoices' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setActiveReportTab('invoices')}
            >
              Invoice-wise
            </button>
            <button
              type="button"
              className={`btn btn-sm ${activeReportTab === 'status' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => {
                setActiveReportTab('status');
                if (statusFilter === 'all') setStatusFilter('paid');
              }}
            >
              Paid / Unpaid / Partial
            </button>
            <button
              type="button"
              className={`btn btn-sm ${activeReportTab === 'ledger' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setActiveReportTab('ledger')}
            >
              Customer-wise Ledger
            </button>
            <button
              type="button"
              className={`btn btn-sm ${activeReportTab === 'outstanding' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setActiveReportTab('outstanding')}
            >
              Outstanding Payment
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="alert alert-error">
          <AlertTriangle size={16} /> {error}
        </div>
      )}

      {/* Dashboard KPI Cards */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-head">
            <span>Total Sales</span>
            <IndianRupee size={18} className="kpi-icon blue" />
          </div>
          <div className="kpi-value">{formatINR(summary.totalSales)}</div>
          <div className="kpi-sub">
            {summary.salesInvoiceCount} issued bills · {summary.draftCount} drafts
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-head">
            <span>Total Received</span>
            <CheckCircle2 size={18} className="kpi-icon green" />
          </div>
          <div className="kpi-value">{formatINR(summary.totalReceived)}</div>
          <div className="kpi-sub">
            {summary.paidCount} paid · {summary.partialCount} partial
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-head">
            <span>Outstanding</span>
            <Clock size={18} className="kpi-icon amber" />
          </div>
          <div className="kpi-value">{formatINR(summary.totalOutstanding)}</div>
          <div className="kpi-sub">
            {summary.unpaidCount} unpaid · {summary.partialCount} partial
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-head">
            <span>Overdue Receivables</span>
            <BarChart3 size={18} className="kpi-icon teal" />
          </div>
          <div className="kpi-value">{formatINR(summary.overdueAmount)}</div>
          <div className="kpi-sub">{summary.overdueCount} invoice(s) past due date</div>
        </div>
      </div>

      {/* Tab 1: Daily / Monthly / Yearly */}
      {activeReportTab === 'periodic' && (
        <section className="card">
          <div className="card-header">
            <div>
              <h3>Period-wise Sales &amp; Collection Report</h3>
              <p className="muted">Grouped summary by Daily, Monthly, or Yearly intervals</p>
            </div>
            <div className="btn-row no-print">
              {(['daily', 'monthly', 'yearly'] as ReportPeriodGranularity[]).map((g) => (
                <button
                  key={g}
                  type="button"
                  className={`btn btn-sm ${granularity === g ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => setGranularity(g)}
                  style={{ textTransform: 'capitalize' }}
                >
                  {g}
                </button>
              ))}
            </div>
          </div>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Period</th>
                  <th className="num">Invoices</th>
                  <th className="num">Total Sales (₹)</th>
                  <th className="num">Total Received (₹)</th>
                  <th className="num">Invoice Outstanding (₹)</th>
                </tr>
              </thead>
              <tbody>
                {periodicRows.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
                      No transactions in selected date range.
                    </td>
                  </tr>
                ) : (
                  <>
                    {periodicRows.map((row) => (
                      <tr key={row.periodKey}>
                        <td><strong>{row.periodLabel}</strong></td>
                        <td className="num">{row.invoiceCount}</td>
                        <td className="num">{formatINR(row.totalSales)}</td>
                        <td className="num">{formatINR(row.totalReceived)}</td>
                        <td className="num"><strong>{formatINR(row.totalOutstanding)}</strong></td>
                      </tr>
                    ))}
                    <tr style={{ background: '#f1f5f9', fontWeight: 700 }}>
                      <td>TOTAL</td>
                      <td className="num">{periodicRows.reduce((s, r) => s + r.invoiceCount, 0)}</td>
                      <td className="num">{formatINR(roundMoney(periodicRows.reduce((s, r) => s + r.totalSales, 0)))}</td>
                      <td className="num">{formatINR(roundMoney(periodicRows.reduce((s, r) => s + r.totalReceived, 0)))}</td>
                      <td className="num">{formatINR(roundMoney(periodicRows.reduce((s, r) => s + r.totalOutstanding, 0)))}</td>
                    </tr>
                  </>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Tab 2 & 3: Invoice-wise & Paid / Unpaid / Partial */}
      {(activeReportTab === 'invoices' || activeReportTab === 'status') && (
        <section className="card">
          <div className="card-header">
            <div>
              <h3>
                {activeReportTab === 'status' ? 'Paid / Unpaid / Partial Status Report' : 'Invoice-wise Sales Report'}
              </h3>
              <p className="muted">Showing {filteredInvoices.length} matching invoices</p>
            </div>
            <div className="btn-row no-print">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'paid', label: `Paid (${summary.paidCount})` },
                  { id: 'unpaid', label: `Unpaid (${summary.unpaidCount})` },
                  { id: 'partial', label: `Partial (${summary.partialCount})` },
                  { id: 'draft', label: `Draft (${summary.draftCount})` },
                  { id: 'cancelled', label: `Cancelled (${summary.cancelledCount})` },
                ] as Array<{ id: ReportStatusFilter; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`btn btn-sm ${statusFilter === opt.id ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => setStatusFilter(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Invoice #</th>
                  <th>Customer / School</th>
                  <th>Category</th>
                  <th className="num">Total (₹)</th>
                  <th className="num">Received (₹)</th>
                  <th className="num">Outstanding (₹)</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {filteredInvoices.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
                      No invoices match current filters.
                    </td>
                  </tr>
                ) : (
                  filteredInvoices.map((inv) => (
                    <tr key={inv.id}>
                      <td>{formatDate(inv.invoice_date)}</td>
                      <td><code>{inv.invoice_number}</code></td>
                      <td>
                        <strong>{inv.customer?.customer_name ?? 'Customer'}</strong>
                        {inv.customer?.customer_code && <div className="muted-sm">{inv.customer.customer_code}</div>}
                      </td>
                      <td>{inv.template_category.replace('_', ' ')}</td>
                      <td className="num">{formatINR(inv.grand_total)}</td>
                      <td className="num">{formatINR(inv.received_amount)}</td>
                      <td className="num"><strong>{formatINR(inv.outstanding_amount)}</strong></td>
                      <td style={{ textTransform: 'uppercase' }}>{inv.status}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Tab 4: Customer-wise Ledger Summary */}
      {activeReportTab === 'ledger' && (
        <section className="card">
          <div className="card-header">
            <div>
              <h3>Customer-wise Ledger Summary</h3>
              <p className="muted">Opening balance, total billed, received, and closing balance per organization customer</p>
            </div>
          </div>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Customer / School</th>
                  <th className="num">Invoices</th>
                  <th className="num">Opening Bal (₹)</th>
                  <th className="num">Billed (₹)</th>
                  <th className="num">Received (₹)</th>
                  <th className="num">Closing Bal (₹)</th>
                  <th className="no-print">Statement</th>
                </tr>
              </thead>
              <tbody>
                {customerLedgerRows.map((row) => (
                  <tr key={row.customerId}>
                    <td><code>{row.customerCode}</code></td>
                    <td>
                      <strong>{row.customerName}</strong>
                      {row.city && <div className="muted-sm">{row.city}</div>}
                    </td>
                    <td className="num">{row.invoiceCount}</td>
                    <td className="num">{formatINR(row.openingBalance)}</td>
                    <td className="num">{formatINR(row.totalBilled)}</td>
                    <td className="num">{formatINR(row.totalReceived)}</td>
                    <td className="num"><strong>{formatINR(row.closingOutstanding)}</strong></td>
                    <td className="no-print">
                      {onOpenCustomerLedger && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => onOpenCustomerLedger(row.customerId)}
                        >
                          <ExternalLink size={13} /> Open
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Tab 5: Outstanding Payment Aging Report */}
      {activeReportTab === 'outstanding' && (
        <section className="card">
          <div className="card-header">
            <div>
              <h3>Outstanding Payment &amp; Overdue Aging Report</h3>
              <p className="muted">Pending receivables ordered by overdue days and balance due</p>
            </div>
          </div>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Invoice #</th>
                  <th>Invoice Date</th>
                  <th>Due Date</th>
                  <th>Customer / School</th>
                  <th className="num">Total (₹)</th>
                  <th className="num">Received (₹)</th>
                  <th className="num">Balance Due (₹)</th>
                  <th>Aging</th>
                </tr>
              </thead>
              <tbody>
                {outstandingRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
                      No pending outstanding invoices in this period.
                    </td>
                  </tr>
                ) : (
                  outstandingRows.map((row) => (
                    <tr key={row.invoiceId}>
                      <td><code>{row.invoiceNumber}</code></td>
                      <td>{formatDate(row.invoiceDate)}</td>
                      <td>{formatDate(row.dueDate)}</td>
                      <td>
                        <strong>{row.customerName}</strong>
                        <div className="muted-sm">{row.customerCode}{row.phone ? ` · ${row.phone}` : ''}</div>
                      </td>
                      <td className="num">{formatINR(row.grandTotal)}</td>
                      <td className="num">{formatINR(row.receivedAmount)}</td>
                      <td className="num"><strong>{formatINR(row.outstandingAmount)}</strong></td>
                      <td>
                        <span className={`badge ${row.daysOverdue > 0 ? 'badge-danger' : 'badge-neutral'}`}>
                          {row.agingBucket}
                          {row.daysOverdue > 0 ? ` (${row.daysOverdue}d)` : ''}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
