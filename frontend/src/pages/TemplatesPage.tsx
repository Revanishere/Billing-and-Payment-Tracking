import React, { useCallback, useEffect, useState } from 'react';
import {
  Plus,
  Copy,
  Star,
  Edit3,
  Trash2,
  Sparkles,
  FilePlus2,
  Check,
  X,
  Bookmark,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import { getDefaultTemplateConfig, resolveTemplateConfig } from '../lib/invoiceMath';
import { formatINR } from '../lib/formatters';
import type {
  Customer,
  InvoiceTemplate,
  ServiceItemPreset,
  TemplateCategory,
  TemplateConfig,
  TemplateFieldDef,
  TemplateLayoutStyle,
} from '../types/database';

interface TemplatesPageProps {
  onUseTemplate: (templateId: string) => void;
}

const CATEGORY_LABELS: Record<TemplateCategory, string> = {
  school_timetable: 'School Timetable',
  school_examination: 'School Examination',
  school_affiliation: 'School Affiliation',
  general_service: 'General Service',
};

export function TemplatesPage({ onUseTemplate }: TemplatesPageProps) {
  const { activeTenant, activeRole } = useAuth();
  const isAdmin = activeRole === 'owner' || activeRole === 'admin';
  const canCreatePreset = isAdmin || activeRole === 'accountant';

  const [templates, setTemplates] = useState<InvoiceTemplate[]>([]);
  const [presets, setPresets] = useState<ServiceItemPreset[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Designer modal state
  const [designerOpen, setDesignerOpen] = useState(false);
  const [editingTpl, setEditingTpl] = useState<InvoiceTemplate | null>(null);
  const [tplName, setTplName] = useState('');
  const [tplCategory, setTplCategory] = useState<TemplateCategory>('school_timetable');
  const [tplLayout, setTplLayout] = useState<TemplateLayoutStyle>('classic_memo');
  const [tplDesc, setTplDesc] = useState('');
  const [tplPrimary, setTplPrimary] = useState('#1e3a8a');
  const [tplAccent, setTplAccent] = useState('#0f766e');
  const [tplConfig, setTplConfig] = useState<TemplateConfig>(getDefaultTemplateConfig('school_timetable'));
  const [savingTpl, setSavingTpl] = useState(false);

  // Preset creation form
  const [presetTitle, setPresetTitle] = useState('');
  const [presetDesc, setPresetDesc] = useState('');
  const [presetCategory, setPresetCategory] = useState<TemplateCategory>('school_timetable');
  const [presetRate, setPresetRate] = useState(0);
  const [presetQty, setPresetQty] = useState(1);
  const [presetCustomerId, setPresetCustomerId] = useState('');
  const [presetTaxable, setPresetTaxable] = useState(false);

  const loadData = useCallback(async () => {
    if (!supabase || !activeTenant) return;
    setLoading(true);
    setError(null);
    try {
      // Ensure tenant has seeded configs if migrating from Phase 1
      await supabase.rpc('seed_default_invoice_templates', { p_tenant_id: activeTenant.id });

      const [tplRes, presetRes, custRes] = await Promise.all([
        supabase
          .from('invoice_templates')
          .select('*')
          .eq('tenant_id', activeTenant.id)
          .order('is_default', { ascending: false })
          .order('created_at', { ascending: true }),
        supabase
          .from('service_item_presets')
          .select('*')
          .eq('tenant_id', activeTenant.id)
          .order('created_at', { ascending: false }),
        supabase
          .from('customers')
          .select('*')
          .eq('tenant_id', activeTenant.id)
          .eq('is_active', true)
          .order('customer_name'),
      ]);

      if (tplRes.error) throw tplRes.error;
      if (presetRes.error) throw presetRes.error;
      if (custRes.error) throw custRes.error;

      setTemplates((tplRes.data ?? []) as InvoiceTemplate[]);
      setPresets((presetRes.data ?? []) as ServiceItemPreset[]);
      setCustomers((custRes.data ?? []) as Customer[]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load templates');
    } finally {
      setLoading(false);
    }
  }, [activeTenant]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openNewTemplate = (category: TemplateCategory = 'school_timetable') => {
    setEditingTpl(null);
    setTplName('');
    setTplCategory(category);
    setTplLayout('classic_memo');
    setTplDesc('');
    setTplPrimary(activeTenant?.brand_primary_color || '#1e3a8a');
    setTplAccent(activeTenant?.brand_accent_color || '#0f766e');
    setTplConfig(getDefaultTemplateConfig(category));
    setDesignerOpen(true);
  };

  const openEditTemplate = (tpl: InvoiceTemplate) => {
    setEditingTpl(tpl);
    setTplName(tpl.name);
    setTplCategory(tpl.category);
    setTplLayout(tpl.layout_style || 'classic_memo');
    setTplDesc(tpl.description || '');
    setTplPrimary(tpl.color_palette?.primary || '#1e3a8a');
    setTplAccent(tpl.color_palette?.accent || '#0f766e');
    setTplConfig(resolveTemplateConfig(tpl));
    setDesignerOpen(true);
  };

  const handleCategoryChange = (nextCategory: TemplateCategory) => {
    setTplCategory(nextCategory);
    if (!editingTpl) {
      setTplConfig(getDefaultTemplateConfig(nextCategory));
    }
  };

  const handleAddField = () => {
    const idx = tplConfig.fields.length + 1;
    const nextField: TemplateFieldDef = {
      key: `custom_field_${idx}`,
      label: `Custom Field ${idx}`,
      label_mr: '',
      type: 'text',
      placeholder: '',
    };
    setTplConfig({ ...tplConfig, fields: [...tplConfig.fields, nextField] });
  };

  const handleUpdateField = (index: number, patch: Partial<TemplateFieldDef>) => {
    const nextFields = tplConfig.fields.map((f, i) => (i === index ? { ...f, ...patch } : f));
    setTplConfig({ ...tplConfig, fields: nextFields });
  };

  const handleRemoveField = (index: number) => {
    setTplConfig({
      ...tplConfig,
      fields: tplConfig.fields.filter((_, i) => i !== index),
    });
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !activeTenant || !isAdmin) return;
    setSavingTpl(true);
    setError(null);
    setStatusMsg(null);
    try {
      const visibleFields = tplConfig.fields.map((f) => f.key);
      const payload = {
        tenant_id: activeTenant.id,
        name: tplName.trim(),
        category: tplCategory,
        description: tplDesc.trim(),
        layout_style: tplLayout,
        color_palette: { primary: tplPrimary, accent: tplAccent },
        visible_fields: visibleFields,
        config: tplConfig,
      };

      if (editingTpl) {
        const { error: upErr } = await supabase
          .from('invoice_templates')
          .update(payload)
          .eq('id', editingTpl.id)
          .eq('tenant_id', activeTenant.id);
        if (upErr) throw upErr;
        setStatusMsg(`Template "${payload.name}" updated. Previously issued invoices remain unchanged.`);
      } else {
        const slugBase = payload.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '');
        const slug = `${slugBase || 'template'}-${Date.now().toString(36)}`;
        const { error: insErr } = await supabase.from('invoice_templates').insert({
          ...payload,
          slug,
          is_default: templates.length === 0,
          is_active: true,
        });
        if (insErr) throw insErr;
        setStatusMsg(`Created new invoice template "${payload.name}".`);
      }

      setDesignerOpen(false);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save template');
    } finally {
      setSavingTpl(false);
    }
  };

  const handleDuplicateTemplate = async (tplId: string) => {
    if (!supabase || !isAdmin) return;
    setError(null);
    try {
      const { error: rpcErr } = await supabase.rpc('duplicate_invoice_template', { p_template_id: tplId });
      if (rpcErr) throw rpcErr;
      setStatusMsg('Template duplicated.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to duplicate template');
    }
  };

  const handleSetDefault = async (tplId: string) => {
    if (!supabase || !isAdmin) return;
    setError(null);
    try {
      const { error: rpcErr } = await supabase.rpc('set_default_invoice_template', { p_template_id: tplId });
      if (rpcErr) throw rpcErr;
      setStatusMsg('Default invoice template updated.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to set default template');
    }
  };

  const handleAddPreset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !activeTenant || !canCreatePreset) return;
    setError(null);
    try {
      const { error: insErr } = await supabase.from('service_item_presets').insert({
        tenant_id: activeTenant.id,
        customer_id: presetCustomerId || null,
        template_category: presetCategory,
        title: presetTitle.trim(),
        description: presetDesc.trim() || presetTitle.trim(),
        default_rate: Number(presetRate || 0),
        default_quantity: Math.max(0.01, Number(presetQty || 1)),
        is_taxable: presetTaxable,
        is_active: true,
      });
      if (insErr) throw insErr;
      setPresetTitle('');
      setPresetDesc('');
      setPresetRate(0);
      setPresetQty(1);
      setPresetCustomerId('');
      setStatusMsg('Saved reusable service item / customer rate preset.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add preset');
    }
  };

  const handleDeletePreset = async (id: string) => {
    if (!supabase || !activeTenant || !canCreatePreset) return;
    const { error: delErr } = await supabase
      .from('service_item_presets')
      .delete()
      .eq('id', id)
      .eq('tenant_id', activeTenant.id);
    if (delErr) {
      setError(delErr.message);
      return;
    }
    await loadData();
  };

  return (
    <div className="stack-lg">
      <div className="page-actions-bar">
        <div>
          <h3 style={{ margin: 0 }}>Dynamic Invoice Template Designer</h3>
          <p className="muted">
            Design custom school templates, fields, columns, and formulas. Past issued invoices retain their original snapshot.
          </p>
        </div>
        {isAdmin && (
          <button type="button" className="btn btn-primary" onClick={() => openNewTemplate('school_timetable')}>
            <Plus size={16} /> New Invoice Template
          </button>
        )}
      </div>

      {statusMsg && <div className="alert alert-success">{statusMsg}</div>}
      {error && <div className="alert alert-error">{error}</div>}

      {loading ? (
        <div className="card empty-state">Loading invoice templates...</div>
      ) : (
        <div className="template-grid">
          {templates.map((tpl) => {
            const cfg = resolveTemplateConfig(tpl);
            return (
              <div key={tpl.id} className="card template-card">
                <div className="template-swatch" style={{ background: tpl.color_palette?.primary || '#1e3a8a' }} />
                <div className="card-header" style={{ marginBottom: 8 }}>
                  <div>
                    <div className="btn-row">
                      <span className="badge badge-info">{CATEGORY_LABELS[tpl.category] ?? tpl.category}</span>
                      {tpl.is_default && (
                        <span className="badge badge-success">
                          <Check size={11} /> Default
                        </span>
                      )}
                    </div>
                    <h3 style={{ marginTop: 8 }}>{tpl.name}</h3>
                  </div>
                </div>

                <p className="muted" style={{ minHeight: 38 }}>
                  {tpl.description || cfg.subtitle}
                </p>

                <div className="template-meta">
                  <span>{cfg.fields.length} custom field(s)</span>
                  <span>Layout: {tpl.layout_style}</span>
                </div>

                <div className="template-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => onUseTemplate(tpl.id)}
                  >
                    <FilePlus2 size={14} /> Create Bill
                  </button>

                  {isAdmin && (
                    <>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => openEditTemplate(tpl)}
                      >
                        <Edit3 size={14} /> Design
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        title="Duplicate Template"
                        onClick={() => handleDuplicateTemplate(tpl.id)}
                      >
                        <Copy size={15} />
                      </button>
                      {!tpl.is_default && (
                        <button
                          type="button"
                          className="icon-btn"
                          title="Set as Default Template"
                          onClick={() => handleSetDefault(tpl.id)}
                        >
                          <Star size={15} />
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Reusable Service Presets & Customer-Specific Rates */}
      <section className="card">
        <div className="card-header">
          <div>
            <h3>
              <Bookmark size={16} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
              Reusable Service Descriptions &amp; Customer Rates
            </h3>
            <p className="muted">Save common billing items (e.g. Timetable Rate, NMMS Examination 2026) or school-specific pricing.</p>
          </div>
        </div>

        {canCreatePreset && (
          <form onSubmit={handleAddPreset} className="grid-4" style={{ marginBottom: 16, alignItems: 'end' }}>
            <label className="field">
              <span>Short Title *</span>
              <input
                type="text"
                required
                value={presetTitle}
                onChange={(e) => setPresetTitle(e.target.value)}
                placeholder="e.g. NMMS Examination 2026"
              />
            </label>
            <label className="field">
              <span>Invoice Line Description</span>
              <input
                type="text"
                value={presetDesc}
                onChange={(e) => setPresetDesc(e.target.value)}
                placeholder="Marathi / English line item text"
              />
            </label>
            <label className="field">
              <span>Category</span>
              <select
                value={presetCategory}
                onChange={(e) => setPresetCategory(e.target.value as TemplateCategory)}
              >
                <option value="school_timetable">School Timetable</option>
                <option value="school_examination">School Examination</option>
                <option value="school_affiliation">School Affiliation</option>
                <option value="general_service">General Service</option>
              </select>
            </label>
            <label className="field">
              <span>Specific School (Optional)</span>
              <select value={presetCustomerId} onChange={(e) => setPresetCustomerId(e.target.value)}>
                <option value="">All Customers (Global Preset)</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.customer_name} ({c.customer_code})
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Default Rate (₹)</span>
              <input
                type="number"
                min="0"
                step="0.01"
                value={presetRate}
                onChange={(e) => setPresetRate(Number(e.target.value))}
              />
            </label>
            <label className="field">
              <span>Default Qty</span>
              <input
                type="number"
                min="0.01"
                step="0.01"
                value={presetQty}
                onChange={(e) => setPresetQty(Number(e.target.value))}
              />
            </label>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={presetTaxable}
                onChange={(e) => setPresetTaxable(e.target.checked)}
              />
              <span>Taxable</span>
            </label>
            <button type="submit" className="btn btn-secondary">
              <Plus size={15} /> Save Preset
            </button>
          </form>
        )}

        {presets.length === 0 ? (
          <p className="muted">No saved presets yet. Add your frequently billed services above for one-click insertion.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Category</th>
                  <th>Applies To</th>
                  <th className="num">Rate</th>
                  <th className="num">Qty</th>
                  <th className="num">Action</th>
                </tr>
              </thead>
              <tbody>
                {presets.map((p) => {
                  const cust = customers.find((c) => c.id === p.customer_id);
                  return (
                    <tr key={p.id}>
                      <td>
                        <strong>{p.title}</strong>
                        <div className="muted-sm">{p.description}</div>
                      </td>
                      <td>{CATEGORY_LABELS[p.template_category as TemplateCategory] ?? p.template_category}</td>
                      <td>{cust ? cust.customer_name : 'All Customers'}</td>
                      <td className="num">{formatINR(p.default_rate)}</td>
                      <td className="num">{p.default_quantity}</td>
                      <td className="num">
                        {canCreatePreset && (
                          <button type="button" className="icon-btn" onClick={() => handleDeletePreset(p.id)}>
                            <Trash2 size={14} />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Template Designer Modal */}
      {designerOpen && (
        <div className="modal-backdrop" onClick={() => setDesignerOpen(false)}>
          <div className="modal-card modal-xl" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <span className="badge badge-info">
                  <Sparkles size={12} /> Dynamic Template Designer
                </span>
                <h3 style={{ marginTop: 6 }}>{editingTpl ? `Edit Template: ${editingTpl.name}` : 'Create Invoice Template'}</h3>
              </div>
              <button type="button" className="icon-btn" onClick={() => setDesignerOpen(false)}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveTemplate} className="form-grid">
              <div className="grid-3">
                <label className="field">
                  <span>Template Name *</span>
                  <input
                    type="text"
                    required
                    value={tplName}
                    onChange={(e) => setTplName(e.target.value)}
                    placeholder="e.g. School Timetable Invoice"
                  />
                </label>
                <label className="field">
                  <span>Service Category</span>
                  <select
                    value={tplCategory}
                    onChange={(e) => handleCategoryChange(e.target.value as TemplateCategory)}
                  >
                    <option value="school_timetable">School Timetable Invoice</option>
                    <option value="school_examination">School Examination Invoice</option>
                    <option value="school_affiliation">School Affiliation Fee Invoice</option>
                    <option value="general_service">General School Service Invoice</option>
                  </select>
                </label>
                <label className="field">
                  <span>A4 Print Layout Style</span>
                  <select
                    value={tplLayout}
                    onChange={(e) => setTplLayout(e.target.value as TemplateLayoutStyle)}
                  >
                    <option value="classic_memo">Classic Cash Memo (Excel Style)</option>
                    <option value="modern_saas">Modern Header Band</option>
                    <option value="minimal_print">Minimal Print</option>
                  </select>
                </label>
              </div>

              <div className="grid-3">
                <label className="field">
                  <span>Invoice Title (English)</span>
                  <input
                    type="text"
                    value={tplConfig.title_en}
                    onChange={(e) => setTplConfig({ ...tplConfig, title_en: e.target.value })}
                  />
                </label>
                <label className="field">
                  <span>Invoice Title (Marathi / मराठी)</span>
                  <input
                    type="text"
                    value={tplConfig.title_mr}
                    onChange={(e) => setTplConfig({ ...tplConfig, title_mr: e.target.value })}
                  />
                </label>
                <div className="grid-2">
                  <label className="field">
                    <span>Primary Color</span>
                    <input type="color" value={tplPrimary} onChange={(e) => setTplPrimary(e.target.value)} />
                  </label>
                  <label className="field">
                    <span>Accent Color</span>
                    <input type="color" value={tplAccent} onChange={(e) => setTplAccent(e.target.value)} />
                  </label>
                </div>
              </div>

              <div className="grid-2">
                <label className="field">
                  <span>Subtitle / Service Heading</span>
                  <input
                    type="text"
                    value={tplConfig.subtitle}
                    onChange={(e) => setTplConfig({ ...tplConfig, subtitle: e.target.value })}
                  />
                </label>
                <label className="field">
                  <span>Description</span>
                  <input type="text" value={tplDesc} onChange={(e) => setTplDesc(e.target.value)} />
                </label>
              </div>

              <div className="grid-4">
                <label className="field">
                  <span>Description Column Title</span>
                  <input
                    type="text"
                    value={tplConfig.columns.description_label}
                    onChange={(e) =>
                      setTplConfig({
                        ...tplConfig,
                        columns: { ...tplConfig.columns, description_label: e.target.value },
                      })
                    }
                  />
                </label>
                <label className="field">
                  <span>Rate Column Title</span>
                  <input
                    type="text"
                    value={tplConfig.columns.rate_label}
                    onChange={(e) =>
                      setTplConfig({
                        ...tplConfig,
                        columns: { ...tplConfig.columns, rate_label: e.target.value },
                      })
                    }
                  />
                </label>
                <label className="field">
                  <span>Quantity Column Title</span>
                  <input
                    type="text"
                    value={tplConfig.columns.quantity_label}
                    onChange={(e) =>
                      setTplConfig({
                        ...tplConfig,
                        columns: { ...tplConfig.columns, quantity_label: e.target.value },
                      })
                    }
                  />
                </label>
                <label className="field">
                  <span>Default Qty Formula (Optional)</span>
                  <input
                    type="text"
                    value={tplConfig.default_qty_formula ?? ''}
                    onChange={(e) => setTplConfig({ ...tplConfig, default_qty_formula: e.target.value })}
                    placeholder="e.g. total_periods"
                  />
                </label>
              </div>

              <div className="btn-row">
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={tplConfig.show_udise}
                    onChange={(e) => setTplConfig({ ...tplConfig, show_udise: e.target.checked })}
                  />
                  <span>Show UDISE Code</span>
                </label>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={tplConfig.show_qr}
                    onChange={(e) => setTplConfig({ ...tplConfig, show_qr: e.target.checked })}
                  />
                  <span>Show UPI Payment QR</span>
                </label>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={tplConfig.show_bank_details}
                    onChange={(e) => setTplConfig({ ...tplConfig, show_bank_details: e.target.checked })}
                  />
                  <span>Show Bank Details</span>
                </label>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={tplConfig.columns.show_remarks}
                    onChange={(e) =>
                      setTplConfig({
                        ...tplConfig,
                        columns: { ...tplConfig.columns, show_remarks: e.target.checked },
                      })
                    }
                  />
                  <span>Show Remarks Column</span>
                </label>
              </div>

              <div className="designer-fields-box">
                <div className="card-header" style={{ marginBottom: 10 }}>
                  <div>
                    <strong>Custom Billing Fields &amp; Calculation Formulas</strong>
                    <div className="muted-sm">
                      Example formula: <code>total_classes * periods_per_class + extra_periods</code>
                    </div>
                  </div>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={handleAddField}>
                    <Plus size={14} /> Add Field
                  </button>
                </div>

                {tplConfig.fields.map((field, idx) => (
                  <div key={idx} className="designer-field-row">
                    <input
                      type="text"
                      value={field.key}
                      onChange={(e) => handleUpdateField(idx, { key: e.target.value })}
                      placeholder="key (e.g. total_periods)"
                      title="Field Key"
                    />
                    <input
                      type="text"
                      value={field.label}
                      onChange={(e) => handleUpdateField(idx, { label: e.target.value })}
                      placeholder="English Label"
                      title="English Label"
                    />
                    <input
                      type="text"
                      value={field.label_mr ?? ''}
                      onChange={(e) => handleUpdateField(idx, { label_mr: e.target.value })}
                      placeholder="Marathi Label (मराठी)"
                      title="Marathi Label"
                    />
                    <select
                      value={field.type}
                      onChange={(e) => handleUpdateField(idx, { type: e.target.value as TemplateFieldDef['type'] })}
                    >
                      <option value="text">Text</option>
                      <option value="number">Number</option>
                      <option value="date">Date</option>
                      <option value="select">Select</option>
                    </select>
                    <input
                      type="text"
                      value={field.formula ?? ''}
                      onChange={(e) => handleUpdateField(idx, { formula: e.target.value })}
                      placeholder="Formula (optional)"
                      title="Arithmetic Formula"
                    />
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => handleRemoveField(idx)}
                      title="Remove Field"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>

              <div className="form-actions">
                <button type="button" className="btn btn-secondary" onClick={() => setDesignerOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={savingTpl}>
                  {savingTpl ? 'Saving...' : 'Save Invoice Template'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
