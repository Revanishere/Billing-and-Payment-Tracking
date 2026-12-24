import { useEffect, useState } from 'react';
import { BrandLogo } from './BrandLogo';
import { formatDate, formatINR } from '../lib/formatters';
import { numberToIndianWords, resolveTemplateConfig } from '../lib/invoiceMath';
import { resolveInvoiceDocumentHeading } from '../lib/invoiceSaveHelpers';
import { generateUpiQrDataUrl } from '../lib/exportHelpers';
import type { Customer, Invoice, InvoiceItem, InvoiceTemplate, Tenant } from '../types/database';

interface InvoiceDocumentProps {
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
  copyLabel?: string;
}

export function InvoiceDocument({
  invoice,
  items,
  tenant,
  customer,
  template,
  financialYearLabel,
  copyLabel = 'Customer Copy',
}: InvoiceDocumentProps) {
  const cfg = resolveTemplateConfig(template);
  const primary = template?.color_palette?.primary || tenant.brand_primary_color || '#1e3a8a';
  const accent = template?.color_palette?.accent || tenant.brand_accent_color || '#0f766e';
  const layout = template?.layout_style || 'classic_memo';
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);

  const payableAmount =
    invoice.status === 'draft'
      ? invoice.grand_total
      : Math.max(0, invoice.outstanding_amount || invoice.grand_total);

  useEffect(() => {
    let active = true;
    if (cfg.show_qr && tenant.upi_id?.trim()) {
      generateUpiQrDataUrl({
        upiId: tenant.upi_id,
        payeeName: tenant.upi_payee_name || tenant.name,
        amount: payableAmount,
        note: invoice.invoice_number,
      })
        .then((url) => {
          if (active) setQrDataUrl(url);
        })
        .catch(() => {
          if (active) setQrDataUrl(null);
        });
    } else {
      setQrDataUrl(null);
    }
    return () => {
      active = false;
    };
  }, [cfg.show_qr, tenant.upi_id, tenant.upi_payee_name, tenant.name, payableAmount, invoice.invoice_number]);

  const filledCustomFields = cfg.fields.filter((f) => {
    const val = invoice.custom_fields_data?.[f.key];
    return val !== undefined && val !== null && String(val).trim() !== '';
  });

  const bank = tenant.bank_details;
  const hasBank = Boolean(bank?.bank_name || bank?.account_number || bank?.ifsc_code);
  const heading = resolveInvoiceDocumentHeading(invoice, cfg);

  return (
    <div className={`a4-sheet layout-${layout}`} style={{ '--doc-primary': primary, '--doc-accent': accent } as React.CSSProperties}>
      {/* Top Header */}
      <div className="a4-header">
        <div className="a4-brand-left">
          <BrandLogo logoUrl={tenant.logo_url} businessName={tenant.name} size={62} />
          <div>
            <h1>{tenant.name}</h1>
            {tenant.tagline && <div className="a4-tagline">{tenant.tagline}</div>}
            {tenant.address && <div className="a4-contact">{tenant.address}</div>}
            <div className="a4-contact">
              {[
                tenant.phone ? `Ph: ${tenant.phone}` : '',
                tenant.email ? `Email: ${tenant.email}` : '',
                tenant.gstin ? `GSTIN: ${tenant.gstin}` : '',
              ]
                .filter(Boolean)
                .join('  |  ')}
            </div>
          </div>
        </div>

        <div className="a4-title-right">
          <span className="a4-copy-pill">
            {copyLabel}
          </span>
          <div className="a4-doc-title">
            {heading.titleEn}
          </div>
          {heading.titleMr && <div className="a4-doc-title-mr">{heading.titleMr}</div>}
          {cfg.subtitle && <div className="a4-subtitle">{cfg.subtitle}</div>}
        </div>
      </div>

      {/* Meta & Customer Grid: Bill To on Left, Invoice/Bill Details on Right */}
      <div className="a4-meta-grid">
        <div className="a4-box">
          <div className="a4-box-head">
            Bill To / ग्राहक तपशील
          </div>
          <div className="a4-box-body">
            {customer ? (
              <>
                <div className="a4-cust-name">{customer.customer_name}</div>
                {customer.school_or_organization && <div>{customer.school_or_organization}</div>}
                <div className="a4-muted-line">
                  Customer ID: <strong>{customer.customer_code}</strong>
                  {cfg.show_udise && customer.udise_code ? `  |  UDISE: ${customer.udise_code}` : ''}
                </div>
                {(customer.address || customer.city || customer.district) && (
                  <div>
                    {[customer.address, customer.city, customer.district, customer.state, customer.pincode]
                      .filter(Boolean)
                      .join(', ')}
                  </div>
                )}
                <div className="a4-muted-line">
                  {[
                    customer.contact_person ? `Attn: ${customer.contact_person}` : '',
                    customer.phone ? `Ph: ${customer.phone}` : '',
                    customer.gstin ? `GSTIN: ${customer.gstin}` : '',
                  ]
                    .filter(Boolean)
                    .join('  |  ')}
                </div>
              </>
            ) : (
              <div className="a4-muted-line">No customer selected</div>
            )}
          </div>
        </div>

        <div className="a4-box">
          <div className="a4-box-head">
            Invoice Details / बिल तपशील
          </div>
          <div className="a4-box-body a4-kv-grid">
            <span>{heading.isReceived ? 'Bill No:' : 'Estimate No:'}</span>
            <strong>{invoice.invoice_number}</strong>
            <span>{heading.isReceived ? 'Bill Date:' : 'Estimate Date:'}</span>
            <strong>{formatDate(invoice.invoice_date)}</strong>
            <span>Due Date:</span>
            <strong>{formatDate(invoice.due_date)}</strong>
            <span>Financial Year:</span>
            <strong>{financialYearLabel}</strong>
            <span>Status:</span>
            <strong style={{ textTransform: 'uppercase' }}>{invoice.status}</strong>
          </div>
        </div>
      </div>

      {/* Dynamic Service / School Info Fields */}
      {filledCustomFields.length > 0 && (
        <div className="a4-custom-fields">
          {filledCustomFields.map((f) => (
            <div key={f.key} className="a4-custom-field-item">
              <span className="a4-cf-label">
                {f.label}
                {f.label_mr ? ` (${f.label_mr})` : ''}:
              </span>
              <strong>{String(invoice.custom_fields_data[f.key])}</strong>
            </div>
          ))}
        </div>
      )}

      {/* Line Items Table: # | Description | Rate | Quantity/Periods | Amount */}
      <table className="a4-table">
        <thead>
          <tr>
            <th style={{ width: 38, textAlign: 'center' }}>#</th>
            <th>{cfg.columns.description_label || 'Description'}</th>
            <th className="num" style={{ width: 105 }}>{cfg.columns.rate_label || 'Rate (₹)'}</th>
            <th className="num" style={{ width: 120 }}>{cfg.columns.quantity_label || 'Quantity / Periods'}</th>
            {invoice.tax_enabled && cfg.columns.show_taxable && <th style={{ width: 70 }}>Taxable</th>}
            <th className="num" style={{ width: 120 }}>{cfg.columns.amount_label || 'Amount (₹)'}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, idx) => (
            <tr key={idx}>
              <td style={{ textAlign: 'center' }}>{idx + 1}</td>
              <td>
                <div>{item.description}</div>
                {cfg.columns.show_remarks && item.remarks?.trim() && (
                  <div className="a4-muted-cell">{item.remarks}</div>
                )}
              </td>
              <td className="num">{formatINR(item.rate)}</td>
              <td className="num">{item.quantity}</td>
              {invoice.tax_enabled && cfg.columns.show_taxable && <td>{item.is_taxable ? 'Yes' : 'No'}</td>}
              <td className="num">
                <strong>{formatINR(item.amount)}</strong>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Totals & Words */}
      <div className="a4-summary-row">
        <div className="a4-words-box">
          <div className="a4-words-label">Amount in Words / अक्षरी रक्कम:</div>
          <div className="a4-words-val">{numberToIndianWords(invoice.grand_total)}</div>
          {invoice.notes && (
            <div style={{ marginTop: 8 }}>
              <div className="a4-words-label">Notes / टीप:</div>
              <div>{invoice.notes}</div>
            </div>
          )}
        </div>

        <table className="a4-totals-table">
          <tbody>
            <tr>
              <td>Subtotal</td>
              <td className="num">{formatINR(invoice.subtotal)}</td>
            </tr>
            {Number(invoice.discount_amount) > 0 && (
              <tr>
                <td>Discount</td>
                <td className="num">- {formatINR(invoice.discount_amount)}</td>
              </tr>
            )}
            {invoice.tax_enabled && (
              <>
                <tr>
                  <td>Taxable Amount</td>
                  <td className="num">{formatINR(invoice.taxable_amount)}</td>
                </tr>
                <tr>
                  <td>
                    {invoice.tax_label} ({invoice.tax_rate}%)
                  </td>
                  <td className="num">{formatINR(invoice.tax_amount)}</td>
                </tr>
              </>
            )}
            {Number(invoice.additional_charges) > 0 && (
              <tr>
                <td>Additional Charges</td>
                <td className="num">{formatINR(invoice.additional_charges)}</td>
              </tr>
            )}
            <tr className="a4-grand-row">
              <td>Grand Total</td>
              <td className="num">{formatINR(invoice.grand_total)}</td>
            </tr>
            {invoice.status !== 'draft' && (
              <>
                <tr>
                  <td>Received Amount</td>
                  <td className="num">{formatINR(invoice.received_amount)}</td>
                </tr>
                <tr>
                  <td>
                    <strong>Balance Due</strong>
                  </td>
                  <td className="num">
                    <strong>{formatINR(invoice.outstanding_amount)}</strong>
                  </td>
                </tr>
              </>
            )}
          </tbody>
        </table>
      </div>

      {/* Payment Info, QR Code, Terms, Signatory */}
      <div className="a4-footer-grid">
        <div className="a4-bank-terms">
          {cfg.show_bank_details && hasBank && (
            <div className="a4-footer-block">
              <strong>Bank Details:</strong>
              <div>
                {[
                  bank.bank_name ? `Bank: ${bank.bank_name}` : '',
                  bank.account_name ? `A/c Name: ${bank.account_name}` : '',
                  bank.account_number ? `A/c No: ${bank.account_number}` : '',
                  bank.ifsc_code ? `IFSC: ${bank.ifsc_code}` : '',
                  bank.branch ? `Branch: ${bank.branch}` : '',
                ]
                  .filter(Boolean)
                  .join(' | ')}
              </div>
            </div>
          )}

          {tenant.payment_instructions && (
            <div className="a4-footer-block">
              <strong>Payment Instructions:</strong>
              <div>{tenant.payment_instructions}</div>
            </div>
          )}

          {(invoice.terms_and_conditions || tenant.terms_and_conditions) && (
            <div className="a4-footer-block">
              <strong>Terms &amp; Conditions:</strong>
              <div style={{ whiteSpace: 'pre-line' }}>
                {(invoice.terms_and_conditions || tenant.terms_and_conditions).replace(/\\n/g, '\n')}
              </div>
            </div>
          )}
        </div>

        <div className="a4-qr-sig">
          {qrDataUrl && (
            <div className="a4-qr-box">
              <img src={qrDataUrl} alt="UPI Payment QR Code" width={110} height={110} />
              <div className="a4-muted-line">Scan to Pay via UPI</div>
              <div className="a4-muted-line">{tenant.upi_id}</div>
            </div>
          )}

          <div className="a4-signature-box">
            <div className="a4-sig-line" />
            <strong>{tenant.authorized_signatory || 'Authorized Signatory'}</strong>
            <div className="a4-muted-line">For {tenant.name}</div>
            <div className="a4-computer-note">
              This is a computer-generated invoice, so signature is not necessary.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
