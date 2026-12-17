import { describe, expect, it } from 'vitest';
import {
  extractErrorMessage,
  getValidInvoiceItems,
  isMissingRpcError,
  isStaleDraftError,
} from './invoiceSaveHelpers';

describe('invoiceSaveHelpers', () => {
  it('extracts Supabase Postgrest plain error objects instead of falling back to generic text', () => {
    const postgrestErr = {
      code: 'P0001',
      message: 'Invoice must contain at least one item with positive amount',
      details: 'Subtotal is 0',
      hint: 'Enter rate > 0',
    };
    expect(extractErrorMessage(postgrestErr, 'Failed to issue invoice')).toContain(
      'Invoice must contain at least one item with positive amount'
    );
    expect(extractErrorMessage(new Error('Network down'), 'Fallback')).toBe('Network down');
    expect(extractErrorMessage(null, 'Fallback')).toBe('Fallback');
  });

  it('detects stale draft and missing RPC errors accurately', () => {
    expect(isStaleDraftError({ message: 'Draft invoice not found' })).toBe(true);
    expect(isStaleDraftError({ message: 'Cannot edit an issued or closed invoice' })).toBe(true);
    expect(isStaleDraftError({ message: 'Permission denied' })).toBe(false);

    expect(isMissingRpcError({ code: 'PGRST202', message: 'Could not find the function public.save_invoice_draft' })).toBe(true);
    expect(isMissingRpcError({ code: '42883', message: 'function does not exist' })).toBe(true);
    expect(isMissingRpcError({ code: 'P0001', message: 'Validation error' })).toBe(false);
  });

  it('filters empty descriptions / zero qty and recomputes clean line item amounts', () => {
    const valid = getValidInvoiceItems([
      { sort_order: 1, description: '  Timetable Design  ', rate: 125, quantity: 80, is_taxable: false, amount: 0, remarks: '' },
      { sort_order: 2, description: '   ', rate: 50, quantity: 1, is_taxable: false, amount: 50, remarks: '' },
      { sort_order: 3, description: 'Zero qty', rate: 50, quantity: 0, is_taxable: false, amount: 0, remarks: '' },
    ]);
    expect(valid).toHaveLength(1);
    expect(valid[0].description).toBe('Timetable Design');
    expect(valid[0].amount).toBe(10000);
  });
});
