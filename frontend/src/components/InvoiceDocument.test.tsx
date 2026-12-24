import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { InvoiceDocument } from './InvoiceDocument';
import { InvoicePreviewModal } from './InvoicePreviewModal';
import type { Customer, InvoiceTemplate, Tenant } from '../types/database';

const mockTenant: Tenant = {
  id: 't1',
  name: 'RushiRaj Multiservices',
  slug: 'rushiraj',
  tagline: 'School Billing & Multiservices',
  logo_url: null,
  address: 'Pune, Maharashtra',
  city: 'Pune',
  state: 'Maharashtra',
  pincode: '411001',
  phone: '9876543210',
  email: 'billing@rushiraj.in',
  website: '',
  gstin: '',
  brand_primary_color: '#1e3a8a',
  brand_accent_color: '#0f766e',
  bank_details: {
    bank_name: 'SBI',
    account_name: 'RushiRaj Multiservices',
    account_number: '1234567890',
    ifsc_code: 'SBIN0000123',
    branch: 'Pune',
  },
  upi_id: '',
  upi_payee_name: 'RushiRaj Multiservices',
  payment_instructions: 'Pay within 15 days.',
  terms_and_conditions: 'Subject to Pune jurisdiction.',
  authorized_signatory: 'Authorized Signatory',
  tax_config: { enabled: false, tax_label: 'GST', default_rate: 0, gst_mode: 'exclusive' },
  subscription_plan: 'starter',
  subscription_status: 'active',
  is_active: true,
  created_at: '',
  updated_at: '',
};

const mockCustomer: Customer = {
  id: 'c1',
  tenant_id: 't1',
  customer_code: 'CUST-0001',
  customer_name: 'श्री शिवाजी माध्यमिक विद्यालय',
  school_or_organization: 'शिक्षण प्रसारक मंडळ',
  udise_code: '27250100101',
  contact_person: 'मुख्याध्यापक',
  phone: '9822001122',
  alternate_phone: '',
  email: '',
  address: 'पुणे',
  city: 'पुणे',
  district: 'पुणे',
  state: 'Maharashtra',
  pincode: '411001',
  gstin: '',
  opening_balance: 0,
  notes: '',
  is_active: true,
  created_at: '',
  updated_at: '',
};

const timetableTemplate: InvoiceTemplate = {
  id: 'tpl1',
  tenant_id: 't1',
  slug: 'school-timetable',
  name: 'School Timetable Invoice',
  category: 'school_timetable',
  description: '',
  visible_fields: [],
  layout_style: 'classic_memo',
  color_palette: { primary: '#1e3a8a', accent: '#0f766e' },
  config: {},
  is_default: true,
  is_active: true,
  created_at: '',
  updated_at: '',
};

