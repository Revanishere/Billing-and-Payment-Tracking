import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Eye,
  Plus,
  Trash2,
  Save,
  Send,
  UserPlus,
  Calculator,
  Search,
  BookmarkPlus,
  RotateCcw,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import { calculateInvoiceTotals, formatINR, roundMoney } from '../lib/formatters';
import { applyTemplateFormulas, evaluateFormula, resolveTemplateConfig } from '../lib/invoiceMath';
import {
  extractErrorMessage,
  getValidInvoiceItems,
  isMissingRpcError,
  isStaleDraftError,
} from '../lib/invoiceSaveHelpers';
import { QuickCustomerModal } from '../components/QuickCustomerModal';
import { InvoicePreviewModal } from '../components/InvoicePreviewModal';
import type {
  Customer,
  Invoice,
  InvoiceItem,
  InvoiceTemplate,
  ServiceItemPreset,
} from '../types/database';

interface InvoiceBuilderPageProps {
  draftInvoiceId?: string | null;
  initialTemplateId?: string | null;
  isActive?: boolean;
  onDraftSynced?: () => void;
  onResetNew?: () => void;
  onIssuedOrSaved: (invoice: Invoice) => void;
}

export function InvoiceBuilderPage({
  draftInvoiceId,
  initialTemplateId,
  isActive = true,
  onDraftSynced,
  onResetNew,
  onIssuedOrSaved,
}: InvoiceBuilderPageProps) {
  const { activeTenant, activeFinancialYear, activeRole } = useAuth();
  const canEdit = activeRole === 'owner' || activeRole === 'admin' || activeRole === 'accountant';

  const [templates, setTemplates] = useState<InvoiceTemplate[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [presets, setPresets] = useState<ServiceItemPreset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Invoice form state
  const [currentDraftId, setCurrentDraftId] = useState<string | null>(draftInvoiceId ?? null);
  const [invoiceNumber, setInvoiceNumber] = useState('Auto on Issue');
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [customerSearch, setCustomerSearch] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 15);
    return d.toISOString().slice(0, 10);
  });

  const [customFieldsData, setCustomFieldsData] = useState<Record<string, string | number>>({});
  const [manualOverrides, setManualOverrides] = useState<Record<string, boolean>>({});
  const [qtyManuallyEdited, setQtyManuallyEdited] = useState(false);
  const [items, setItems] = useState<InvoiceItem[]>([
    { sort_order: 1, description: '', rate: 0, quantity: 1, is_taxable: false, amount: 0, remarks: '' },
  ]);

  const [discountType, setDiscountType] = useState<'flat' | 'percent'>('flat');
  const [discountValue, setDiscountValue] = useState<number>(0);
  const [additionalCharges, setAdditionalCharges] = useState<number>(0);
  const [taxEnabled, setTaxEnabled] = useState<boolean>(activeTenant?.tax_config?.enabled ?? false);
  const [taxLabel, setTaxLabel] = useState<string>(activeTenant?.tax_config?.tax_label ?? 'GST');
  const [taxRate, setTaxRate] = useState<number>(activeTenant?.tax_config?.default_rate ?? 0);
  const [notes, setNotes] = useState('');
  const [terms, setTerms] = useState(() => (activeTenant?.terms_and_conditions ?? '').replace(/\\n/g, '\n'));

  const [quickCustOpen, setQuickCustOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [issuing, setIssuing] = useState(false);
  const hydratedRef = useRef(false);
  const isDraftDirtyRef = useRef(false);
  const wasActiveRef = useRef(isActive);
  const prevDefaultTermsRef = useRef((activeTenant?.terms_and_conditions ?? '').replace(/\\n/g, '\n'));

  const selectedTemplate = useMemo(
    () => templates.find((t) => t.id === selectedTemplateId) ?? null,
    [templates, selectedTemplateId]
  );
  const templateConfig = useMemo(() => resolveTemplateConfig(selectedTemplate), [selectedTemplate]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedCustomerId) ?? null,
    [customers, selectedCustomerId]
  );

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.customer_name.toLowerCase().includes(q) ||
        c.customer_code.toLowerCase().includes(q) ||
        c.school_or_organization.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.city.toLowerCase().includes(q)
    );
  }, [customers, customerSearch]);

  const applicablePresets = useMemo(() => {
    return presets.filter((p) => {
      const catOk = !selectedTemplate || p.template_category === selectedTemplate.category;
      const custOk = !p.customer_id || p.customer_id === selectedCustomerId;
      return catOk && custOk;
    });
  }, [presets, selectedTemplate, selectedCustomerId]);

  const totals = useMemo(
    () =>
      calculateInvoiceTotals({
        items,
        discountType,
        discountValue,
        taxEnabled,
        taxRate,
        additionalCharges,
      }),
    [items, discountType, discountValue, taxEnabled, taxRate, additionalCharges]
  );

  const loadWorkspaceData = useCallback(async () => {
    if (!supabase || !activeTenant) return;
    setLoading(true);
    setError(null);
    try {
      await supabase.rpc('seed_default_invoice_templates', { p_tenant_id: activeTenant.id });

      const [tplRes, custRes, presetRes] = await Promise.all([
        supabase
          .from('invoice_templates')
          .select('*')
          .eq('tenant_id', activeTenant.id)
          .eq('is_active', true)
          .order('is_default', { ascending: false })
          .order('created_at', { ascending: true }),
        supabase
          .from('customers')
          .select('*')
          .eq('tenant_id', activeTenant.id)
          .eq('is_active', true)
          .order('customer_name'),
        supabase
          .from('service_item_presets')
          .select('*')
          .eq('tenant_id', activeTenant.id)
          .eq('is_active', true)
          .order('title'),
      ]);

      if (tplRes.error) throw tplRes.error;
      if (custRes.error) throw custRes.error;
      if (presetRes.error) throw presetRes.error;

      const tplList = (tplRes.data ?? []) as InvoiceTemplate[];
      const custList = (custRes.data ?? []) as Customer[];
      setTemplates(tplList);
      setCustomers(custList);
      setPresets((presetRes.data ?? []) as ServiceItemPreset[]);

      if (draftInvoiceId) {
        const [invRes, itemsRes] = await Promise.all([
          supabase.from('invoices').select('*').eq('id', draftInvoiceId).single(),
          supabase.from('invoice_items').select('*').eq('invoice_id', draftInvoiceId).order('sort_order'),
        ]);
        if (invRes.error) throw invRes.error;
        if (itemsRes.error) throw itemsRes.error;

        const draft = invRes.data as Invoice;
        setCurrentDraftId(draft.id);
        setInvoiceNumber(draft.invoice_number);
        setSelectedCustomerId(draft.customer_id);
        setSelectedTemplateId(draft.template_id ?? tplList[0]?.id ?? '');
        setInvoiceDate(draft.invoice_date);
        setDueDate(draft.due_date);
        setDiscountType(draft.discount_type);
        setDiscountValue(Number(draft.discount_value || 0));
        setAdditionalCharges(Number(draft.additional_charges || 0));
        setTaxEnabled(draft.tax_enabled);
        setTaxLabel(draft.tax_label);
        setTaxRate(Number(draft.tax_rate || 0));
        setCustomFieldsData(draft.custom_fields_data ?? {});
        setNotes(draft.notes ?? '');
        setTerms(draft.terms_and_conditions ?? '');
        setItems(
          ((itemsRes.data ?? []) as InvoiceItem[]).map((it, idx) => ({
            ...it,
            sort_order: idx + 1,
            rate: Number(it.rate),
            quantity: Number(it.quantity),
            amount: Number(it.amount),
          }))
        );
      } else {
        const storageKey = `rrm_unsaved_invoice_${activeTenant.id}`;
        let restored = false;
        if (!initialTemplateId) {
          try {
            const raw = localStorage.getItem(storageKey);
            if (raw) {
              const saved = JSON.parse(raw);
              if (saved && saved.selectedTemplateId) {
                setCurrentDraftId(saved.currentDraftId ?? null);
                setInvoiceNumber(saved.invoiceNumber || 'Auto on Issue');
                setSelectedTemplateId(saved.selectedTemplateId);
                setSelectedCustomerId(saved.selectedCustomerId || '');
                if (saved.invoiceDate) setInvoiceDate(saved.invoiceDate);
                if (saved.dueDate) setDueDate(saved.dueDate);
                if (saved.customFieldsData) setCustomFieldsData(saved.customFieldsData);
                if (saved.manualOverrides) setManualOverrides(saved.manualOverrides);
                if (typeof saved.qtyManuallyEdited === 'boolean') setQtyManuallyEdited(saved.qtyManuallyEdited);
                if (Array.isArray(saved.items) && saved.items.length > 0) setItems(saved.items);
                if (saved.discountType) setDiscountType(saved.discountType);
                if (typeof saved.discountValue === 'number') setDiscountValue(saved.discountValue);
                if (typeof saved.additionalCharges === 'number') setAdditionalCharges(saved.additionalCharges);
                if (typeof saved.taxEnabled === 'boolean') setTaxEnabled(saved.taxEnabled);
                if (saved.taxLabel) setTaxLabel(saved.taxLabel);
                if (typeof saved.taxRate === 'number') setTaxRate(saved.taxRate);
                if (typeof saved.notes === 'string') setNotes(saved.notes);
                if (typeof saved.terms === 'string') setTerms(saved.terms);
                restored = true;
              }
            }
          } catch {
            // ignore corrupted storage
          }
        }

        if (!restored) {
          const chosenTpl =
            (initialTemplateId ? tplList.find((t) => t.id === initialTemplateId) : null) ??
            tplList.find((t) => t.is_default) ??
            tplList[0];

          if (chosenTpl) {
            setSelectedTemplateId(chosenTpl.id);
            const cfg = resolveTemplateConfig(chosenTpl);
            setItems(
              cfg.default_items.map((d, i) => ({
                sort_order: i + 1,
                description: d.description,
                rate: d.rate,
                quantity: d.quantity,
                is_taxable: d.is_taxable,
                amount: roundMoney(d.rate * d.quantity),
                remarks: d.remarks ?? '',
              }))
            );
          }
        }
      }
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to load invoice builder'));
    } finally {
      hydratedRef.current = true;
      isDraftDirtyRef.current = false;
      setLoading(false);
    }
  }, [activeTenant?.id, draftInvoiceId, initialTemplateId]);

  const refreshReferenceLists = useCallback(async () => {
    if (!supabase || !activeTenant) return;
    try {
      const [tplRes, custRes, presetRes] = await Promise.all([
        supabase
          .from('invoice_templates')
          .select('*')
          .eq('tenant_id', activeTenant.id)
          .eq('is_active', true)
          .order('is_default', { ascending: false })
          .order('created_at', { ascending: true }),
        supabase
          .from('customers')
          .select('*')
          .eq('tenant_id', activeTenant.id)
          .eq('is_active', true)
          .order('customer_name'),
        supabase
          .from('service_item_presets')
          .select('*')
          .eq('tenant_id', activeTenant.id)
          .eq('is_active', true)
          .order('title'),
      ]);

      if (!tplRes.error && tplRes.data) setTemplates(tplRes.data as InvoiceTemplate[]);
      if (!custRes.error && custRes.data) setCustomers(custRes.data as Customer[]);
      if (!presetRes.error && presetRes.data) setPresets(presetRes.data as ServiceItemPreset[]);
    } catch {
      // silent background refresh
    }
  }, [activeTenant]);

  // Sync updated tenant defaults (Terms & Tax) when Settings are saved
  useEffect(() => {
    if (!activeTenant || currentDraftId) return;
    const nextDefaultTerms = (activeTenant.terms_and_conditions ?? '').replace(/\\n/g, '\n');
    if (terms === prevDefaultTermsRef.current) {
      setTerms(nextDefaultTerms);
    }
    prevDefaultTermsRef.current = nextDefaultTerms;
  }, [activeTenant, currentDraftId, terms]);

  useEffect(() => {
    loadWorkspaceData();
  }, [loadWorkspaceData]);

  // Persist in-progress invoice form locally so browser tab reloads never lose typed entries
  useEffect(() => {
    if (loading || !activeTenant || !selectedTemplateId) return;
    if (hydratedRef.current) {
      isDraftDirtyRef.current = true;
    }
    try {
      const storageKey = `rrm_unsaved_invoice_${activeTenant.id}`;
      localStorage.setItem(
        storageKey,
        JSON.stringify({
          currentDraftId,
          invoiceNumber,
          selectedTemplateId,
          selectedCustomerId,
          invoiceDate,
          dueDate,
          customFieldsData,
          manualOverrides,
          qtyManuallyEdited,
          items,
          discountType,
          discountValue,
          additionalCharges,
          taxEnabled,
          taxLabel,
          taxRate,
          notes,
          terms,
        })
      );
    } catch {
      // ignore storage quota errors
    }
  }, [
    loading,
    activeTenant,
    currentDraftId,
    invoiceNumber,
    selectedTemplateId,
    selectedCustomerId,
    invoiceDate,
    dueDate,
    customFieldsData,
    manualOverrides,
    qtyManuallyEdited,
    items,
    discountType,
    discountValue,
    additionalCharges,
    taxEnabled,
    taxLabel,
    taxRate,
    notes,
    terms,
  ]);

  const syncQtyFromFields = (fieldsData: Record<string, string | number>, force = false) => {
    if (!templateConfig.default_qty_formula) return;
    if (qtyManuallyEdited && !force) return;
    const qty = evaluateFormula(templateConfig.default_qty_formula, fieldsData);
    if (!qty || qty <= 0) return;
    setItems((prev) =>
      prev.map((row, idx) =>
        idx === 0
          ? { ...row, quantity: qty, amount: roundMoney((Number(row.rate) || 0) * qty) }
          : row
      )
    );
  };

  const handleSelectTemplate = (tplId: string) => {
    setSelectedTemplateId(tplId);
    setManualOverrides({});
    setQtyManuallyEdited(false);
    const tpl = templates.find((t) => t.id === tplId);
    if (!tpl || currentDraftId) return;
    const cfg = resolveTemplateConfig(tpl);
    setItems(
      cfg.default_items.map((d, i) => ({
        sort_order: i + 1,
        description: d.description,
        rate: d.rate,
        quantity: d.quantity,
        is_taxable: d.is_taxable,
        amount: roundMoney(d.rate * d.quantity),
        remarks: d.remarks ?? '',
      }))
    );
    // Auto-fill school_name on affiliation template if customer selected
    if (tpl.category === 'school_affiliation' && selectedCustomer) {
      setCustomFieldsData((prev) => ({
        ...prev,
        school_name: prev.school_name || selectedCustomer.customer_name,
        academic_year: prev.academic_year || activeFinancialYear?.code || '',
      }));
    }
  };

  const handleSelectCustomer = (custId: string) => {
    setSelectedCustomerId(custId);
    const cust = customers.find((c) => c.id === custId);
    if (cust && selectedTemplate?.category === 'school_affiliation') {
      setCustomFieldsData((prev) => ({
        ...prev,
        school_name: cust.customer_name,
      }));
    }
  };

  const handleCustomFieldChange = (key: string, value: string, type: string, isFormulaField: boolean) => {
    const rawVal = type === 'number' && value !== '' ? Number(value) : value;
    const nextOverrides = { ...manualOverrides };
    if (isFormulaField) {
      if (value === '') {
        delete nextOverrides[key];
      } else {
        nextOverrides[key] = true;
      }
      setManualOverrides(nextOverrides);
    }

    const merged = { ...customFieldsData, [key]: rawVal };
    const recomputed = applyTemplateFormulas(templateConfig.fields, merged, {
      editedKey: key,
      manualOverrides: nextOverrides,
    });
    setCustomFieldsData(recomputed);
    syncQtyFromFields(recomputed);
  };

  const handleResetFormulaField = (key: string) => {
    const nextOverrides = { ...manualOverrides };
    delete nextOverrides[key];
    setManualOverrides(nextOverrides);
    const recomputed = applyTemplateFormulas(templateConfig.fields, customFieldsData, {
      manualOverrides: nextOverrides,
    });
    setCustomFieldsData(recomputed);
    syncQtyFromFields(recomputed);
  };

  const handleApplyQtyFormulaToFirstRow = () => {
    setQtyManuallyEdited(false);
    syncQtyFromFields(customFieldsData, true);
  };

  const handleItemChange = (index: number, patch: Partial<InvoiceItem>) => {
    if (index === 0 && patch.quantity !== undefined) {
      setQtyManuallyEdited(true);
    }
    setItems((prev) =>
      prev.map((row, i) => {
        if (i !== index) return row;
        const next = { ...row, ...patch };
        next.amount = roundMoney(Math.max(0, Number(next.rate) || 0) * Math.max(0, Number(next.quantity) || 0));
        return next;
      })
    );
  };

  const handleAddItem = () => {
    setItems((prev) => [
      ...prev,
      {
        sort_order: prev.length + 1,
        description: '',
        rate: 0,
        quantity: 1,
        is_taxable: false,
        amount: 0,
        remarks: '',
      },
    ]);
  };

  const handleInsertPreset = (preset: ServiceItemPreset) => {
    setItems((prev) => [
      ...prev,
      {
        sort_order: prev.length + 1,
        description: preset.description,
        rate: Number(preset.default_rate),
        quantity: Number(preset.default_quantity),
        is_taxable: preset.is_taxable,
        amount: roundMoney(Number(preset.default_rate) * Number(preset.default_quantity)),
        remarks: '',
      },
    ]);
  };

  const handleRemoveItem = (index: number) => {
    if (items.length === 1) return;
    setItems((prev) => prev.filter((_, i) => i !== index).map((r, i) => ({ ...r, sort_order: i + 1 })));
  };

  const saveDraftDirectFallback = async (
    targetDraftId: string | null,
    validItems: InvoiceItem[]
  ): Promise<Invoice> => {
    if (!supabase || !activeTenant || !activeFinancialYear) {
      throw new Error('Workspace or Financial Year not initialized');
    }
    const calc = calculateInvoiceTotals({
      items: validItems,
      discountType,
      discountValue: Number(discountValue || 0),
      taxEnabled,
      taxRate: taxEnabled ? Number(taxRate || 0) : 0,
      additionalCharges: Number(additionalCharges || 0),
    });
    const basePayload = {
      financial_year_id: activeFinancialYear.id,
      customer_id: selectedCustomerId,
      template_id: selectedTemplateId || null,
      template_category: selectedTemplate?.category ?? 'general_service',
      invoice_date: invoiceDate,
      due_date: dueDate,
      subtotal: calc.subtotal,
      discount_type: discountType,
      discount_value: Number(discountValue || 0),
      discount_amount: calc.discount_amount,
      taxable_amount: calc.taxable_amount,
      tax_enabled: taxEnabled,
      tax_label: taxLabel || 'GST',
      tax_rate: taxEnabled ? Number(taxRate || 0) : 0,
      tax_amount: calc.tax_amount,
      additional_charges: Number(additionalCharges || 0),
      grand_total: calc.grand_total,
      custom_fields_data: customFieldsData,
      notes,
      terms_and_conditions: terms,
    };

    let savedInv: Invoice;
    if (targetDraftId) {
      const { data: updData, error: updErr } = await supabase
        .from('invoices')
        .update(basePayload)
        .eq('id', targetDraftId)
        .eq('tenant_id', activeTenant.id)
        .eq('status', 'draft')
        .select('*')
        .single();
      if (updErr) throw updErr;
      savedInv = updData as Invoice;
      const { error: delErr } = await supabase.from('invoice_items').delete().eq('invoice_id', savedInv.id);
      if (delErr) throw delErr;
    } else {
      const draftNumber = `DRAFT-${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}-${Math.random().toString(36).slice(2, 6)}`;
      const { data: insData, error: insErr } = await supabase
        .from('invoices')
        .insert({
          ...basePayload,
          tenant_id: activeTenant.id,
          invoice_number: draftNumber,
          status: 'draft',
          received_amount: 0,
          outstanding_amount: 0,
        })
        .select('*')
        .single();
      if (insErr) throw insErr;
      savedInv = insData as Invoice;
    }

    const itemRows = validItems.map((it, idx) => ({
      tenant_id: activeTenant.id,
      invoice_id: savedInv.id,
      sort_order: idx + 1,
      description: it.description,
      rate: it.rate,
      quantity: it.quantity,
      is_taxable: Boolean(it.is_taxable),
      amount: it.amount,
      remarks: it.remarks || '',
    }));
    const { error: itemInsErr } = await supabase.from('invoice_items').insert(itemRows);
    if (itemInsErr) throw itemInsErr;
    return savedInv;
  };

  const saveDraftInternal = async (overrideDraftId: string | null | undefined = currentDraftId): Promise<Invoice> => {
    if (!supabase || !activeTenant || !activeFinancialYear) {
      throw new Error('Workspace or Financial Year not initialized');
    }
    if (!selectedCustomerId) {
      throw new Error('Please select or add a Customer / School before saving.');
    }
    const validItems = getValidInvoiceItems(items);
    if (validItems.length === 0) {
      throw new Error('Please enter at least one line item with a description and quantity.');
    }

    const targetId = overrideDraftId ?? null;
    const { data, error: rpcErr } = await supabase.rpc('save_invoice_draft', {
      p_invoice_id: targetId,
      p_tenant_id: activeTenant.id,
      p_financial_year_id: activeFinancialYear.id,
      p_customer_id: selectedCustomerId,
      p_template_id: selectedTemplateId || null,
      p_template_category: selectedTemplate?.category ?? 'general_service',
      p_invoice_date: invoiceDate,
      p_due_date: dueDate,
      p_discount_type: discountType,
      p_discount_value: Number(discountValue || 0),
      p_tax_enabled: taxEnabled,
      p_tax_label: taxLabel,
      p_tax_rate: taxEnabled ? Number(taxRate || 0) : 0,
      p_additional_charges: Number(additionalCharges || 0),
      p_custom_fields_data: customFieldsData,
      p_notes: notes,
      p_terms_and_conditions: terms,
      p_items: validItems,
    });

    if (rpcErr) {
      if (targetId && isStaleDraftError(rpcErr)) {
        setCurrentDraftId(null);
        return saveDraftInternal(null);
      }
      if (isMissingRpcError(rpcErr)) {
        const fallbackSaved = await saveDraftDirectFallback(targetId, validItems);
        isDraftDirtyRef.current = false;
        setCurrentDraftId(fallbackSaved.id);
        setInvoiceNumber(fallbackSaved.invoice_number);
        return fallbackSaved;
      }
      throw rpcErr;
    }

    const saved = data as Invoice;
    isDraftDirtyRef.current = false;
    setCurrentDraftId(saved.id);
    setInvoiceNumber(saved.invoice_number);
    return saved;
  };

  const autoSaveOnLeaveRef = useRef<() => void>(() => {});
  autoSaveOnLeaveRef.current = () => {
    if (!currentDraftId || !isDraftDirtyRef.current || !selectedCustomerId) return;
    const valid = getValidInvoiceItems(items);
    if (valid.length === 0) return;
    saveDraftInternal(currentDraftId)
      .then(() => onDraftSynced?.())
      .catch(() => {
        // Leave localStorage backup intact if network save fails
      });
  };

  // Sync across tab switches: refresh Customers/Templates/Presets when returning;
  // auto-save dirty existing DB drafts when navigating away so All Invoices stays current.
  useEffect(() => {
    const prevActive = wasActiveRef.current;
    wasActiveRef.current = isActive;

    if (!prevActive && isActive) {
      refreshReferenceLists();
      return;
    }

    if (prevActive && !isActive) {
      autoSaveOnLeaveRef.current();
    }
  }, [isActive, refreshReferenceLists]);

  const handleSaveDraft = async (openPreviewAfter = true) => {
    setError(null);
    setStatusMsg(null);
    setSaving(true);
    try {
      const saved = await saveDraftInternal();
      setStatusMsg(`Draft ${saved.invoice_number} saved. Opening A4 Print Preview...`);
      if (openPreviewAfter) {
        setPreviewOpen(true);
      }
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to save draft'));
    } finally {
      setSaving(false);
    }
  };

  const handleIssueInvoice = async () => {
    if (!supabase) return;
    setError(null);
    setStatusMsg(null);
    if (totals.subtotal <= 0) {
      setError('कृपया किमान एका आयटमचा दर (Rate > 0) भरा; एकूण रक्कम ₹0 पेक्षा जास्त असणे आवश्यक आहे.');
      return;
    }
    setIssuing(true);
    try {
      const savedDraft = await saveDraftInternal();
      const { data: issued, error: issueErr } = await supabase.rpc('issue_invoice', {
        p_invoice_id: savedDraft.id,
      });
      if (issueErr) throw issueErr;
      if (activeTenant) {
        try {
          localStorage.removeItem(`rrm_unsaved_invoice_${activeTenant.id}`);
        } catch {
          // ignore
        }
      }
      onIssuedOrSaved(issued as Invoice);
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to issue invoice'));
    } finally {
      setIssuing(false);
    }
  };

  if (loading) {
    return <div className="card empty-state">Loading Invoice Designer &amp; Templates...</div>;
  }

  return (
    <div className="stack-lg">
      <div className="page-actions-bar">
        <div>
          <div className="btn-row">
            <span className="badge badge-info">{activeFinancialYear?.label}</span>
            <span className="badge badge-neutral">{invoiceNumber}</span>
          </div>
          <p className="muted" style={{ marginTop: 4 }}>
            Drafts do not affect accounting totals. Issuing atomically updates Register, Customer Ledger, and Dashboard.
          </p>
        </div>
        <div className="btn-row">
          {onResetNew && (
            <button type="button" className="btn btn-secondary" onClick={onResetNew} title="Clear current form and start a fresh invoice">
              <RotateCcw size={15} /> New / Clear
            </button>
          )}
          <button type="button" className="btn btn-secondary" onClick={() => setPreviewOpen(true)}>
            <Eye size={15} /> Preview A4 PDF
          </button>
        </div>
      </div>

      {statusMsg && <div className="alert alert-success">{statusMsg}</div>}
      {error && <div className="alert alert-error">{error}</div>}

      <form onSubmit={(e) => e.preventDefault()} className="stack-lg">
        {/* Step 1: Template & Dates + Customer Picker */}
        <div className="grid-2">
          <section className="card">
            <div className="card-header">
              <div>
                <h3>1. Invoice Template &amp; Dates</h3>
                <p className="muted">Choose a school service template to load relevant fields</p>
              </div>
            </div>

            <div className="form-grid">
              <label className="field">
                <span>Invoice Template *</span>
                <select value={selectedTemplateId} onChange={(e) => handleSelectTemplate(e.target.value)}>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} {t.is_default ? '(Default)' : ''}
                    </option>
                  ))}
                </select>
              </label>

              <div className="grid-2">
                <label className="field">
                  <span>Invoice Date *</span>
                  <input type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} required />
                </label>
                <label className="field">
                  <span>Due Date *</span>
                  <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} required />
                </label>
              </div>
            </div>
          </section>

          <section className="card">
            <div className="card-header">
              <div>
                <h3>2. Customer / School Selection</h3>
                <p className="muted">Search existing school or add a new one inline</p>
              </div>
              {canEdit && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setQuickCustOpen(true)}>
                  <UserPlus size={14} /> New Customer
                </button>
              )}
            </div>

            <div className="form-grid">
              <div className="search-box" style={{ padding: '6px 10px' }}>
                <Search size={15} />
                <input
                  type="search"
                  placeholder="Filter customers by name, code, phone, city..."
                  value={customerSearch}
                  onChange={(e) => setCustomerSearch(e.target.value)}
                />
              </div>

              <label className="field">
                <span>Select Customer *</span>
                <select value={selectedCustomerId} onChange={(e) => handleSelectCustomer(e.target.value)} required>
                  <option value="">-- Select Customer / School --</option>
                  {filteredCustomers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.customer_name} ({c.customer_code}){c.city ? ` · ${c.city}` : ''}
                    </option>
                  ))}
                </select>
              </label>

              {selectedCustomer && (
                <div className="customer-mini-card">
                  <strong>{selectedCustomer.customer_name}</strong>
                  <div className="muted-sm">
                    ID: {selectedCustomer.customer_code}
                    {selectedCustomer.udise_code ? ` · UDISE: ${selectedCustomer.udise_code}` : ''}
                    {selectedCustomer.phone ? ` · Ph: ${selectedCustomer.phone}` : ''}
                  </div>
                  {selectedCustomer.address && (
                    <div className="muted-sm">
                      {[selectedCustomer.address, selectedCustomer.city, selectedCustomer.district]
                        .filter(Boolean)
                        .join(', ')}
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>
        </div>

        {/* Step 3: Dynamic School / Service Fields */}
        {templateConfig.fields.length > 0 && (
          <section className="card">
            <div className="card-header">
              <div>
                <h3>3. {selectedTemplate?.name} Fields</h3>
                <p className="muted">Dynamic fields configured for this template (auto-calculates formula fields)</p>
              </div>
              {templateConfig.default_qty_formula && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={handleApplyQtyFormulaToFirstRow}
                >
                  <Calculator size={14} /> Apply <code>{templateConfig.default_qty_formula}</code> to Qty
                </button>
              )}
            </div>

            <div className="grid-4">
              {templateConfig.fields.map((field) => {
                const isFormula = Boolean(field.formula);
                const isOverridden = Boolean(manualOverrides[field.key]);
                return (
                  <label key={field.key} className="field">
                    <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <span>
                        {field.label}
                        {field.label_mr ? ` (${field.label_mr})` : ''}
                        {isFormula ? (isOverridden ? ' (Manual)' : ' ⚡') : ''}
                      </span>
                      {isFormula && isOverridden && (
                        <button
                          type="button"
                          className="link-btn"
                          style={{ fontSize: '0.75rem' }}
                          onClick={(e) => {
                            e.preventDefault();
                            handleResetFormulaField(field.key);
                          }}
                        >
                          ↺ Auto
                        </button>
                      )}
                    </span>
                    {field.type === 'select' ? (
                      <select
                        value={String(customFieldsData[field.key] ?? '')}
                        onChange={(e) => handleCustomFieldChange(field.key, e.target.value, field.type, isFormula)}
                      >
                        <option value="">-- Select --</option>
                        {(field.options ?? []).map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type={field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'}
                        value={customFieldsData[field.key] ?? ''}
                        placeholder={field.placeholder ?? ''}
                        onChange={(e) => handleCustomFieldChange(field.key, e.target.value, field.type, isFormula)}
                      />
                    )}
                  </label>
                );
              })}
            </div>
          </section>
        )}

        {/* Step 4: Dynamic Line Items */}
        <section className="card">
          <div className="card-header">
            <div>
              <h3>4. Dynamic Invoice Line Items</h3>
              <p className="muted">Add unlimited services (Timetable, NMMS Examination 2026, Affiliation, etc.)</p>
            </div>
            <div className="btn-row">
              {applicablePresets.length > 0 && (
                <select
                  className="select-compact"
                  style={{ width: 220 }}
                  value=""
                  onChange={(e) => {
                    const p = applicablePresets.find((x) => x.id === e.target.value);
                    if (p) handleInsertPreset(p);
                  }}
                >
                  <option value="">+ Insert Saved Service Preset...</option>
                  {applicablePresets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title} ({formatINR(p.default_rate)})
                    </option>
                  ))}
                </select>
              )}
              <button type="button" className="btn btn-secondary btn-sm" onClick={handleAddItem}>
                <Plus size={14} /> Add Line Item
              </button>
            </div>
          </div>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ width: 38 }}>#</th>
                  <th>{templateConfig.columns.description_label}</th>
                  {templateConfig.columns.show_remarks && <th style={{ width: 170 }}>Remarks</th>}
                  <th style={{ width: 120 }}>{templateConfig.columns.rate_label}</th>
                  <th style={{ width: 105 }}>{templateConfig.columns.quantity_label}</th>
                  {taxEnabled && <th style={{ width: 80 }}>Taxable</th>}
                  <th className="num" style={{ width: 130 }}>{templateConfig.columns.amount_label}</th>
                  <th style={{ width: 46 }} />
                </tr>
              </thead>
              <tbody>
                {items.map((item, idx) => (
                  <tr key={idx}>
                    <td>{idx + 1}</td>
                    <td>
                      <input
                        type="text"
                        className="table-input"
                        required
                        value={item.description}
                        placeholder="Enter service description (Marathi / English)"
                        onChange={(e) => handleItemChange(idx, { description: e.target.value })}
                      />
                    </td>
                    {templateConfig.columns.show_remarks && (
                      <td>
                        <input
                          type="text"
                          className="table-input"
                          value={item.remarks}
                          placeholder="Optional note"
                          onChange={(e) => handleItemChange(idx, { remarks: e.target.value })}
                        />
                      </td>
                    )}
                    <td>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className="table-input num"
                        value={item.rate}
                        onChange={(e) => handleItemChange(idx, { rate: Number(e.target.value) })}
                      />
                    </td>
                    <td>
                      <input
                        type="number"
                        min="0.01"
                        step="0.01"
                        className="table-input num"
                        value={item.quantity}
                        onChange={(e) => handleItemChange(idx, { quantity: Number(e.target.value) })}
                      />
                    </td>
                    {taxEnabled && (
                      <td>
                        <input
                          type="checkbox"
                          checked={item.is_taxable}
                          onChange={(e) => handleItemChange(idx, { is_taxable: e.target.checked })}
                        />
                      </td>
                    )}
                    <td className="num">
                      <strong>{formatINR(item.amount)}</strong>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="icon-btn"
                        disabled={items.length === 1}
                        onClick={() => handleRemoveItem(idx)}
                        title="Remove Item"
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="invoice-bottom-grid">
            <div className="form-grid">
              <label className="field">
                <span>Notes / Remarks on Invoice</span>
                <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
              </label>
              <label className="field">
                <span>Terms &amp; Conditions</span>
                <textarea rows={2} value={terms} onChange={(e) => setTerms(e.target.value)} />
              </label>
            </div>

            <div className="totals-panel">
              <div className="totals-row">
                <span>Subtotal</span>
                <strong>{formatINR(totals.subtotal)}</strong>
              </div>

              <div className="totals-row">
                <span>Discount</span>
                <div className="btn-row">
                  <select
                    className="select-compact"
                    style={{ width: 80 }}
                    value={discountType}
                    onChange={(e) => setDiscountType(e.target.value as 'flat' | 'percent')}
                  >
                    <option value="flat">₹</option>
                    <option value="percent">%</option>
                  </select>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    style={{ width: 100 }}
                    className="table-input num"
                    value={discountValue}
                    onChange={(e) => setDiscountValue(Number(e.target.value))}
                  />
                </div>
              </div>

              <div className="totals-row">
                <span>Additional Charges (₹)</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  style={{ width: 120 }}
                  className="table-input num"
                  value={additionalCharges}
                  onChange={(e) => setAdditionalCharges(Number(e.target.value))}
                />
              </div>

              <div className="totals-row">
                <label className="checkbox-row" style={{ fontSize: '0.85rem' }}>
                  <input
                    type="checkbox"
                    checked={taxEnabled}
                    onChange={(e) => setTaxEnabled(e.target.checked)}
                  />
                  <span>Apply Tax ({taxLabel})</span>
                </label>
                {taxEnabled ? (
                  <div className="btn-row">
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="0.01"
                      style={{ width: 70 }}
                      className="table-input num"
                      value={taxRate}
                      onChange={(e) => setTaxRate(Number(e.target.value))}
                    />
                    <span>% = {formatINR(totals.tax_amount)}</span>
                  </div>
                ) : (
                  <span className="muted-sm">Non-GST / Off</span>
                )}
              </div>

              <div className="totals-grand">
                <span>Grand Total</span>
                <strong>{formatINR(totals.grand_total)}</strong>
              </div>
            </div>
          </div>
        </section>

        {statusMsg && <div className="alert alert-success">{statusMsg}</div>}
        {error && <div className="alert alert-error">{error}</div>}

        <div className="invoice-bottom-actions">
          <div className="muted-sm">
            माहिती भरल्यानंतर <strong>Tab</strong> ने बटणावर येऊन <strong>Enter</strong> दाबल्यास इनव्हॉइस सेव्ह होऊन A4 प्रिंट प्रिव्ह्यू उघडेल.
          </div>
          <div className="btn-row">
            {onResetNew && (
              <button type="button" className="btn btn-secondary" onClick={onResetNew} title="Clear current form and start a fresh invoice">
                <RotateCcw size={15} /> New / Clear
              </button>
            )}
            <button type="button" className="btn btn-secondary" onClick={() => setPreviewOpen(true)}>
              <Eye size={15} /> Preview Only
            </button>
            {canEdit && (
              <>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => handleSaveDraft(true)}
                  disabled={saving || issuing}
                >
                  <Save size={15} /> {saving ? 'Saving...' : 'Save Draft & Preview A4'}
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleIssueInvoice}
                  disabled={saving || issuing}
                >
                  <Send size={15} /> {issuing ? 'Issuing...' : 'Save & Issue Invoice (Print Preview)'}
                </button>
              </>
            )}
          </div>
        </div>
      </form>

      <QuickCustomerModal
        open={quickCustOpen}
        onClose={() => setQuickCustOpen(false)}
        onCreated={(newCust) => {
          setCustomers((prev) => [newCust, ...prev]);
          setSelectedCustomerId(newCust.id);
        }}
      />

      {activeTenant && (
        <InvoicePreviewModal
          open={previewOpen}
          onClose={() => setPreviewOpen(false)}
          invoice={{
            invoice_number: invoiceNumber,
            status: 'draft',
            invoice_date: invoiceDate,
            due_date: dueDate,
            subtotal: totals.subtotal,
            discount_amount: totals.discount_amount,
            taxable_amount: totals.taxable_amount,
            tax_enabled: taxEnabled,
            tax_label: taxLabel,
            tax_rate: taxRate,
            tax_amount: totals.tax_amount,
            additional_charges: additionalCharges,
            grand_total: totals.grand_total,
            received_amount: 0,
            outstanding_amount: totals.grand_total,
            custom_fields_data: customFieldsData,
            notes,
            terms_and_conditions: terms,
          }}
          items={items}
          tenant={activeTenant}
          customer={selectedCustomer}
          template={selectedTemplate}
          financialYearLabel={activeFinancialYear?.label ?? ''}
        />
      )}

      {/* Subtle hint for saved presets */}
      <div className="muted-sm" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <BookmarkPlus size={14} /> Tip: Configure reusable presets and school-specific rates in Template Designer.
      </div>
    </div>
  );
}
