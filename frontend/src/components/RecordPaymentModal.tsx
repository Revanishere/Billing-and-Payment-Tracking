import React, { useEffect, useState } from 'react';
import { IndianRupee, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { formatINR } from '../lib/formatters';
import { useAuth } from '../contexts/AuthContext';
import type { Invoice, PaymentMethod } from '../types/database';

interface RecordPaymentModalProps {
  open: boolean;
  onClose: () => void;
  invoice: Invoice | null;
  customerId?: string;
  customerName?: string;
  onSaved: () => void;
}

export function RecordPaymentModal({
  open,
  onClose,
  invoice,
  customerId,
  customerName,
  onSaved,
}: RecordPaymentModalProps) {
  const { activeTenant, activeFinancialYear } = useAuth();
  const [amount, setAmount] = useState<number>(0);
  const [paymentDate, setPaymentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [method, setMethod] = useState<PaymentMethod>('upi');
  const [reference, setReference] = useState('');
  const [remarks, setRemarks] = useState('');
  const [isAdvance, setIsAdvance] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setAmount(invoice ? Number(invoice.outstanding_amount || 0) : 0);
      setIsAdvance(!invoice);
      setReference('');
      setRemarks('');
      setError(null);
    }
  }, [open, invoice]);

  if (!open) return null;

  const targetCustomerId = invoice?.customer_id ?? customerId ?? '';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !activeTenant || !activeFinancialYear || !targetCustomerId) return;
    setError(null);
    setSaving(true);
    try {
      const { error: rpcErr } = await supabase.rpc('record_payment', {
        p_tenant_id: activeTenant.id,
        p_financial_year_id: activeFinancialYear.id,
        p_customer_id: targetCustomerId,
        p_invoice_id: invoice ? invoice.id : null,
        p_payment_date: paymentDate,
        p_amount: Number(amount),
        p_payment_method: method,
        p_transaction_reference: reference.trim(),
        p_remarks: remarks.trim(),
        p_is_advance: isAdvance,
      });
      if (rpcErr) throw rpcErr;
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record payment');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ maxWidth: 540 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h3>
              <IndianRupee size={17} style={{ verticalAlign: 'text-bottom' }} /> Record Payment
            </h3>
            <p className="muted">
              {invoice
                ? `Invoice ${invoice.invoice_number} · Outstanding: ${formatINR(invoice.outstanding_amount)}`
                : `Advance / On-Account Payment for ${customerName ?? 'Customer'}`}
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        {error && <div className="alert alert-error">{error}</div>}

        <form onSubmit={handleSubmit} className="form-grid">
          <div className="grid-2">
            <label className="field">
              <span>Payment Amount (₹) *</span>
              <input
                type="number"
                required
                min="0.01"
                max={invoice ? Number(invoice.outstanding_amount) : undefined}
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(Number(e.target.value))}
              />
            </label>

            <label className="field">
              <span>Payment Date *</span>
              <input
                type="date"
                required
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
              />
            </label>
          </div>

          <div className="grid-2">
            <label className="field">
              <span>Payment Method *</span>
              <select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
                <option value="upi">UPI</option>
                <option value="cash">Cash</option>
                <option value="bank_transfer">Bank Transfer (NEFT / IMPS / RTGS)</option>
                <option value="cheque">Cheque</option>
              </select>
            </label>

            <label className="field">
              <span>Transaction / UTR / Cheque Ref</span>
              <input
                type="text"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="Optional reference number"
              />
            </label>
          </div>

          <label className="field">
            <span>Remarks / Installment Note</span>
            <input
              type="text"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="e.g. 1st Installment received"
            />
          </label>

          {!invoice && (
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={isAdvance}
                onChange={(e) => setIsAdvance(e.target.checked)}
              />
              <span>Mark as Advance Payment</span>
            </label>
          )}

          <div className="form-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Recording...' : 'Save Payment & Update Ledger'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
