import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Search, UserPlus, Edit3, Archive, RotateCcw, Phone, Mail, MapPin, Building, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { formatINR, validateCustomerInput } from '../lib/formatters';
import { useAuth } from '../contexts/AuthContext';
import type { Customer, CustomerInput } from '../types/database';

const EMPTY_CUSTOMER: CustomerInput = {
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
};

export function CustomersPage() {
  const { activeTenant, activeRole, user } = useAuth();
  const canEdit = activeRole === 'owner' || activeRole === 'admin' || activeRole === 'accountant';

  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'active' | 'all'>('active');
  const [error, setError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [form, setForm] = useState<CustomerInput>(EMPTY_CUSTOMER);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);

  const fetchCustomers = useCallback(async () => {
    if (!supabase || !activeTenant) return;
    setLoading(true);
    setError(null);
    try {
      const { data, error: fetchErr } = await supabase
        .from('customers')
        .select('*')
        .eq('tenant_id', activeTenant.id)
        .order('created_at', { ascending: false });

      if (fetchErr) throw fetchErr;
      setCustomers((data ?? []) as Customer[]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load customers');
    } finally {
      setLoading(false);
    }
  }, [activeTenant]);

  useEffect(() => {
    fetchCustomers();
  }, [fetchCustomers]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers.filter((c) => {
      if (statusFilter === 'active' && !c.is_active) return false;
      if (!q) return true;
      return (
        c.customer_name.toLowerCase().includes(q) ||
        c.customer_code.toLowerCase().includes(q) ||
        c.school_or_organization.toLowerCase().includes(q) ||
        (c.contact_person || '').toLowerCase().includes(q) ||
        c.udise_code.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.city.toLowerCase().includes(q)
      );
    });
  }, [customers, search, statusFilter]);

  const openCreateModal = () => {
    setEditingCustomer(null);
    setForm(EMPTY_CUSTOMER);
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (cust: Customer) => {
    setEditingCustomer(cust);
    setForm({
      customer_name: cust.customer_name,
      school_or_organization: cust.school_or_organization,
      udise_code: cust.udise_code,
      contact_person: cust.contact_person,
      phone: cust.phone,
      alternate_phone: cust.alternate_phone,
      email: cust.email,
      address: cust.address,
      city: cust.city,
      district: cust.district,
      state: cust.state,
      pincode: cust.pincode,
      gstin: cust.gstin,
      opening_balance: Number(cust.opening_balance ?? 0),
      notes: cust.notes,
    });
    setFormError(null);
    setModalOpen(true);
  };

  const handleSaveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !activeTenant) return;
    const validationErr = validateCustomerInput(form);
    if (validationErr) {
      setFormError(validationErr);
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      const payload = {
        tenant_id: activeTenant.id,
        customer_name: form.customer_name.trim(),
        school_or_organization: form.school_or_organization.trim(),
        udise_code: form.udise_code.trim(),
        contact_person: form.contact_person.trim(),
        phone: form.phone.trim(),
        alternate_phone: form.alternate_phone.trim(),
        email: form.email.trim(),
        address: form.address.trim(),
        city: form.city.trim(),
        district: form.district.trim(),
        state: form.state.trim(),
        pincode: form.pincode.trim(),
        gstin: form.gstin.trim().toUpperCase(),
        opening_balance: Number(form.opening_balance || 0),
        notes: form.notes.trim(),
      };

      if (editingCustomer) {
        const { error: upErr } = await supabase
          .from('customers')
          .update(payload)
          .eq('id', editingCustomer.id)
          .eq('tenant_id', activeTenant.id);
        if (upErr) throw upErr;

        await supabase.from('audit_logs').insert({
          tenant_id: activeTenant.id,
          actor_id: user?.id ?? null,
          entity_type: 'customer',
          entity_id: editingCustomer.id,
          action: 'updated',
          summary: `Updated customer ${editingCustomer.customer_code} (${payload.customer_name})`,
        });
      } else {
        const { data: created, error: insErr } = await supabase
          .from('customers')
          .insert({
            ...payload,
            customer_code: '', // Auto-assigned by DB trigger CUST-XXXX
            created_by: user?.id ?? null,
          })
          .select('*')
          .single();

        if (insErr) throw insErr;

        await supabase.from('audit_logs').insert({
          tenant_id: activeTenant.id,
          actor_id: user?.id ?? null,
          entity_type: 'customer',
          entity_id: created.id,
          action: 'created',
          summary: `Created customer ${created.customer_code} (${created.customer_name})`,
        });
      }

      setModalOpen(false);
      await fetchCustomers();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save customer');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (cust: Customer) => {
    if (!supabase || !activeTenant || !canEdit) return;
    try {
      const nextActive = !cust.is_active;
      const { error: upErr } = await supabase
        .from('customers')
        .update({ is_active: nextActive })
        .eq('id', cust.id)
        .eq('tenant_id', activeTenant.id);
      if (upErr) throw upErr;

      await supabase.from('audit_logs').insert({
        tenant_id: activeTenant.id,
        actor_id: user?.id ?? null,
        entity_type: 'customer',
        entity_id: cust.id,
        action: nextActive ? 'restored' : 'archived',
        summary: `${nextActive ? 'Restored' : 'Archived'} customer ${cust.customer_code}`,
      });

      await fetchCustomers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update customer status');
    }
  };

  return (
    <div className="stack-lg">
      <div className="toolbar">
        <div className="search-box">
          <Search size={16} />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by school, customer name, code (CUST-...), UDISE, phone, or city..."
          />
        </div>

        <div className="btn-row">
          <select
            className="select-compact"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'active' | 'all')}
          >
            <option value="active">Active Customers</option>
            <option value="all">All (Including Archived)</option>
          </select>

          {canEdit && (
            <button type="button" className="btn btn-primary" onClick={openCreateModal}>
              <UserPlus size={16} /> Add Customer / School
            </button>
          )}
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      <div className="card">
        {loading ? (
          <div className="empty-state">Loading cloud customer records...</div>
        ) : filtered.length === 0 ? (
          <div className="empty-state">
            <Building size={32} />
            <p>{search ? 'No customers match your search.' : 'No customers registered yet.'}</p>
            {canEdit && !search && (
              <button type="button" className="btn btn-primary" onClick={openCreateModal}>
                <UserPlus size={15} /> Create First Customer
              </button>
            )}
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Customer ID</th>
                  <th>Customer / School Name</th>
                  <th>Contact Person</th>
                  <th>Contact</th>
                  <th>Location</th>
                  <th className="num">Opening Bal</th>
                  <th>Status</th>
                  <th className="num">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((cust) => (
                  <tr key={cust.id} onClick={() => setSelectedCustomer(cust)} className="clickable-row">
                    <td>
                      <code>{cust.customer_code}</code>
                    </td>
                    <td>
                      <strong>{cust.customer_name}</strong>
                      {cust.school_or_organization && (
                        <div className="muted-sm">{cust.school_or_organization}</div>
                      )}
                      {cust.udise_code && <div className="muted-sm">UDISE: {cust.udise_code}</div>}
                    </td>
                    <td>{cust.contact_person || '—'}</td>
                    <td>
                      <div>{cust.phone || '—'}</div>
                      {cust.email && <div className="muted-sm">{cust.email}</div>}
                    </td>
                    <td>
                      {[cust.city, cust.district].filter(Boolean).join(', ') || '—'}
                    </td>
                    <td className="num">{formatINR(cust.opening_balance)}</td>
                    <td>
                      <span className={`badge ${cust.is_active ? 'badge-success' : 'badge-neutral'}`}>
                        {cust.is_active ? 'Active' : 'Archived'}
                      </span>
                    </td>
                    <td className="num" onClick={(e) => e.stopPropagation()}>
                      <div className="btn-row-end">
                        {canEdit && (
                          <>
                            <button
                              type="button"
                              className="icon-btn"
                              title="Edit Customer"
                              onClick={() => openEditModal(cust)}
                            >
                              <Edit3 size={15} />
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              title={cust.is_active ? 'Archive Customer' : 'Restore Customer'}
                              onClick={() => handleToggleActive(cust)}
                            >
                              {cust.is_active ? <Archive size={15} /> : <RotateCcw size={15} />}
                            </button>
                          </>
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

      {selectedCustomer && (
        <div className="card detail-panel">
          <div className="card-header">
            <div>
              <span className="badge badge-info">{selectedCustomer.customer_code}</span>
              <h3 style={{ marginTop: 6 }}>{selectedCustomer.customer_name}</h3>
              {selectedCustomer.school_or_organization && (
                <p className="muted">{selectedCustomer.school_or_organization}</p>
              )}
            </div>
            <button type="button" className="icon-btn" onClick={() => setSelectedCustomer(null)}>
              <X size={18} />
            </button>
          </div>
          <div className="detail-grid">
            <div>
              <strong>Contact Person:</strong> {selectedCustomer.contact_person || '—'}
            </div>
            <div>
              <Phone size={14} /> <strong>Phone:</strong> {selectedCustomer.phone || '—'}{' '}
              {selectedCustomer.alternate_phone ? ` / ${selectedCustomer.alternate_phone}` : ''}
            </div>
            <div>
              <Mail size={14} /> <strong>Email:</strong> {selectedCustomer.email || '—'}
            </div>
            <div>
              <MapPin size={14} /> <strong>Address:</strong>{' '}
              {[
                selectedCustomer.address,
                selectedCustomer.city,
                selectedCustomer.district,
                selectedCustomer.state,
                selectedCustomer.pincode,
              ]
                .filter(Boolean)
                .join(', ') || '—'}
            </div>
            <div>
              <strong>Opening Balance:</strong> {formatINR(selectedCustomer.opening_balance)}
            </div>
          </div>
        </div>
      )}

      {modalOpen && (
        <div className="modal-backdrop" onClick={() => setModalOpen(false)}>
          <div className="modal-card modal-lg" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h3>{editingCustomer ? `Edit ${editingCustomer.customer_code}` : 'Add New Customer / School'}</h3>
                <p className="muted">Supports English and Marathi (मराठी) Unicode text</p>
              </div>
              <button type="button" className="icon-btn" onClick={() => setModalOpen(false)}>
                <X size={18} />
              </button>
            </div>

            {formError && <div className="alert alert-error">{formError}</div>}

            <form onSubmit={handleSaveCustomer} className="form-grid">
              <div className="grid-2">
                <label className="field">
                  <span>Customer / School Name *</span>
                  <input
                    type="text"
                    required
                    value={form.customer_name}
                    onChange={(e) => setForm({ ...form, customer_name: e.target.value })}
                    placeholder="e.g. श्री शिवाजी माध्यमिक विद्यालय / ZP High School"
                  />
                </label>

                <label className="field">
                  <span>Organization / Trust / Management</span>
                  <input
                    type="text"
                    value={form.school_or_organization}
                    onChange={(e) => setForm({ ...form, school_or_organization: e.target.value })}
                    placeholder="e.g. Shikshan Prasarak Mandal"
                  />
                </label>
              </div>

              <div className="grid-3">
                <label className="field">
                  <span>Contact Person / Principal</span>
                  <input
                    type="text"
                    value={form.contact_person}
                    onChange={(e) => setForm({ ...form, contact_person: e.target.value })}
                    placeholder="Principal / Clerk Name"
                  />
                </label>

                <label className="field">
                  <span>UDISE Code (Optional)</span>
                  <input
                    type="text"
                    value={form.udise_code}
                    onChange={(e) => setForm({ ...form, udise_code: e.target.value })}
                    placeholder="11-digit UDISE"
                  />
                </label>

                <label className="field">
                  <span>Opening Balance (₹)</span>
                  <input
                    type="number"
                    step="0.01"
                    value={form.opening_balance}
                    onChange={(e) => setForm({ ...form, opening_balance: Number(e.target.value) })}
                  />
                </label>
              </div>

              <div className="grid-3">
                <label className="field">
                  <span>Primary Phone</span>
                  <input
                    type="tel"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    placeholder="98XXXXXXXX"
                  />
                </label>

                <label className="field">
                  <span>Alternate Phone</span>
                  <input
                    type="tel"
                    value={form.alternate_phone}
                    onChange={(e) => setForm({ ...form, alternate_phone: e.target.value })}
                  />
                </label>

                <label className="field">
                  <span>Email</span>
                  <input
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    placeholder="school@example.com"
                  />
                </label>
              </div>

              <label className="field">
                <span>Full Street / Taluka Address</span>
                <input
                  type="text"
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  placeholder="At Post / Street / Taluka"
                />
              </label>

              <div className="grid-4">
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
                <label className="field">
                  <span>State</span>
                  <input
                    type="text"
                    value={form.state}
                    onChange={(e) => setForm({ ...form, state: e.target.value })}
                  />
                </label>
                <label className="field">
                  <span>Pincode</span>
                  <input
                    type="text"
                    value={form.pincode}
                    onChange={(e) => setForm({ ...form, pincode: e.target.value })}
                  />
                </label>
              </div>

              <div className="grid-2">
                <label className="field">
                  <span>GSTIN (Optional)</span>
                  <input
                    type="text"
                    value={form.gstin}
                    onChange={(e) => setForm({ ...form, gstin: e.target.value })}
                    placeholder="27XXXXX..."
                  />
                </label>
                <label className="field">
                  <span>Internal Notes</span>
                  <input
                    type="text"
                    value={form.notes}
                    onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  />
                </label>
              </div>

              <div className="form-actions">
                <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Saving...' : editingCustomer ? 'Save Changes' : 'Create Customer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
