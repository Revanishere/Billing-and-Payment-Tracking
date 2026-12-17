import { describe, expect, it } from 'vitest';
import {
  buildCustomerLedgerSummary,
  buildOutstandingAgingReport,
  buildPeriodicReport,
  computeReportSummary,
  filterInvoicesForReport,
} from './reportsEngine';
import type { Customer, Invoice, LedgerEntry, Payment } from '../types/database';

const makeCustomer = (id: string, code: string, name: string, opening = 0): Customer => ({
  id,
  tenant_id: 't1',
  customer_code: code,
  customer_name: name,
  school_or_organization: '',
  udise_code: '',
  contact_person: '',
  phone: '9876543210',
  alternate_phone: '',
  email: '',
  address: '',
  city: 'Solapur',
  district: '',
  state: 'Maharashtra',
  pincode: '',
  gstin: '',
  opening_balance: opening,
  notes: '',
  is_active: true,
  created_at: '',
  updated_at: '',
});

const makeInvoice = (overrides: Partial<Invoice>): Invoice => ({
  id: 'inv1',
  tenant_id: 't1',
  financial_year_id: 'fy1',
  customer_id: 'c1',
  template_id: null,
  template_category: 'school_timetable',
  invoice_number: 'INV/2026-27/0001',
  status: 'issued',
  invoice_date: '2026-12-10',
  due_date: '2026-12-25',
  subtotal: 10000,
  discount_type: 'flat',
  discount_value: 0,
  discount_amount: 0,
  taxable_amount: 0,
  tax_enabled: false,
  tax_label: 'GST',
  tax_rate: 0,
  tax_amount: 0,
  additional_charges: 0,
  grand_total: 10000,
  received_amount: 0,
  outstanding_amount: 10000,
  custom_fields_data: {},
  notes: '',
  terms_and_conditions: '',
  template_snapshot: null,
  business_snapshot: null,
  customer_snapshot: null,
  issued_at: null,
  cancelled_at: null,
  created_at: '',
  updated_at: '',
  ...overrides,
});