describe('InvoiceDocument A4 Renderer', () => {
  it('renders Marathi & English School Timetable Cash Memo without GST when disabled', () => {
    render(
      <InvoiceDocument
        invoice={{
          invoice_number: 'INV/2026-27/0001',
          status: 'issued',
          invoice_date: '2026-12-16',
          due_date: '2026-12-31',
          subtotal: 10000,
          discount_amount: 0,
          taxable_amount: 0,
          tax_enabled: false,
          tax_label: 'GST',
          tax_rate: 0,
          tax_amount: 0,
          additional_charges: 0,
          grand_total: 10000,
          received_amount: 4000,
          outstanding_amount: 6000,
          custom_fields_data: {
            year_of_timetable: '2026-27',
            starting_class: 1,
            ending_class: 10,
            total_classes: 10,
            periods_per_class: 8,
            extra_periods: 0,
            total_periods: 80,
          },
          notes: 'Timetable printed and delivered.',
          terms_and_conditions: '',
        }}
        items={[
          {
            sort_order: 1,
            description: 'School Master & Class-wise Timetable Design (शाळा वेळापत्रक)',
            rate: 125,
            quantity: 80,
            is_taxable: false,
            amount: 10000,
            remarks: '80 periods',
          },
        ]}
        tenant={mockTenant}
        customer={mockCustomer}
        template={timetableTemplate}
        financialYearLabel="FY 2026-27"
      />
    );

    expect(screen.getByText('RushiRaj Multiservices')).toBeInTheDocument();
    expect(screen.getByText('श्री शिवाजी माध्यमिक विद्यालय')).toBeInTheDocument();
    expect(screen.getByText('INV/2026-27/0001')).toBeInTheDocument();
    expect(screen.getByText('Ten Thousand Rupees Only')).toBeInTheDocument();
    expect(
      screen.getByText('This is a computer-generated invoice, so signature is not necessary.')
    ).toBeInTheDocument();
    expect(screen.queryByText(/GST \(/)).not.toBeInTheDocument();
    // Received > 0 shows CASH MEMO
    expect(screen.getByText(/CASH MEMO/i)).toBeInTheDocument();
    expect(screen.queryByText(/SERVICE INVOICE/i)).not.toBeInTheDocument();
    expect(screen.getByText(/कॅश मेमो/)).toBeInTheDocument();

    // Table headers order: #, Description, Rate, Qty/Periods, Amount
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent?.trim() || '');
    expect(headers).toEqual([
      '#',
      'Service / Work Description (कामाचा तपशील)',
      'Rate (₹)',
      'Qty / Periods',
      'Amount (₹)',
    ]);
  });

  it('automatically shows ESTIMATE when invoice has not received payment (received_amount = 0)', () => {
    render(
      <InvoiceDocument
        invoice={{
          invoice_number: 'DRAFT-001',
          status: 'draft',
          invoice_date: '2026-12-17',
          due_date: '2027-01-01',
          subtotal: 5000,
          discount_amount: 0,
          taxable_amount: 0,
          tax_enabled: false,
          tax_label: 'GST',
          tax_rate: 0,
          tax_amount: 0,
          additional_charges: 0,
          grand_total: 5000,
          received_amount: 0,
          outstanding_amount: 5000,
          custom_fields_data: {},
          notes: '',
          terms_and_conditions: '',
        }}
        items={[
          {
            sort_order: 1,
            description: 'Timetable Service',
            rate: 50,
            quantity: 100,
            is_taxable: false,
            amount: 5000,
            remarks: '',
          },
        ]}
        tenant={mockTenant}
        customer={mockCustomer}
        template={timetableTemplate}
        financialYearLabel="FY 2026-27"
      />
    );

    expect(screen.getByText('ESTIMATE')).toBeInTheDocument();
    expect(screen.getByText('एस्टिमेट')).toBeInTheDocument();
    expect(screen.queryByText(/CASH MEMO/i)).not.toBeInTheDocument();
  });

  it('portals InvoicePreviewModal to document.body, sets print isolation class, and autofocuses Print button', () => {
    const onClose = vi.fn();
    const { unmount } = render(
      <InvoicePreviewModal
        open={true}
        onClose={onClose}
        invoice={{
          invoice_number: 'INV/2026-27/0002',
          status: 'issued',
          invoice_date: '2026-12-17',
          due_date: '2027-01-01',
          subtotal: 2000,
          discount_amount: 0,
          taxable_amount: 0,
          tax_enabled: false,
          tax_label: 'GST',
          tax_rate: 0,
          tax_amount: 0,
          additional_charges: 0,
          grand_total: 2000,
          received_amount: 0,
          outstanding_amount: 2000,
          custom_fields_data: {},
          notes: '',
          terms_and_conditions: '',
        }}
        items={[
          {
            sort_order: 1,
            description: 'Timetable Service',
            rate: 2000,
            quantity: 1,
            is_taxable: false,
            amount: 2000,
            remarks: '',
          },
        ]}
        tenant={mockTenant}
        customer={mockCustomer}
        template={timetableTemplate}
        financialYearLabel="FY 2026-27"
      />
    );

    expect(document.body.classList.contains('has-a4-print-modal')).toBe(true);
    const printBtn = screen.getByRole('button', { name: /Print \/ Download A4 PDF/i });
    expect(document.activeElement).toBe(printBtn);

    unmount();
    expect(document.body.classList.contains('has-a4-print-modal')).toBe(false);
  });
});
