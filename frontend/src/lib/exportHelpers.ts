import QRCode from 'qrcode';
import * as XLSX from 'xlsx';
import type { CustomerLedgerResult } from '../types/database';

export async function generateUpiQrDataUrl(params: {
  upiId: string;
  payeeName: string;
  amount?: number;
  note?: string;
}): Promise<string | null> {
  const pa = params.upiId.trim();
  if (!pa) return null;
  const search = new URLSearchParams({
    pa,
    pn: params.payeeName.trim() || 'RushiRaj Multiservices',
    cu: 'INR',
  });
  if (params.amount && params.amount > 0) {
    search.set('am', params.amount.toFixed(2));
  }
  if (params.note) {
    search.set('tn', params.note);
  }
  const uri = `upi://pay?${search.toString()}`;
  return QRCode.toDataURL(uri, { width: 140, margin: 1 });
}

export function exportLedgerToExcel(ledger: CustomerLedgerResult, fyLabel: string): void {
  let running = Number(ledger.opening_balance || 0);
  const rows = [
    {
      Date: '',
      Reference: 'OPENING',
      Type: 'Opening Balance',
      Description: `Opening Balance (${fyLabel})`,
      'Debit (₹)': '',
      'Credit (₹)': '',
      'Balance (₹)': running.toFixed(2),
    },
    ...ledger.entries.map((entry) => {
      running = Math.round((running + Number(entry.debit || 0) - Number(entry.credit || 0)) * 100) / 100;
      return {
        Date: entry.entry_date,
        Reference: entry.reference_number,
        Type: entry.source_type.toUpperCase(),
        Description: entry.description,
        'Debit (₹)': entry.debit > 0 ? Number(entry.debit).toFixed(2) : '',
        'Credit (₹)': entry.credit > 0 ? Number(entry.credit).toFixed(2) : '',
        'Balance (₹)': running.toFixed(2),
      };
    }),
  ];

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Customer Ledger');
  const safeCode = ledger.customer.customer_code.replace(/[^a-zA-Z0-9_-]/g, '_');
  XLSX.writeFile(wb, `${safeCode}_Ledger_${fyLabel.replace(/\s+/g, '_')}.xlsx`);
}

export function exportReportSheetsToExcel(params: {
  fileName: string;
  sheets: Array<{ name: string; rows: Array<Record<string, string | number>> }>;
}): void {
  const wb = XLSX.utils.book_new();
  for (const sheet of params.sheets) {
    const safeRows = sheet.rows.length > 0 ? sheet.rows : [{ Info: 'No records found for selected filters' }];
    const ws = XLSX.utils.json_to_sheet(safeRows);
    const safeSheetName = sheet.name.replace(/[\\/?*[\]:]/g, '_').slice(0, 31) || 'Report';
    XLSX.utils.book_append_sheet(wb, ws, safeSheetName);
  }
  const safeFile = params.fileName.replace(/[^a-zA-Z0-9_.-]/g, '_');
  XLSX.writeFile(wb, safeFile.endsWith('.xlsx') ? safeFile : `${safeFile}.xlsx`);
}
