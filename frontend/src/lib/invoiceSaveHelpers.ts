import type { InvoiceItem } from '../types/database';

export function extractErrorMessage(err: unknown, fallback: string): string {
  if (!err) return fallback;
  if (err instanceof Error && err.message) {
    return err.message;
  }
  if (typeof err === 'string' && err.trim()) {
    return err.trim();
  }
  if (typeof err === 'object') {
    const obj = err as { message?: unknown; details?: unknown; hint?: unknown; error_description?: unknown };
    const msg = typeof obj.message === 'string' ? obj.message.trim() : '';
    const desc = typeof obj.error_description === 'string' ? obj.error_description.trim() : '';
    const details = typeof obj.details === 'string' ? obj.details.trim() : '';
    const hint = typeof obj.hint === 'string' ? obj.hint.trim() : '';
    const base = msg || desc;
    if (base) {
      const extra = [details, hint].filter(Boolean).join(' — ');
      return extra ? `${base} (${extra})` : base;
    }
  }
  return fallback;
}

export function isStaleDraftError(err: unknown): boolean {
  const msg = extractErrorMessage(err, '');
  return /Draft invoice not found|Cannot edit an issued or closed invoice/i.test(msg);
}

export function isMissingRpcError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = String((err as { code?: unknown }).code ?? '');
  const msg = extractErrorMessage(err, '');
  return code === 'PGRST202' || code === '42883' || /Could not find the function/i.test(msg);
}

export function getValidInvoiceItems(items: InvoiceItem[]): InvoiceItem[] {
  return (Array.isArray(items) ? items : [])
    .filter((it) => String(it.description || '').trim().length > 0 && Number(it.quantity) > 0)
    .map((it, idx) => {
      const rate = Math.max(0, Number(it.rate) || 0);
      const quantity = Math.max(0.01, Number(it.quantity) || 1);
      return {
        ...it,
        sort_order: idx + 1,
        description: String(it.description || '').trim(),
        rate,
        quantity,
        amount: Math.round(rate * quantity * 100) / 100,
        remarks: String(it.remarks || ''),
      };
    });
}

export function resolveInvoiceDocumentHeading(
  invoice: { status?: string; received_amount?: number },
  cfg: { title_en?: string; title_mr?: string } = {}
): { titleEn: string; titleMr: string; isReceived: boolean } {
  const isReceived =
    invoice.status === 'paid' ||
    invoice.status === 'partial' ||
    Number(invoice.received_amount || 0) > 0;

  if (!isReceived) {
    return {
      titleEn: 'ESTIMATE',
      titleMr: 'एस्टिमेट',
      isReceived: false,
    };
  }

  const rawEn = String(cfg.title_en || '').trim();
  const rawMr = String(cfg.title_mr || '').trim();
  const cleanedEn = rawEn
    .replace(/\s*\/\s*SERVICE INVOICE/gi, '')
    .replace(/\bSERVICE INVOICE\b/gi, '')
    .trim();
  return {
    titleEn: /cash\s*memo/i.test(cleanedEn) ? cleanedEn : 'CASH MEMO',
    titleMr: rawMr.includes('कॅश') ? rawMr : 'कॅश मेमो',
    isReceived: true,
  };
}

export function buildInvoicePdfFileName(
  invoice: { invoice_number?: string; status?: string; received_amount?: number },
  customerName?: string | null,
  cfg?: { title_en?: string; title_mr?: string }
): string {
  const { isReceived } = resolveInvoiceDocumentHeading(invoice, cfg);
  const docKind = isReceived ? 'Cash_Memo' : 'Estimate';
  const invNo = (invoice.invoice_number || 'Draft').replace(/[\\/:*?"<>|]+/g, '_');
  const custName = (customerName || '').trim().replace(/[\\/:*?"<>|]+/g, '_').slice(0, 40);
  return custName ? `${docKind}_Invoice_${invNo}_${custName}` : `${docKind}_Invoice_${invNo}`;
}
