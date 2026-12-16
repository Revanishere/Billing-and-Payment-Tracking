import { useState } from 'react';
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

  if (!open) return null;

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="modal-backdrop print-modal-backdrop" onClick={onClose}>
      <div className="modal-card modal-a4-preview" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header no-print">
          <div>
            <h3>A4 Invoice Preview &amp; PDF Print</h3>
            <p className="muted">Use your browser's Print &rarr; Save as PDF for exact A4 Marathi &amp; English vector output.</p>
          </div>
          <div className="btn-row">
            <select
              className="select-compact"
              style={{ width: 150 }}
              value={copyLabel}
              onChange={(e) => setCopyLabel(e.target.value as 'Customer Copy' | 'Office Copy')}
            >
              <option value="Customer Copy">Customer Copy</option>
              <option value="Office Copy">Office Copy</option>
            </select>
            <button type="button" className="btn btn-primary" onClick={handlePrint}>
              <Printer size={16} /> Print / Download A4 PDF
            </button>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close preview">
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="a4-preview-scroll">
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
    </div>
  );
}
