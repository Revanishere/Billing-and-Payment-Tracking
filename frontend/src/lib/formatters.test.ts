import { describe, expect, it } from 'vitest';
import {
  calculateInvoiceTotals,
  formatINR,
  getIndianFinancialYearBounds,
  validateCustomerInput,
} from './formatters';

describe('Phase 1 Financial & Validation Utilities', () => {
  it('formats INR amounts with Indian numbering', () => {
    expect(formatINR(10000)).toContain('10,000.00');
    expect(formatINR(0)).toContain('0.00');
  });

  it('never applies GST automatically when taxEnabled is false', () => {
    const totals = calculateInvoiceTotals({
      items: [{ rate: 10000, quantity: 1, is_taxable: true }],
      discountType: 'flat',
      discountValue: 0,
      taxEnabled: false,
      taxRate: 18,
      additionalCharges: 0,
    });

    expect(totals.subtotal).toBe(10000);
    expect(totals.tax_amount).toBe(0);
    expect(totals.grand_total).toBe(10000);
  });

  it('applies tax only on taxable items when taxEnabled is true', () => {
    const totals = calculateInvoiceTotals({
      items: [
        { rate: 5000, quantity: 2, is_taxable: true },
        { rate: 2000, quantity: 1, is_taxable: false },
      ],
      discountType: 'flat',
      discountValue: 0,
      taxEnabled: true,
      taxRate: 18,
      additionalCharges: 500,
    });

    expect(totals.subtotal).toBe(12000);
    expect(totals.taxable_amount).toBe(10000);
    expect(totals.tax_amount).toBe(1800);
    expect(totals.grand_total).toBe(14300);
  });

  it('computes Indian Financial Year bounds accurately across April boundary', () => {
    const dec2026 = getIndianFinancialYearBounds(new Date('2026-12-16'));
    expect(dec2026).toEqual({
      code: '2026-27',
      label: 'FY 2026-27',
      start_date: '2026-04-01',
      end_date: '2027-03-31',
    });

    const feb2027 = getIndianFinancialYearBounds(new Date('2027-02-10'));
    expect(feb2027).toEqual({
      code: '2026-27',
      label: 'FY 2026-27',
      start_date: '2026-04-01',
      end_date: '2027-03-31',
    });
  });

  it('validates Marathi and English customer inputs properly', () => {
    expect(
      validateCustomerInput({
        customer_name: 'श्री शिवाजी माध्यमिक विद्यालय',
        school_or_organization: 'शिक्षण प्रसारक मंडळ',
        udise_code: '27301202210',
        contact_person: 'मुख्याध्यापक',
        phone: '9876543210',
        alternate_phone: '',
        email: 'school@example.com',
        address: 'पुणे',
        city: 'पुणे',
        district: 'पुणे',
        state: 'Maharashtra',
        pincode: '411001',
        gstin: '',
        opening_balance: 0,
        notes: '',
      })
    ).toBeNull();

    expect(
      validateCustomerInput({
        customer_name: 'A',
        school_or_organization: '',
        udise_code: '',
        contact_person: '',
        phone: '',
        alternate_phone: '',
        email: 'invalid-email',
        address: '',
        city: '',
        district: '',
        state: 'Maharashtra',
        pincode: '',
        gstin: '',
        opening_balance: 0,
        notes: '',
      })
    ).not.toBeNull();
  });
});
