import React, { useState } from 'react';
import { X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { validateCustomerInput } from '../lib/formatters';
import { useAuth } from '../contexts/AuthContext';
import type { Customer, CustomerInput } from '../types/database';

interface QuickCustomerModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (customer: Customer) => void;
}

export function QuickCustomerModal({ open, onClose, onCreated }: QuickCustomerModalProps) {
  const { activeTenant, user } = useAuth();
  const [form, setForm] = useState<CustomerInput>({
    customer_name: '',
    school_or_organization: '',
    udise_code: '',
    contact_person: '',
    phone: '',
    alternate_phone: '',
    email: '',
    address: '',
    city: '',
    district: '',
    state: 'Maharashtra',
    pincode: '',
    gstin: '',
    opening_balance: 0,
    notes: '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !activeTenant) return;
    const errMsg = validateCustomerInput(form);
    if (errMsg) {
      setError(errMsg);
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const { data, error: insErr } = await supabase
        .from('customers')
        .insert({
          tenant_id: activeTenant.id,
          customer_code: '',
          customer_name: form.customer_name.trim(),
          school_or_organization: form.school_or_organization.trim(),
          udise_code: form.udise_code.trim(),
          contact_person: form.contact_person.trim(),
          phone: form.phone.trim(),
          alternate_phone: '',
          email: form.email.trim(),
          address: form.address.trim(),
          city: form.city.trim(),
          district: form.district.trim(),
          state: form.state.trim(),
          pincode: '',
          gstin: form.gstin.trim().toUpperCase(),
          opening_balance: Number(form.opening_balance || 0),
          notes: '',
          created_by: user?.id ?? null,
        })
        .select('*')
        .single();

      if (insErr) throw insErr;

      await supabase.from('audit_logs').insert({
        tenant_id: activeTenant.id,
        actor_id: user?.id ?? null,
        entity_type: 'customer',
        entity_id: data.id,
        action: 'created',
        summary: `Created customer ${data.customer_code} from invoice builder`,
      });

      onCreated(data as Customer);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create customer');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h3>Add New School / Customer</h3>
            <p className="muted">Immediately links to the selected invoice and cloud directory.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        {error && <div className="alert alert-error">{error}</div>}

        <form onSubmit={handleSubmit} className="form-grid">
          <div className="grid-2">
            <label className="field">
              <span>School / Customer Name *</span>
              <input
                type="text"
                required
                value={form.customer_name}
                onChange={(e) => setForm({ ...form, customer_name: e.target.value })}
                placeholder="e.g. श्री शिवाजी विद्यालय"
              />
            </label>
            <label className="field">
              <span>Organization / Sanstha</span>
              <input
                type="text"
                value={form.school_or_organization}
                onChange={(e) => setForm({ ...form, school_or_organization: e.target.value })}
              />
            </label>
          </div>

          <div className="grid-3">
            <label className="field">
              <span>Phone</span>
              <input
                type="tel"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
              />
            </label>
            <label className="field">
              <span>Email</span>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </label>
            <label className="field">
              <span>UDISE Code</span>
              <input
                type="text"
                value={form.udise_code}
                onChange={(e) => setForm({ ...form, udise_code: e.target.value })}
              />
            </label>
          </div>

          <div className="grid-3">
            <label className="field">
              <span>Address</span>
              <input
                type="text"
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
              />
            </label>
            <label className="field">
              <span>City / Taluka</span>
              <input
                type="text"
                value={form.city}
                onChange={(e) => setForm({ ...form, city: e.target.value })}
              />
            </label>
            <label className="field">
              <span>District</span>
              <input
                type="text"
                value={form.district}
                onChange={(e) => setForm({ ...form, district: e.target.value })}
              />
            </label>
          </div>

          <div className="form-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving...' : 'Create & Select Customer'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
