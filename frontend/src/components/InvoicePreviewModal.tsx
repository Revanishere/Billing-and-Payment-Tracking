import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X } from 'lucide-react';
import { InvoiceDocument } from './InvoiceDocument';
import type { Customer, Invoice, InvoiceItem, InvoiceTemplate, Tenant } from '../types/database';

interface InvoicePreviewModalProps {
  open: boolean;
  onClose: () => void;
  invoice: Pick<
    Invoice,
    | 'invoice_number'
    | 'status'
    | 'invoice_date'
    | 'due_date'
    | 'subtotal'
    | 'discount_amount'
    | 'taxable_amount'
    | 'tax_enabled'
    | 'tax_label'
    | 'tax_rate'
    | 'tax_amount'
    | 'additional_charges'
    | 'grand_total'
    | 'received_amount'
    | 'outstanding_amount'
    | 'custom_fields_data'
    | 'notes'
    | 'terms_and_conditions'
  >;
  items: InvoiceItem[];
  tenant: Tenant;
  customer: Customer | null;
  template: InvoiceTemplate | null;
  financialYearLabel: string;
}

export function InvoicePreviewModal({
  open,
  onClose,
  invoice,
  items,
  tenant,
  customer,
  template,
  financialYearLabel,
}: InvoicePreviewModalProps) {
  const [copyLabel, setCopyLabel] = useState<'Customer Copy' | 'Office Copy'>('Customer Copy');
  const [zoomScale, setZoomScale] = useState<number>(0.85);

  useEffect(() => {
    if (!open) return;
    document.body.classList.add('has-a4-print-modal');
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.classList.remove('has-a4-print-modal');
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const handlePrint = () => {
    const originalTitle = document.title;
    const invNo = (invoice.invoice_number || 'Draft').replace(/[\\/:*?"<>|]+/g, '_');
    const custName = (customer?.customer_name || '').trim().replace(/[\\/:*?"<>|]+/g, '_').slice(0, 40);
    document.title = custName ? `Invoice_${invNo}_${custName}` : `Invoice_${invNo}`;

    let restored = false;
    const restoreTitle = () => {
      if (restored) return;
      restored = true;
      window.removeEventListener('afterprint', restoreTitle);
      document.title = originalTitle;
    };
    window.addEventListener('afterprint', restoreTitle);

    const triggerPrint = () => {
      try {
        window.focus();
        window.print();
      } catch (err) {
        console.error('Print execution failed:', err);
      } finally {
        setTimeout(restoreTitle, 15000);
      }
    };

    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => setTimeout(triggerPrint, 120)).catch(() => setTimeout(triggerPrint, 150));
    } else {
      setTimeout(triggerPrint, 150);
    }
  };

  return createPortal(
    <div className="modal-backdrop print-modal-backdrop" onClick={onClose}>
      <div className="modal-card modal-a4-preview" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header no-print">
          <div>
            <h3>A4 Invoice Preview &amp; PDF Print</h3>
            <p className="muted">Use your browser&apos;s Print &rarr; Save as PDF for exact A4 Marathi &amp; English vector output.</p>
          </div>
          <div className="btn-row">
            <select
              className="select-compact"
              style={{ width: 92 }}
              value={zoomScale}
              aria-label="Preview zoom"
              onChange={(e) => setZoomScale(Number(e.target.value))}
            >
              <option value={0.65}>65%</option>
              <option value={0.75}>75%</option>
              <option value={0.85}>85%</option>
              <option value={1}>100%</option>
            </select>
            <select
              className="select-compact"
              style={{ width: 150 }}
              value={copyLabel}
              onChange={(e) => setCopyLabel(e.target.value as 'Customer Copy' | 'Office Copy')}
            >
              <option value="Customer Copy">Customer Copy</option>
              <option value="Office Copy">Office Copy</option>
            </select>
            <button type="button" className="btn btn-primary" autoFocus onClick={handlePrint}>
              <Printer size={16} /> Print / Download A4 PDF
            </button>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close preview">
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="a4-preview-scroll" style={{ '--a4-zoom': zoomScale } as React.CSSProperties}>
          <InvoiceDocument
            invoice={invoice}
            items={items}
            tenant={tenant}
            customer={customer}
            template={template}
            financialYearLabel={financialYearLabel}
            copyLabel={copyLabel}
          />
        </div>
      </div>
    </div>,
    document.body
  );
}
