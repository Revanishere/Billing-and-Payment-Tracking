import React, { useState } from 'react';
import { Save, Plus, CalendarCheck, ShieldAlert } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import { BrandLogo } from '../components/BrandLogo';

export function SettingsPage() {
  const { activeTenant, activeRole, financialYears, refreshWorkspace } = useAuth();
  const isAdmin = activeRole === 'owner' || activeRole === 'admin';

  const [name, setName] = useState(activeTenant?.name ?? '');
  const [tagline, setTagline] = useState(activeTenant?.tagline ?? '');
  const [phone, setPhone] = useState(activeTenant?.phone ?? '');
  const [email, setEmail] = useState(activeTenant?.email ?? '');
  const [address, setAddress] = useState(activeTenant?.address ?? '');
  const [gstin, setGstin] = useState(activeTenant?.gstin ?? '');
  const [primaryColor, setPrimaryColor] = useState(activeTenant?.brand_primary_color ?? '#1e3a8a');
  const [accentColor, setAccentColor] = useState(activeTenant?.brand_accent_color ?? '#0f766e');

  const [upiId, setUpiId] = useState(activeTenant?.upi_id ?? '');
  const [upiPayee, setUpiPayee] = useState(activeTenant?.upi_payee_name ?? '');
  const [bankName, setBankName] = useState(activeTenant?.bank_details?.bank_name ?? '');
  const [accountName, setAccountName] = useState(activeTenant?.bank_details?.account_name ?? '');
  const [accountNumber, setAccountNumber] = useState(activeTenant?.bank_details?.account_number ?? '');
  const [ifsc, setIfsc] = useState(activeTenant?.bank_details?.ifsc_code ?? '');
  const [branch, setBranch] = useState(activeTenant?.bank_details?.branch ?? '');
  const [paymentInstructions, setPaymentInstructions] = useState(activeTenant?.payment_instructions ?? '');
  const [terms, setTerms] = useState(() => (activeTenant?.terms_and_conditions ?? '').replace(/\\n/g, '\n'));
  const [signatory, setSignatory] = useState(activeTenant?.authorized_signatory ?? '');

  // Tax disabled by default unless explicitly configured
  const [taxEnabled, setTaxEnabled] = useState(activeTenant?.tax_config?.enabled ?? false);
  const [taxLabel, setTaxLabel] = useState(activeTenant?.tax_config?.tax_label ?? 'GST');
  const [taxRate, setTaxRate] = useState(activeTenant?.tax_config?.default_rate ?? 0);

  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Add new Financial Year form
  const [newFyCode, setNewFyCode] = useState('');
  const [newFyStart, setNewFyStart] = useState('');
  const [newFyEnd, setNewFyEnd] = useState('');
  const [newFyPrefix, setNewFyPrefix] = useState('INV');

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !activeTenant || !isAdmin) return;
    setSaving(true);
    setStatusMsg(null);
    setErrorMsg(null);

    try {
      const { error } = await supabase
        .from('tenants')
        .update({
          name: name.trim(),
          tagline: tagline.trim(),
          phone: phone.trim(),
          email: email.trim(),
          address: address.trim(),
          gstin: gstin.trim().toUpperCase(),
          brand_primary_color: primaryColor,
          brand_accent_color: accentColor,
          upi_id: upiId.trim(),
          upi_payee_name: upiPayee.trim(),
          bank_details: {
            bank_name: bankName.trim(),
            account_name: accountName.trim(),
            account_number: accountNumber.trim(),
            ifsc_code: ifsc.trim().toUpperCase(),
            branch: branch.trim(),
          },
          payment_instructions: paymentInstructions.trim(),
          terms_and_conditions: terms.trim(),
          authorized_signatory: signatory.trim(),
          tax_config: {
            enabled: taxEnabled,
            tax_label: taxLabel.trim() || 'GST',
            default_rate: taxEnabled ? Number(taxRate || 0) : 0,
            gst_mode: 'exclusive',
          },
        })
        .eq('id', activeTenant.id);

      if (error) throw error;
      await refreshWorkspace();
      setStatusMsg('Business, branding, bank, and tax settings saved to cloud.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateFinancialYear = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !activeTenant || !isAdmin) return;
    setErrorMsg(null);
    setStatusMsg(null);

    if (!newFyCode.trim() || !newFyStart || !newFyEnd) {
      setErrorMsg('Financial Year code, start date, and end date are required.');
      return;
    }
    if (newFyEnd < newFyStart) {
      setErrorMsg('Financial Year end date must be on or after start date.');
      return;
    }

    try {
      const { error } = await supabase.from('financial_years').insert({
        tenant_id: activeTenant.id,
        code: newFyCode.trim(),
        label: `FY ${newFyCode.trim()}`,
        start_date: newFyStart,
        end_date: newFyEnd,
        invoice_prefix: newFyPrefix.trim() || 'INV',
        is_active: false,
      });
      if (error) throw error;
      setNewFyCode('');
      setNewFyStart('');
      setNewFyEnd('');
      await refreshWorkspace();
      setStatusMsg('New Financial Year added.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create Financial Year');
    }
  };

  const handleSetDefaultFy = async (fyId: string) => {
    if (!supabase || !activeTenant || !isAdmin) return;
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const { error: resetErr } = await supabase
        .from('financial_years')
        .update({ is_active: false })
        .eq('tenant_id', activeTenant.id);
      if (resetErr) throw resetErr;

      const { error: setErr } = await supabase
        .from('financial_years')
        .update({ is_active: true })
        .eq('tenant_id', activeTenant.id)
        .eq('id', fyId);
      if (setErr) throw setErr;

      await refreshWorkspace();
      setStatusMsg('Default Financial Year updated.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update default Financial Year');
    }
  };

  return (
    <div className="stack-lg">
      {!isAdmin && (
        <div className="alert alert-error">
          <ShieldAlert size={16} /> Only Tenant Owners or Admins can modify business and tax configuration.
        </div>
      )}
      {statusMsg && <div className="alert alert-success">{statusMsg}</div>}
      {errorMsg && <div className="alert alert-error">{errorMsg}</div>}

      <form onSubmit={handleSaveSettings} className="stack-lg">
        <section className="card">
          <div className="card-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <BrandLogo logoUrl={activeTenant?.logo_url} businessName={name || activeTenant?.name} size={48} />
              <div>
                <h3>Business Branding &amp; Invoice Header</h3>
                <p className="muted">
                  Uses custom logo if uploaded, or <code>public/rushiraj-logo.png</code>, or the bell placeholder.
                </p>
              </div>
            </div>
          </div>

          <div className="form-grid">
            <div className="grid-2">
              <label className="field">
                <span>Business Name *</span>
                <input type="text" required disabled={!isAdmin} value={name} onChange={(e) => setName(e.target.value)} />
              </label>
              <label className="field">
                <span>Tagline</span>
                <input type="text" disabled={!isAdmin} value={tagline} onChange={(e) => setTagline(e.target.value)} />
              </label>
            </div>

            <div className="grid-3">
              <label className="field">
                <span>Phone</span>
                <input type="text" disabled={!isAdmin} value={phone} onChange={(e) => setPhone(e.target.value)} />
              </label>
              <label className="field">
                <span>Email</span>
                <input type="email" disabled={!isAdmin} value={email} onChange={(e) => setEmail(e.target.value)} />
              </label>
              <label className="field">
                <span>GSTIN (Optional)</span>
                <input type="text" disabled={!isAdmin} value={gstin} onChange={(e) => setGstin(e.target.value)} />
              </label>
            </div>

            <label className="field">
              <span>Business Address</span>
              <input type="text" disabled={!isAdmin} value={address} onChange={(e) => setAddress(e.target.value)} />
            </label>

            <div className="grid-3">
              <label className="field">
                <span>Primary Brand Color</span>
                <input type="color" disabled={!isAdmin} value={primaryColor} onChange={(e) => setPrimaryColor(e.target.value)} />
              </label>
              <label className="field">
                <span>Accent Color</span>
                <input type="color" disabled={!isAdmin} value={accentColor} onChange={(e) => setAccentColor(e.target.value)} />
              </label>
              <label className="field">
                <span>Authorized Signatory Title</span>
                <input type="text" disabled={!isAdmin} value={signatory} onChange={(e) => setSignatory(e.target.value)} />
              </label>
            </div>
          </div>
        </section>

        <section className="card">
          <div className="card-header">
            <div>
              <h3>Tax &amp; GST Configuration</h3>
              <p className="muted">GST is never applied automatically unless explicitly enabled and configured below.</p>
            </div>
          </div>

          <div className="form-grid">
            <label className="checkbox-row">
              <input
                type="checkbox"
                disabled={!isAdmin}
                checked={taxEnabled}
                onChange={(e) => setTaxEnabled(e.target.checked)}
              />
              <span>Enable configurable Tax / GST on taxable invoice items</span>
            </label>

            {taxEnabled && (
              <div className="grid-2">
                <label className="field">
                  <span>Tax Label</span>
                  <input type="text" disabled={!isAdmin} value={taxLabel} onChange={(e) => setTaxLabel(e.target.value)} />
                </label>
                <label className="field">
                  <span>Default Tax Rate (%)</span>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    disabled={!isAdmin}
                    value={taxRate}
                    onChange={(e) => setTaxRate(Number(e.target.value))}
                  />
                </label>
              </div>
            )}
          </div>
        </section>

        <section className="card">
          <div className="card-header">
            <div>
              <h3>Bank Details, UPI QR &amp; Invoice Terms</h3>
              <p className="muted">Printed on A4 Cash Memos and PDFs</p>
            </div>
          </div>

          <div className="form-grid">
            <div className="grid-2">
              <label className="field">
                <span>UPI ID (for Payment QR)</span>
                <input type="text" disabled={!isAdmin} value={upiId} onChange={(e) => setUpiId(e.target.value)} placeholder="merchant@upi" />
              </label>
              <label className="field">
                <span>UPI Payee Name</span>
                <input type="text" disabled={!isAdmin} value={upiPayee} onChange={(e) => setUpiPayee(e.target.value)} />
              </label>
            </div>

            <div className="grid-3">
              <label className="field">
                <span>Bank Name</span>
                <input type="text" disabled={!isAdmin} value={bankName} onChange={(e) => setBankName(e.target.value)} />
              </label>
              <label className="field">
                <span>Account Holder Name</span>
                <input type="text" disabled={!isAdmin} value={accountName} onChange={(e) => setAccountName(e.target.value)} />
              </label>
              <label className="field">
                <span>Account Number</span>
                <input type="text" disabled={!isAdmin} value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)} />
              </label>
            </div>

            <div className="grid-2">
              <label className="field">
                <span>IFSC Code</span>
                <input type="text" disabled={!isAdmin} value={ifsc} onChange={(e) => setIfsc(e.target.value)} />
              </label>
              <label className="field">
                <span>Branch</span>
                <input type="text" disabled={!isAdmin} value={branch} onChange={(e) => setBranch(e.target.value)} />
              </label>
            </div>

            <label className="field">
              <span>Payment Instructions</span>
              <textarea rows={2} disabled={!isAdmin} value={paymentInstructions} onChange={(e) => setPaymentInstructions(e.target.value)} />
            </label>

            <label className="field">
              <span>Terms &amp; Conditions</span>
              <textarea rows={3} disabled={!isAdmin} value={terms} onChange={(e) => setTerms(e.target.value)} />
            </label>

            {isAdmin && (
              <div className="form-actions">
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  <Save size={15} /> {saving ? 'Saving...' : 'Save Business Settings'}
                </button>
              </div>
            )}
          </div>
        </section>
      </form>

      <section className="card">
        <div className="card-header">
          <div>
            <h3>Financial Year Management</h3>
            <p className="muted">Transactions and invoice sequences are strictly isolated per Financial Year.</p>
          </div>
        </div>

        <div className="table-wrap" style={{ marginBottom: 16 }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Period</th>
                <th>Prefix</th>
                <th>Next Invoice #</th>
                <th>Status</th>
                <th className="num">Action</th>
              </tr>
            </thead>
            <tbody>
              {financialYears.map((fy) => (
                <tr key={fy.id}>
                  <td>
                    <strong>{fy.label}</strong>{' '}
                    {fy.is_active && <span className="badge badge-info">Default</span>}
                  </td>
                  <td>{fy.start_date} to {fy.end_date}</td>
                  <td><code>{fy.invoice_prefix}</code></td>
                  <td><code>{fy.invoice_prefix}/{fy.code}/{String(fy.next_invoice_seq).padStart(4, '0')}</code></td>
                  <td>
                    <span className={`badge ${fy.is_closed ? 'badge-neutral' : 'badge-success'}`}>
                      {fy.is_closed ? 'Closed' : 'Open'}
                    </span>
                  </td>
                  <td className="num">
                    {isAdmin && !fy.is_active && !fy.is_closed && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => handleSetDefaultFy(fy.id)}
                      >
                        Set Default
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {isAdmin && (
          <form onSubmit={handleCreateFinancialYear} className="grid-4" style={{ alignItems: 'end' }}>
            <label className="field">
              <span>FY Code (e.g. 2027-28)</span>
              <input type="text" required value={newFyCode} onChange={(e) => setNewFyCode(e.target.value)} placeholder="2027-28" />
            </label>
            <label className="field">
              <span>Start Date</span>
              <input type="date" required value={newFyStart} onChange={(e) => setNewFyStart(e.target.value)} />
            </label>
            <label className="field">
              <span>End Date</span>
              <input type="date" required value={newFyEnd} onChange={(e) => setNewFyEnd(e.target.value)} />
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                type="text"
                className="input-prefix"
                value={newFyPrefix}
                onChange={(e) => setNewFyPrefix(e.target.value)}
                placeholder="INV"
                style={{ width: 80 }}
              />
              <button type="submit" className="btn btn-secondary">
                <Plus size={15} /> <CalendarCheck size={15} /> Add FY
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