describe('reportsEngine', () => {
  const cust1 = makeCustomer('c1', 'CUST-0001', 'Alpha High School', 500);
  const cust2 = makeCustomer('c2', 'CUST-0002', 'Beta Vidyalaya', 0);

  const invoices: Invoice[] = [
    makeInvoice({
      id: 'i1',
      customer_id: 'c1',
      customer: cust1,
      invoice_number: 'INV/001',
      status: 'paid',
      invoice_date: '2026-11-05',
      due_date: '2026-11-20',
      grand_total: 5000,
      received_amount: 5000,
      outstanding_amount: 0,
    }),
    makeInvoice({
      id: 'i2',
      customer_id: 'c1',
      customer: cust1,
      invoice_number: 'INV/002',
      status: 'partial',
      invoice_date: '2026-12-01',
      due_date: '2026-12-10',
      grand_total: 10000,
      received_amount: 4000,
      outstanding_amount: 6000,
    }),
    makeInvoice({
      id: 'i3',
      customer_id: 'c2',
      customer: cust2,
      invoice_number: 'INV/003',
      status: 'issued',
      invoice_date: '2026-12-15',
      due_date: '2026-12-30',
      grand_total: 3000,
      received_amount: 0,
      outstanding_amount: 3000,
    }),
    makeInvoice({
      id: 'i4',
      customer_id: 'c2',
      customer: cust2,
      invoice_number: 'DRAFT-1',
      status: 'draft',
      invoice_date: '2026-12-17',
      grand_total: 2000,
      outstanding_amount: 0,
    }),
  ];

  const payments: Payment[] = [
    {
      id: 'p1',
      tenant_id: 't1',
      financial_year_id: 'fy1',
      customer_id: 'c1',
      invoice_id: 'i1',
      payment_number: 'PAY-00001',
      payment_date: '2026-11-06',
      amount: 5000,
      payment_method: 'upi',
      transaction_reference: '',
      remarks: '',
      is_advance: false,
      created_at: '',
    },
    {
      id: 'p2',
      tenant_id: 't1',
      financial_year_id: 'fy1',
      customer_id: 'c1',
      invoice_id: 'i2',
      payment_number: 'PAY-00002',
      payment_date: '2026-12-05',
      amount: 4000,
      payment_method: 'cash',
      transaction_reference: '',
      remarks: '',
      is_advance: false,
      created_at: '',
    },
  ];

  it('computes summary metrics, date range filters, and status breakdowns cleanly', () => {
    const summary = computeReportSummary(invoices, payments, {}, '2026-12-17');
    expect(summary.totalSales).toBe(18000);
    expect(summary.totalReceived).toBe(9000);
    expect(summary.totalOutstanding).toBe(9000);
    expect(summary.paidCount).toBe(1);
    expect(summary.partialCount).toBe(1);
    expect(summary.unpaidCount).toBe(1);
    expect(summary.draftCount).toBe(1);
    expect(summary.overdueCount).toBe(1);
    expect(summary.overdueAmount).toBe(6000);

    const decUnpaid = filterInvoicesForReport(invoices, {
      startDate: '2026-12-01',
      endDate: '2026-12-31',
      statusFilter: 'unpaid',
    });
    expect(decUnpaid).toHaveLength(1);
    expect(decUnpaid[0].invoice_number).toBe('INV/003');
  });

  it('groups periodic reports by daily, monthly, and yearly granularities', () => {
    const monthly = buildPeriodicReport(invoices, payments, 'monthly');
    expect(monthly).toHaveLength(2);
    expect(monthly[0].periodKey).toBe('2026-12');
    expect(monthly[0].totalSales).toBe(13000);
    expect(monthly[0].totalReceived).toBe(4000);

    const yearly = buildPeriodicReport(invoices, payments, 'yearly');
    expect(yearly).toHaveLength(1);
    expect(yearly[0].totalSales).toBe(18000);
  });

  it('builds customer-wise ledger summary and outstanding aging report accurately', () => {
    const ledgerEntries: LedgerEntry[] = [
      { id: 'l1', tenant_id: 't1', financial_year_id: 'fy1', customer_id: 'c1', entry_date: '2026-11-05', source_type: 'invoice', source_id: 'i1', reference_number: 'INV/001', description: '', debit: 5000, credit: 0, created_at: '' },
      { id: 'l2', tenant_id: 't1', financial_year_id: 'fy1', customer_id: 'c1', entry_date: '2026-11-06', source_type: 'payment', source_id: 'p1', reference_number: 'PAY-00001', description: '', debit: 0, credit: 5000, created_at: '' },
      { id: 'l3', tenant_id: 't1', financial_year_id: 'fy1', customer_id: 'c1', entry_date: '2026-12-01', source_type: 'invoice', source_id: 'i2', reference_number: 'INV/002', description: '', debit: 10000, credit: 0, created_at: '' },
      { id: 'l4', tenant_id: 't1', financial_year_id: 'fy1', customer_id: 'c1', entry_date: '2026-12-05', source_type: 'payment', source_id: 'p2', reference_number: 'PAY-00002', description: '', debit: 0, credit: 4000, created_at: '' },
      { id: 'l5', tenant_id: 't1', financial_year_id: 'fy1', customer_id: 'c2', entry_date: '2026-12-15', source_type: 'invoice', source_id: 'i3', reference_number: 'INV/003', description: '', debit: 3000, credit: 0, created_at: '' },
    ];

    const custLedger = buildCustomerLedgerSummary([cust1, cust2], invoices, ledgerEntries);
    expect(custLedger[0].customerCode).toBe('CUST-0001');
    expect(custLedger[0].openingBalance).toBe(500);
    expect(custLedger[0].closingOutstanding).toBe(6500);

    const aging = buildOutstandingAgingReport(invoices, {}, '2026-12-17');
    expect(aging).toHaveLength(2);
    expect(aging[0].invoiceNumber).toBe('INV/002');
    expect(aging[0].daysOverdue).toBe(7);
    expect(aging[0].agingBucket).toBe('1-30 Days');
    expect(aging[1].agingBucket).toBe('Current');
  });
});
