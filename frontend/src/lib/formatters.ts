import type { CustomerInput } from '../types/database';

export function formatINR(amount: number | string | null | undefined): string {
  const numeric = Number(amount ?? 0);
  const safe = Number.isFinite(numeric) ? numeric : 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe);
}

export function formatDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(parsed);
}

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export interface InvoiceLineInput {
  rate: number;
  quantity: number;
  is_taxable: boolean;
}

export interface InvoiceTotalsResult {
  subtotal: number;
  discount_amount: number;
  taxable_amount: number;
  tax_amount: number;
  grand_total: number;
}

/**
 * Pure dynamic invoice calculation matching PostgreSQL `issue_invoice` RPC logic.
 * Tax is NEVER applied unless `taxEnabled` is explicitly true.
 */
export function calculateInvoiceTotals(params: {
  items: InvoiceLineInput[];
  discountType: 'flat' | 'percent';
  discountValue: number;
  taxEnabled: boolean;
  taxRate: number;
  additionalCharges: number;
}): InvoiceTotalsResult {
  const subtotal = roundMoney(
    params.items.reduce((acc, item) => {
      const rate = Math.max(0, Number(item.rate) || 0);
      const qty = Math.max(0, Number(item.quantity) || 0);
      return acc + roundMoney(rate * qty);
    }, 0)
  );

  const taxableGross = roundMoney(
    params.items.reduce((acc, item) => {
      if (!item.is_taxable) return acc;
      const rate = Math.max(0, Number(item.rate) || 0);
      const qty = Math.max(0, Number(item.quantity) || 0);
      return acc + roundMoney(rate * qty);
    }, 0)
  );

  const rawDiscountVal = Math.max(0, Number(params.discountValue) || 0);
  const discountAmount =
    params.discountType === 'percent'
      ? roundMoney(subtotal * (Math.min(rawDiscountVal, 100) / 100))
      : roundMoney(Math.min(rawDiscountVal, subtotal));

  const taxableRatio = subtotal > 0 ? taxableGross / subtotal : 0;
  const taxableAmount = Math.max(0, roundMoney(taxableGross - discountAmount * taxableRatio));

  const safeTaxRate = Math.max(0, Number(params.taxRate) || 0);
  const taxAmount =
    params.taxEnabled && safeTaxRate > 0
      ? roundMoney(taxableAmount * (safeTaxRate / 100))
      : 0;

  const extra = Math.max(0, Number(params.additionalCharges) || 0);
  const grandTotal = Math.max(0, roundMoney(subtotal - discountAmount + taxAmount + extra));

  return {
    subtotal,
    discount_amount: discountAmount,
    taxable_amount: taxableAmount,
    tax_amount: taxAmount,
    grand_total: grandTotal,
  };
}

export function getIndianFinancialYearBounds(referenceDate = new Date()): {
  code: string;
  label: string;
  start_date: string;
  end_date: string;
} {
  const month = referenceDate.getMonth(); // 0 = Jan, 3 = Apr
  const year = referenceDate.getFullYear();
  const startYear = month >= 3 ? year : year - 1;
  const endYearShort = String((startYear + 1) % 100).padStart(2, '0');
  const code = `${startYear}-${endYearShort}`;
  return {
    code,
    label: `FY ${code}`,
    start_date: `${startYear}-04-01`,
    end_date: `${startYear + 1}-03-31`,
  };
}

export function validateCustomerInput(input: CustomerInput): string | null {
  if (!input.customer_name || input.customer_name.trim().length < 2) {
    return 'Customer / School Name must be at least 2 characters.';
  }
  if (input.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) {
    return 'Please enter a valid email address.';
  }
  if (Number.isNaN(Number(input.opening_balance))) {
    return 'Opening balance must be a valid number.';
  }
  return null;
}
