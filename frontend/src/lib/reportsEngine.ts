import { roundMoney } from './formatters';
import type { Customer, Invoice, LedgerEntry, Payment } from '../types/database';

export type ReportPeriodGranularity = 'daily' | 'monthly' | 'yearly';
export type ReportStatusFilter = 'all' | 'sales' | 'paid' | 'unpaid' | 'partial' | 'draft' | 'cancelled';

export interface ReportFilterOptions {
  startDate?: string;
  endDate?: string;
  statusFilter?: ReportStatusFilter;
  search?: string;
}

export interface ReportSummaryMetrics {
  totalSales: number;
  totalReceived: number;
  totalOutstanding: number;
  overdueAmount: number;
  salesInvoiceCount: number;
  paidCount: number;
  unpaidCount: number;
  partialCount: number;
  draftCount: number;
  cancelledCount: number;
  overdueCount: number;
}

export interface PeriodicReportRow {
  periodKey: string;
  periodLabel: string;
  invoiceCount: number;
  totalSales: number;
  totalReceived: number;
  totalOutstanding: number;
}

export interface CustomerLedgerSummaryRow {
  customerId: string;
  customerCode: string;
  customerName: string;
  city: string;
  phone: string;
  openingBalance: number;
  totalBilled: number;
  totalReceived: number;
  closingOutstanding: number;
  invoiceCount: number;
}

export type AgingBucket = 'Current' | '1-30 Days' | '31-60 Days' | '61-90 Days' | '90+ Days';

