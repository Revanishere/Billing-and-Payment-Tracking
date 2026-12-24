import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const mockInvoices = [
  {
    id: 'inv-draft',
    tenant_id: 't1',
    financial_year_id: 'fy1',
    customer_id: 'c1',
    template_id: null,
    template_category: 'school_timetable',
    invoice_number: 'DRAFT-001',
    status: 'draft',
    invoice_date: '2026-12-24',
    due_date: '2027-01-08',
    subtotal: 1000,
    discount_type: 'flat',
    discount_value: 0,
    discount_amount: 0,
    taxable_amount: 0,
    tax_enabled: false,
    tax_label: 'GST',
    tax_rate: 0,
    tax_amount: 0,
    additional_charges: 0,
    grand_total: 1000,
    received_amount: 0,
    outstanding_amount: 0,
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
    customer: { customer_name: 'School A', customer_code: 'CUST-0001' },
  },
  {
    id: 'inv-paid',
    tenant_id: 't1',
    financial_year_id: 'fy1',
    customer_id: 'c1',
    template_id: null,
    template_category: 'general_service',
    invoice_number: 'INV/2026-27/0001',
    status: 'paid',
    invoice_date: '2026-12-21',
    due_date: '2027-01-05',
    subtotal: 200,
    discount_type: 'flat',
    discount_value: 0,
    discount_amount: 0,
    taxable_amount: 0,
    tax_enabled: false,
    tax_label: 'GST',
    tax_rate: 0,
    tax_amount: 0,
    additional_charges: 0,
    grand_total: 200,
    received_amount: 200,
    outstanding_amount: 0,
    custom_fields_data: {},
    notes: '',
    terms_and_conditions: '',
    template_snapshot: null,
    business_snapshot: null,
    customer_snapshot: null,
    issued_at: '2026-12-21',
    cancelled_at: null,
    created_at: '',
    updated_at: '',
    customer: { customer_name: 'School A', customer_code: 'CUST-0001' },
  },
];

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    activeTenant: { id: 't1', name: 'RushiRaj Multiservices' },
    activeFinancialYear: { id: 'fy1', code: '2026-27', label: 'FY 2026-27' },
    activeRole: 'owner',
  }),
}));

vi.mock('../lib/supabase', () => {
  const buildChain = (table: string) => {
    const data = table === 'invoices' ? mockInvoices : [];
    const chain: Record<string, unknown> = {
      select: () => chain,
      eq: () => chain,
      order: () => Promise.resolve({ data, error: null }),
      then: (resolve: (val: { data: unknown[]; error: null }) => void) =>
        Promise.resolve({ data, error: null }).then(resolve),
    };
    return chain;
  };
  return {
    supabase: {
      from: (table: string) => buildChain(table),
    },
  };
});

import { InvoicesPage } from './InvoicesPage';

describe('InvoicesPage', () => {
  it('renders Delete buttons for both drafts and issued/paid invoices for owner', async () => {
    render(<InvoicesPage onCreateNew={vi.fn()} onEditDraft={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText('DRAFT-001')).toBeInTheDocument();
      expect(screen.getByText('INV/2026-27/0001')).toBeInTheDocument();
    });

    expect(screen.getByRole('button', { name: 'Delete DRAFT-001' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete INV/2026-27/0001' })).toBeInTheDocument();
  });
});
