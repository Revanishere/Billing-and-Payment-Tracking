import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Search,
  FilePlus2,
  Eye,
  Edit3,
  IndianRupee,
  Copy,
  Ban,
  Printer,
  Trash2,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { formatDate, formatINR } from '../lib/formatters';
import { extractErrorMessage, isMissingRpcError } from '../lib/invoiceSaveHelpers';
import { useAuth } from '../contexts/AuthContext';
import { InvoicePreviewModal } from '../components/InvoicePreviewModal';
import { RecordPaymentModal } from '../components/RecordPaymentModal';
import type { Customer, Invoice, InvoiceItem, InvoiceStatus, InvoiceTemplate, Tenant } from '../types/database';

interface InvoicesPageProps {
  onCreateNew: () => void;
  onEditDraft: (invoiceId: string) => void;
  initialPreviewInvoice?: Invoice | null;
  onClearInitialPreview?: () => void;
  refreshTrigger?: number;
}

const STATUS_BADGE: Record<InvoiceStatus, string> = {
  draft: 'badge-neutral',
  issued: 'badge-info',
  partial: 'badge-amber',
  paid: 'badge-success',
  cancelled: 'badge-danger',
};

export function InvoicesPage({
  onCreateNew,
  onEditDraft,
  initialPreviewInvoice,
  onClearInitialPreview,
  refreshTrigger = 0,
}: InvoicesPageProps) {
  const { activeTenant, activeFinancialYear, activeRole } = useAuth();
  const canEdit = activeRole === 'owner' || activeRole === 'admin' || activeRole === 'accountant';
  const isAdmin = activeRole === 'owner' || activeRole === 'admin';

  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [templates, setTemplates] = useState<InvoiceTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [previewData, setPreviewData] = useState<{
    invoice: Invoice;
    items: InvoiceItem[];
    tenant: Tenant;
    customer: Customer | null;
    template: InvoiceTemplate | null;
  } | null>(null);
  const [paymentTarget, setPaymentTarget] = useState<Invoice | null>(null);

  const loadInvoices = useCallback(async () => {
    if (!supabase || !activeTenant || !activeFinancialYear) return;
    setLoading(true);
    setError(null);
    try {
      const [invRes, custRes, tplRes] = await Promise.all([
        supabase
          .from('invoices')
          .select('*, customer:customers(*)')
          .eq('tenant_id', activeTenant.id)
          .eq('financial_year_id', activeFinancialYear.id)
          .order('created_at', { ascending: false }),
        supabase.from('customers').select('*').eq('tenant_id', activeTenant.id),
        supabase.from('invoice_templates').select('*').eq('tenant_id', activeTenant.id),
      ]);

      if (invRes.error) throw invRes.error;
      if (custRes.error) throw custRes.error;
      if (tplRes.error) throw tplRes.error;

      setInvoices((invRes.data ?? []) as Invoice[]);
      setCustomers((custRes.data ?? []) as Customer[]);
      setTemplates((tplRes.data ?? []) as InvoiceTemplate[]);
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to load invoices'));
    } finally {
      setLoading(false);
    }
  }, [activeTenant, activeFinancialYear]);

  useEffect(() => {
    loadInvoices();
  }, [loadInvoices, refreshTrigger]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (statusFilter !== 'all' && inv.status !== statusFilter) return false;
      if (!q) return true;
      return (
        inv.invoice_number.toLowerCase().includes(q) ||
        (inv.customer?.customer_name ?? '').toLowerCase().includes(q) ||
        (inv.customer?.customer_code ?? '').toLowerCase().includes(q)
      );
    });
  }, [invoices, search, statusFilter]);

  const handleOpenPreview = useCallback(async (inv: Invoice) => {
    if (!supabase || !activeTenant) return;
    setError(null);
    try {
      const { data: itemsData, error: itemErr } = await supabase
        .from('invoice_items')
        .select('*')
        .eq('invoice_id', inv.id)
        .order('sort_order');
      if (itemErr) throw itemErr;

      // Issued invoices ALWAYS use their immutable snapshots if present!
      const snapTenant = inv.business_snapshot || activeTenant;
      const snapCustomer =
        inv.customer_snapshot || inv.customer || customers.find((c) => c.id === inv.customer_id) || null;
      const snapTemplate =
        inv.template_snapshot || templates.find((t) => t.id === inv.template_id) || null;

      setPreviewData({
        invoice: inv,
        items: (itemsData ?? []) as InvoiceItem[],
        tenant: snapTenant,
        customer: snapCustomer,
        template: snapTemplate,
      });
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to load invoice items'));
    }
  }, [activeTenant, customers, templates]);

  useEffect(() => {
    if (!initialPreviewInvoice) return;
    setStatusMsg(`Invoice ${initialPreviewInvoice.invoice_number} saved & issued! Opening A4 Print Preview...`);
    handleOpenPreview(initialPreviewInvoice);
    onClearInitialPreview?.();
  }, [initialPreviewInvoice, handleOpenPreview, onClearInitialPreview]);

  const handleDuplicate = async (inv: Invoice) => {
    if (!supabase || !canEdit) return;
    setError(null);
    try {
      const { data, error: rpcErr } = await supabase.rpc('duplicate_invoice_as_draft', {
        p_invoice_id: inv.id,
      });
      if (rpcErr) throw rpcErr;
      setStatusMsg(`Duplicated ${inv.invoice_number} into new draft ${(data as Invoice).invoice_number}.`);
      await loadInvoices();
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to duplicate invoice'));
    }
  };

  const handleCancelInvoice = async (inv: Invoice) => {
    if (!supabase || !isAdmin) return;
    const reason = window.prompt(`Enter cancellation reason for ${inv.invoice_number} (creates a Credit Note):`);
    if (!reason || !reason.trim()) return;
    setError(null);
    try {
      const { error: rpcErr } = await supabase.rpc('cancel_invoice_with_credit_note', {
        p_invoice_id: inv.id,
        p_reason: reason.trim(),
      });
      if (rpcErr) throw rpcErr;
      setStatusMsg(`Invoice ${inv.invoice_number} cancelled with offsetting Credit Note.`);
      await loadInvoices();
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to cancel invoice'));
    }
  };

  const handleDeleteInvoice = async (inv: Invoice) => {
    if (!supabase || !activeTenant) return;
    const isDraft = inv.status === 'draft';
    if (isDraft && !canEdit) return;
    if (!isDraft && !isAdmin) return;

    const confirmText = isDraft
      ? `Delete draft ${inv.invoice_number}? This cannot be undone.`
      : `Delete ${inv.status.toUpperCase()} invoice ${inv.invoice_number}? This will permanently remove the invoice, its linked payments/credit notes, and update Customer Ledger & Dashboard totals.`;
    if (!window.confirm(confirmText)) return;

    setError(null);
    setStatusMsg(null);

    try {
      const { error: rpcErr } = await supabase.rpc('delete_invoice_or_draft', {
        p_invoice_id: inv.id,
        p_reason: isDraft ? 'Draft discarded' : 'Deleted from All Invoices register',
      });

      if (rpcErr) {
        if (isMissingRpcError(rpcErr)) {
          if (isDraft) {
            const { error: delErr } = await supabase
              .from('invoices')
              .delete()
              .eq('id', inv.id)
              .eq('tenant_id', activeTenant.id)
              .eq('status', 'draft');
            if (delErr) throw delErr;
          } else {
            throw new Error(
              'Database delete function is not installed yet. Run database/migrations/011_delete_invoice_rpc.sql (or schema_all.sql) in Supabase SQL Editor, then retry.'
            );
          }
        } else {
          throw rpcErr;
        }
      }

      try {
        const key = `rrm_unsaved_invoice_${activeTenant.id}`;
        const raw = localStorage.getItem(key);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed?.currentDraftId === inv.id) {
            localStorage.removeItem(key);
          }
        }
      } catch {
        // ignore storage errors
      }

      setStatusMsg(`Deleted ${isDraft ? 'draft' : 'invoice'} ${inv.invoice_number}.`);
      await loadInvoices();
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to delete invoice'));
    }
  };

  return (
    <div className="stack-lg">
      <div className="toolbar">
        <div className="search-box">
          <Search size={16} />
          <input
            type="search"
            placeholder="Search by invoice #, customer name, or CUST code..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="btn-row">
          <select
            className="select-compact"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="all">All Statuses</option>
            <option value="draft">Draft</option>
            <option value="issued">Issued</option>
            <option value="partial">Partial</option>
            <option value="paid">Paid</option>
            <option value="cancelled">Cancelled</option>
          </select>

          {canEdit && (
            <button type="button" className="btn btn-primary" onClick={onCreateNew}>
              <FilePlus2 size={16} /> Create New Invoice
            </button>
          )}
        </div>
      </div>

      {statusMsg && <div className="alert alert-success">{statusMsg}</div>}
      {error && <div className="alert alert-error">{error}</div>}

      <div className="card">
        {loading ? (
          <div className="empty-state">Loading billing register...</div>
        ) : filtered.length === 0 ? (
          <div className="empty-state">
            <p>No invoices found in {activeFinancialYear?.label}.</p>
            {canEdit && (
              <button type="button" className="btn btn-primary" onClick={onCreateNew}>
                <FilePlus2 size={15} /> Create First Invoice
              </button>
            )}
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Invoice #</th>
                  <th>Customer / School</th>
                  <th>Date</th>
                  <th>Due Date</th>
                  <th className="num">Amount</th>
                  <th className="num">Received</th>
                  <th className="num">Outstanding</th>
                  <th>Status</th>
                  <th className="num">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((inv) => (
                  <tr key={inv.id}>
                    <td>
                      <code>{inv.invoice_number}</code>
                      <div className="muted-sm">{inv.template_category.replace('_', ' ')}</div>
                    </td>
                    <td>
                      <strong>{inv.customer?.customer_name ?? 'Customer'}</strong>
                      {inv.customer?.customer_code && (
                        <div className="muted-sm">{inv.customer.customer_code}</div>
                      )}
                    </td>
                    <td>{formatDate(inv.invoice_date)}</td>
                    <td>{formatDate(inv.due_date)}</td>
                    <td className="num">{formatINR(inv.grand_total)}</td>
                    <td className="num">{formatINR(inv.received_amount)}</td>
                    <td className="num">
                      <strong>{formatINR(inv.outstanding_amount)}</strong>
                    </td>
                    <td>
                      <span className={`badge ${STATUS_BADGE[inv.status] ?? 'badge-neutral'}`}>
                        {inv.status.toUpperCase()}
                      </span>
                    </td>
                    <td className="num">
                      <div className="btn-row-end">
                        <button
                          type="button"
                          className="icon-btn"
                          title="Preview & Print A4 PDF"
                          onClick={() => handleOpenPreview(inv)}
                        >
                          {inv.status === 'draft' ? <Eye size={15} /> : <Printer size={15} />}
                        </button>

                        {canEdit && inv.status === 'draft' && (
                          <button
                            type="button"
                            className="icon-btn"
                            title="Edit Draft"
                            onClick={() => onEditDraft(inv.id)}
                          >
                            <Edit3 size={15} />
                          </button>
                        )}

                        {canEdit && (inv.status === 'issued' || inv.status === 'partial') && (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => setPaymentTarget(inv)}
                          >
                            <IndianRupee size={13} /> Pay
                          </button>
                        )}

                        {canEdit && (
                          <button
                            type="button"
                            className="icon-btn"
                            title="Duplicate as New Draft"
                            onClick={() => handleDuplicate(inv)}
                          >
                            <Copy size={15} />
                          </button>
                        )}

                        {isAdmin && (inv.status === 'issued' || inv.status === 'partial') && (
                          <button
                            type="button"
                            className="icon-btn"
                            title="Cancel Invoice via Credit Note"
                            onClick={() => handleCancelInvoice(inv)}
                          >
                            <Ban size={15} />
                          </button>
                        )}

                        {((inv.status === 'draft' && canEdit) || (inv.status !== 'draft' && isAdmin)) && (
                          <button
                            type="button"
                            className="icon-btn icon-btn-danger"
                            title={inv.status === 'draft' ? 'Delete Draft' : 'Delete Invoice'}
                            aria-label={`Delete ${inv.invoice_number}`}
                            onClick={() => handleDeleteInvoice(inv)}
                          >
                            <Trash2 size={15} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {previewData && (
        <InvoicePreviewModal
          open={Boolean(previewData)}
          onClose={() => setPreviewData(null)}
          invoice={previewData.invoice}
          items={previewData.items}
          tenant={previewData.tenant}
          customer={previewData.customer}
          template={previewData.template}
          financialYearLabel={activeFinancialYear?.label ?? ''}
        />
      )}

      <RecordPaymentModal
        open={Boolean(paymentTarget)}
        onClose={() => setPaymentTarget(null)}
        invoice={paymentTarget}
        onSaved={() => {
          setStatusMsg('Payment recorded and Customer Ledger & Dashboard updated.');
          loadInvoices();
        }}
      />
    </div>
  );
}