export interface OutstandingReportRow {
  invoiceId: string;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate: string;
  customerName: string;
  customerCode: string;
  phone: string;
  grandTotal: number;
  receivedAmount: number;
  outstandingAmount: number;
  daysOverdue: number;
  agingBucket: AgingBucket;
  status: string;
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function isDateInRange(dateStr: string | null | undefined, startDate?: string, endDate?: string): boolean {
  const d = String(dateStr || '').slice(0, 10);
  if (!d) return false;
  if (startDate && d < startDate) return false;
  if (endDate && d > endDate) return false;
  return true;
}

export function matchesStatusFilter(inv: Invoice, statusFilter: ReportStatusFilter = 'all'): boolean {
  if (statusFilter === 'all') return true;
  if (statusFilter === 'sales') return inv.status === 'issued' || inv.status === 'partial' || inv.status === 'paid';
  if (statusFilter === 'paid') return inv.status === 'paid';
  if (statusFilter === 'partial') return inv.status === 'partial';
  if (statusFilter === 'draft') return inv.status === 'draft';
  if (statusFilter === 'cancelled') return inv.status === 'cancelled';
  if (statusFilter === 'unpaid') {
    return inv.status === 'issued' && Number(inv.received_amount || 0) <= 0;
  }
  return true;
}

export function filterInvoicesForReport(invoices: Invoice[], opts: ReportFilterOptions = {}): Invoice[] {
  const q = String(opts.search || '').trim().toLowerCase();
  return (Array.isArray(invoices) ? invoices : []).filter((inv) => {
    if (!isDateInRange(inv.invoice_date, opts.startDate, opts.endDate)) return false;
    if (!matchesStatusFilter(inv, opts.statusFilter ?? 'all')) return false;
    if (q) {
      const num = String(inv.invoice_number || '').toLowerCase();
      const custName = String(inv.customer?.customer_name || '').toLowerCase();
      const custCode = String(inv.customer?.customer_code || '').toLowerCase();
      const cat = String(inv.template_category || '').toLowerCase();
      if (!num.includes(q) && !custName.includes(q) && !custCode.includes(q) && !cat.includes(q)) {
        return false;
      }
    }
    return true;
  });
}

export function computeReportSummary(
  invoices: Invoice[],
  payments: Payment[],
  opts: Pick<ReportFilterOptions, 'startDate' | 'endDate'> = {},
  referenceDateIso: string = new Date().toISOString().slice(0, 10)
): ReportSummaryMetrics {
  const inRangeInvoices = filterInvoicesForReport(invoices, {
    startDate: opts.startDate,
    endDate: opts.endDate,
    statusFilter: 'all',
  });
  const inRangePayments = (Array.isArray(payments) ? payments : []).filter((p) =>
    isDateInRange(p.payment_date, opts.startDate, opts.endDate)
  );

  let totalSales = 0;
  let totalOutstanding = 0;
  let overdueAmount = 0;
  let salesInvoiceCount = 0;
  let paidCount = 0;
  let unpaidCount = 0;
  let partialCount = 0;
  let draftCount = 0;
  let cancelledCount = 0;
  let overdueCount = 0;

  for (const inv of inRangeInvoices) {
    const grand = Number(inv.grand_total || 0);
    const rec = Number(inv.received_amount || 0);
    const out = Number(inv.outstanding_amount || 0);

    if (inv.status === 'draft') {
      draftCount++;
    } else if (inv.status === 'cancelled') {
      cancelledCount++;
    } else {
      salesInvoiceCount++;
      totalSales = roundMoney(totalSales + grand);
      if (inv.status === 'paid') paidCount++;
      else if (inv.status === 'partial') partialCount++;
      else if (inv.status === 'issued' && rec <= 0) unpaidCount++;

      if (inv.status === 'issued' || inv.status === 'partial') {
        totalOutstanding = roundMoney(totalOutstanding + out);
        if (inv.due_date && inv.due_date < referenceDateIso && out > 0) {
          overdueCount++;
          overdueAmount = roundMoney(overdueAmount + out);
        }
      }
    }
  }

  const totalReceived = roundMoney(
    inRangePayments.reduce((sum, p) => sum + Number(p.amount || 0), 0)
  );

  return {
    totalSales,
    totalReceived,
    totalOutstanding,
    overdueAmount,
    salesInvoiceCount,
    paidCount,
    unpaidCount,
    partialCount,
    draftCount,
    cancelledCount,
    overdueCount,
  };
}

function getPeriodKeyAndLabel(dateIso: string, period: ReportPeriodGranularity): { key: string; label: string } {
  const clean = String(dateIso || '').slice(0, 10);
  if (period === 'yearly') {
    const yr = clean.slice(0, 4) || 'Unknown';
    return { key: yr, label: `Year ${yr}` };
  }
  if (period === 'monthly') {
    const ym = clean.slice(0, 7) || 'Unknown';
    const [yr, moStr] = ym.split('-');
    const mIdx = Number(moStr) - 1;
    const mName = mIdx >= 0 && mIdx < 12 ? MONTH_SHORT[mIdx] : moStr;
    return { key: ym, label: `${mName} ${yr}` };
  }
  return { key: clean, label: clean };
}

export function buildPeriodicReport(
  invoices: Invoice[],
  payments: Payment[],
  period: ReportPeriodGranularity,
  opts: Pick<ReportFilterOptions, 'startDate' | 'endDate'> = {}
): PeriodicReportRow[] {
  const buckets = new Map<string, PeriodicReportRow>();

  const ensureBucket = (key: string, label: string) => {
    if (!buckets.has(key)) {
      buckets.set(key, {
        periodKey: key,
        periodLabel: label,
        invoiceCount: 0,
        totalSales: 0,
        totalReceived: 0,
        totalOutstanding: 0,
      });
    }
    return buckets.get(key)!;
  };

  for (const inv of filterInvoicesForReport(invoices, { ...opts, statusFilter: 'sales' })) {
    const { key, label } = getPeriodKeyAndLabel(inv.invoice_date, period);
    const row = ensureBucket(key, label);
    row.invoiceCount += 1;
    row.totalSales = roundMoney(row.totalSales + Number(inv.grand_total || 0));
    row.totalOutstanding = roundMoney(row.totalOutstanding + Number(inv.outstanding_amount || 0));
  }

  for (const pay of Array.isArray(payments) ? payments : []) {
    if (!isDateInRange(pay.payment_date, opts.startDate, opts.endDate)) continue;
    const { key, label } = getPeriodKeyAndLabel(pay.payment_date, period);
    const row = ensureBucket(key, label);
    row.totalReceived = roundMoney(row.totalReceived + Number(pay.amount || 0));
  }

  return Array.from(buckets.values()).sort((a, b) => b.periodKey.localeCompare(a.periodKey));
}

export function buildCustomerLedgerSummary(
  customers: Customer[],
  invoices: Invoice[],
  ledgerEntries: LedgerEntry[],
  opts: Pick<ReportFilterOptions, 'startDate' | 'endDate' | 'search'> = {}
): CustomerLedgerSummaryRow[] {
  const q = String(opts.search || '').trim().toLowerCase();
  const rows: CustomerLedgerSummaryRow[] = [];

  for (const cust of Array.isArray(customers) ? customers : []) {
    if (q) {
      const hay = `${cust.customer_name} ${cust.customer_code} ${cust.city} ${cust.phone}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }

    const custEntries = (Array.isArray(ledgerEntries) ? ledgerEntries : []).filter(
      (le) => le.customer_id === cust.id
    );
    const priorNet = custEntries
      .filter((le) => Boolean(opts.startDate) && le.entry_date < (opts.startDate as string))
      .reduce((sum, le) => sum + Number(le.debit || 0) - Number(le.credit || 0), 0);

    const inRangeEntries = custEntries.filter((le) =>
      isDateInRange(le.entry_date, opts.startDate, opts.endDate)
    );

    const openingBalance = roundMoney(Number(cust.opening_balance || 0) + priorNet);
    const totalBilled = roundMoney(
      inRangeEntries.reduce((sum, le) => sum + Number(le.debit || 0), 0)
    );
    const totalReceived = roundMoney(
      inRangeEntries.reduce((sum, le) => sum + Number(le.credit || 0), 0)
    );
    const closingOutstanding = roundMoney(openingBalance + totalBilled - totalReceived);

    const invCount = (Array.isArray(invoices) ? invoices : []).filter(
      (inv) =>
        inv.customer_id === cust.id &&
        matchesStatusFilter(inv, 'sales') &&
        isDateInRange(inv.invoice_date, opts.startDate, opts.endDate)
    ).length;

    rows.push({
      customerId: cust.id,
      customerCode: cust.customer_code,
      customerName: cust.customer_name,
      city: cust.city || '',
      phone: cust.phone || '',
      openingBalance,
      totalBilled,
      totalReceived,
      closingOutstanding,
      invoiceCount: invCount,
    });
  }

  return rows.sort((a, b) => b.closingOutstanding - a.closingOutstanding || a.customerName.localeCompare(b.customerName));
}

function diffDaysIso(laterIso: string, earlierIso: string): number {
  const [y1, m1, d1] = laterIso.slice(0, 10).split('-').map(Number);
  const [y2, m2, d2] = earlierIso.slice(0, 10).split('-').map(Number);
  if (!y1 || !m1 || !d1 || !y2 || !m2 || !d2) return 0;
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.max(0, Math.round((t1 - t2) / 86400000));
}

export function resolveAgingBucket(daysOverdue: number): AgingBucket {
  if (daysOverdue <= 0) return 'Current';
  if (daysOverdue <= 30) return '1-30 Days';
  if (daysOverdue <= 60) return '31-60 Days';
  if (daysOverdue <= 90) return '61-90 Days';
  return '90+ Days';
}

export function buildOutstandingAgingReport(
  invoices: Invoice[],
  opts: Pick<ReportFilterOptions, 'startDate' | 'endDate' | 'search'> = {},
  referenceDateIso: string = new Date().toISOString().slice(0, 10)
): OutstandingReportRow[] {
  return filterInvoicesForReport(invoices, { ...opts, statusFilter: 'sales' })
    .filter((inv) => Number(inv.outstanding_amount || 0) > 0)
    .map((inv) => {
      const daysOverdue = inv.due_date ? diffDaysIso(referenceDateIso, inv.due_date) : 0;
      return {
        invoiceId: inv.id,
        invoiceNumber: inv.invoice_number,
        invoiceDate: inv.invoice_date,
        dueDate: inv.due_date,
        customerName: inv.customer?.customer_name || 'Customer',
        customerCode: inv.customer?.customer_code || '',
        phone: inv.customer?.phone || '',
        grandTotal: Number(inv.grand_total || 0),
        receivedAmount: Number(inv.received_amount || 0),
        outstandingAmount: Number(inv.outstanding_amount || 0),
        daysOverdue,
        agingBucket: resolveAgingBucket(daysOverdue),
        status: inv.status,
      };
    })
    .sort((a, b) => b.daysOverdue - a.daysOverdue || b.outstandingAmount - a.outstandingAmount);
}
