export type TenantRole = 'owner' | 'admin' | 'accountant' | 'viewer';

export type TemplateCategory =
  | 'school_timetable'
  | 'school_examination'
  | 'school_affiliation'
  | 'general_service';

export type TemplateLayoutStyle = 'classic_memo' | 'modern_saas' | 'minimal_print';

export type InvoiceStatus = 'draft' | 'issued' | 'partial' | 'paid' | 'cancelled';

export type PaymentMethod = 'cash' | 'upi' | 'bank_transfer' | 'cheque';

export interface BankDetails {
  bank_name: string;
  account_name: string;
  account_number: string;
  ifsc_code: string;
  branch: string;
}

export interface TaxConfig {
  enabled: boolean;
  tax_label: string;
  default_rate: number;
  gst_mode: 'exclusive' | 'inclusive';
}

export interface Tenant {
  id: string;
  name: string;
  slug: string;
  tagline: string;
  logo_url: string | null;
  address: string;
  city: string;
  state: string;
  pincode: string;
  phone: string;
  email: string;
  website: string;
  gstin: string;
  brand_primary_color: string;
  brand_accent_color: string;
  bank_details: BankDetails;
  upi_id: string;
  upi_payee_name: string;
  payment_instructions: string;
  terms_and_conditions: string;
  authorized_signatory: string;
  tax_config: TaxConfig;
  subscription_plan: 'free' | 'starter' | 'pro' | 'enterprise';
  subscription_status: 'trialing' | 'active' | 'past_due' | 'cancelled';
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface TenantMembership {
  id: string;
  tenant_id: string;
  user_id: string;
  full_name: string;
  email: string;
  role: TenantRole;
  is_active: boolean;
  tenant: Tenant;
}

export interface FinancialYear {
  id: string;
  tenant_id: string;
  code: string;
  label: string;
  start_date: string;
  end_date: string;
  invoice_prefix: string;
  next_invoice_seq: number;
  is_active: boolean;
  is_closed: boolean;
  created_at: string;
}

export interface Customer {
  id: string;
  tenant_id: string;
  customer_code: string;
  customer_name: string;
  school_or_organization: string;
  udise_code: string;
  contact_person: string;
  phone: string;
  alternate_phone: string;
  email: string;
  address: string;
  city: string;
  district: string;
  state: string;
  pincode: string;
  gstin: string;
  opening_balance: number;
  notes: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface CustomerInput {
  customer_name: string;
  school_or_organization: string;
  udise_code: string;
  contact_person: string;
  phone: string;
  alternate_phone: string;
  email: string;
  address: string;
  city: string;
  district: string;
  state: string;
  pincode: string;
  gstin: string;
  opening_balance: number;
  notes: string;
}

export interface TemplateFieldDef {
  key: string;
  label: string;
  label_mr?: string;
  type: 'text' | 'number' | 'date' | 'select';
  placeholder?: string;
  options?: string[];
  formula?: string;
  required?: boolean;
}

export interface TemplateColumnsConfig {
  description_label: string;
  rate_label: string;
  quantity_label: string;
  amount_label: string;
  show_taxable: boolean;
  show_remarks: boolean;
}

export interface TemplateDefaultItem {
  description: string;
  rate: number;
  quantity: number;
  is_taxable: boolean;
  remarks?: string;
}

export interface TemplateConfig {
  title_en: string;
  title_mr: string;
  subtitle: string;
  show_udise: boolean;
  show_qr: boolean;
  show_bank_details: boolean;
  columns: TemplateColumnsConfig;
  fields: TemplateFieldDef[];
  default_qty_formula?: string;
  default_items: TemplateDefaultItem[];
}

export interface InvoiceTemplate {
  id: string;
  tenant_id: string;
  slug: string;
  name: string;
  category: TemplateCategory;
  description: string;
  visible_fields: string[];
  layout_style: TemplateLayoutStyle;
  color_palette: { primary: string; accent: string };
  config: Partial<TemplateConfig>;
  is_default: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ServiceItemPreset {
  id: string;
  tenant_id: string;
  customer_id: string | null;
  template_category: TemplateCategory | string;
  title: string;
  description: string;
  default_rate: number;
  default_quantity: number;
  is_taxable: boolean;
  is_active: boolean;
  created_at: string;
}

export interface InvoiceItem {
  id?: string;
  invoice_id?: string;
  sort_order: number;
  description: string;
  rate: number;
  quantity: number;
  is_taxable: boolean;
  amount: number;
  remarks: string;
}

export interface Invoice {
  id: string;
  tenant_id: string;
  financial_year_id: string;
  customer_id: string;
  template_id: string | null;
  template_category: TemplateCategory | string;
  invoice_number: string;
  status: InvoiceStatus;
  invoice_date: string;
  due_date: string;
  subtotal: number;
  discount_type: 'flat' | 'percent';
  discount_value: number;
  discount_amount: number;
  taxable_amount: number;
  tax_enabled: boolean;
  tax_label: string;
  tax_rate: number;
  tax_amount: number;
  additional_charges: number;
  grand_total: number;
  received_amount: number;
  outstanding_amount: number;
  custom_fields_data: Record<string, string | number>;
  notes: string;
  terms_and_conditions: string;
  template_snapshot: InvoiceTemplate | null;
  business_snapshot: Tenant | null;
  customer_snapshot: Customer | null;
  issued_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
  // Optional joined fields
  customer?: Customer;
  items?: InvoiceItem[];
}

export interface Payment {
  id: string;
  tenant_id: string;
  financial_year_id: string;
  customer_id: string;
  invoice_id: string | null;
  payment_number: string;
  payment_date: string;
  amount: number;
  payment_method: PaymentMethod;
  transaction_reference: string;
  remarks: string;
  is_advance: boolean;
  created_at: string;
}

export interface LedgerEntry {
  id: string;
  tenant_id: string;
  financial_year_id: string;
  customer_id: string;
  entry_date: string;
  source_type: 'invoice' | 'payment' | 'credit_note' | 'adjustment';
  source_id: string;
  reference_number: string;
  description: string;
  debit: number;
  credit: number;
  created_at: string;
}

export interface CustomerLedgerResult {
  customer: Customer;
  opening_balance: number;
  total_billed: number;
  total_received: number;
  closing_balance: number;
  entries: LedgerEntry[];
}

export interface DashboardSummary {
  total_billed: number;
  total_received: number;
  total_outstanding: number;
  opening_receivables: number;
  issued_count: number;
  draft_count: number;
  overdue_count: number;
  customer_count: number;
}

export interface AuditLog {
  id: string;
  tenant_id: string;
  actor_id: string | null;
  entity_type: string;
  entity_id: string | null;
  action: string;
  summary: string;
  created_at: string;
}

export type BackupType = 'manual_cloud' | 'auto_daily' | 'pre_restore_safety';

export interface BackupRecordCounts {
  financial_years: number;
  customers: number;
  custom_billing_fields: number;
  service_item_presets: number;
  invoice_templates: number;
  invoices: number;
  invoice_items: number;
  payments: number;
  credit_notes: number;
  ledger_entries: number;
}

export interface BackupBundle {
  schema_version: string;
  tenant_id: string;
  tenant_name: string;
  exported_at: string;
  checksum_sha256: string;
  record_counts: BackupRecordCounts;
  tables: {
    tenants: Record<string, unknown>[];
    tenant_counters: Record<string, unknown>[];
    financial_years: Record<string, unknown>[];
    customers: Record<string, unknown>[];
    custom_billing_fields: Record<string, unknown>[];
    service_item_presets: Record<string, unknown>[];
    invoice_templates: Record<string, unknown>[];
    invoices: Record<string, unknown>[];
    invoice_items: Record<string, unknown>[];
    payments: Record<string, unknown>[];
    credit_notes: Record<string, unknown>[];
    ledger_entries: Record<string, unknown>[];
  };
}

export interface TenantBackup {
  id: string;
  tenant_id: string;
  backup_type: BackupType;
  backup_date: string;
  schema_version: string;
  checksum_sha256: string;
  size_bytes: number;
  record_counts: BackupRecordCounts;
  payload?: BackupBundle;
  notes: string;
  created_by: string | null;
  created_at: string;
}
