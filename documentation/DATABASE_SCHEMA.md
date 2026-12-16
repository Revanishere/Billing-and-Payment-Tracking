# Database Schema Reference (Supabase PostgreSQL)

All tables live in the `public` schema, use `uuid` primary keys (`gen_random_uuid()`), include `created_at` / `updated_at` timestamps, and enforce **Row Level Security (RLS)** keyed by `tenant_id`.

## Entity Relationship Diagram

```mermaid
erDiagram
    TENANTS ||--o{ TENANT_USERS : "has members"
    TENANTS ||--o{ FINANCIAL_YEARS : "owns"
    TENANTS ||--o{ CUSTOMERS : "owns"
    TENANTS ||--o{ INVOICE_TEMPLATES : "configures"
    TENANTS ||--o{ INVOICES : "issues"
    FINANCIAL_YEARS ||--o{ INVOICES : "scopes"
    CUSTOMERS ||--o{ INVOICES : "billed to"
    INVOICE_TEMPLATES ||--o{ INVOICES : "formats"
    INVOICES ||--o{ INVOICE_ITEMS : "contains"
    INVOICES ||--o{ PAYMENTS : "receives"
    INVOICES ||--o{ CREDIT_NOTES : "adjusted by"
    CUSTOMERS ||--o{ LEDGER_ENTRIES : "tracks balance"
    FINANCIAL_YEARS ||--o{ LEDGER_ENTRIES : "isolates year"
    TENANTS ||--o{ AUDIT_LOGS : "audits"
```

---

## Core Tables (Phase 1 & Full SaaS Foundation)

### 1. `tenants`
Stores each subscribing business/school workspace.
- `id` (`uuid`, PK)
- `name` (`text`) — e.g. `RushiRaj Multiservices`
- `slug` (`text`, unique)
- `logo_url` (`text`, nullable)
- `address`, `phone`, `email`, `website`, `gstin`
- `brand_primary_color` (`text`, default `#1e3a8a`), `brand_accent_color` (`text`, default `#0f766e`)
- `bank_details` (`jsonb`: `bank_name`, `account_name`, `account_number`, `ifsc_code`, `branch`)
- `upi_id` (`text`), `upi_payee_name` (`text`)
- `payment_instructions` (`text`), `terms_and_conditions` (`text`), `authorized_signatory` (`text`)
- `tax_config` (`jsonb`: `enabled`, `tax_label`, `default_rate`, `gst_mode`) — **Tax disabled by default (`enabled: false, default_rate: 0`) unless explicitly configured!**
- `subscription_plan` (`text`: `free | starter | pro | enterprise`), `subscription_status` (`text`)

### 2. `tenant_users`
Maps `auth.users(id)` to `tenants(id)` with RBAC role (`owner | admin | accountant | viewer`).
- Unique constraint on `(tenant_id, user_id)`.

### 3. `financial_years`
Scopes invoice numbering, dashboard totals, and reports per accounting year (April 1 – March 31 in India, or configurable).
- `id` (`uuid`, PK)
- `tenant_id` (`uuid`, FK -> `tenants`)
- `code` (`text`, e.g., `'2026-27'`)
- `label` (`text`, e.g., `'FY 2026-2027'`)
- `start_date` (`date`), `end_date` (`date`)
- `invoice_prefix` (`text`, default `'INV'`)
- `next_invoice_seq` (`integer`, default `1`)
- `is_active` (`boolean`), `is_closed` (`boolean`)
- Unique `(tenant_id, code)`.

### 4. `customers`
Stores schools, institutions, and billing clients.
- `id` (`uuid`, PK)
- `tenant_id` (`uuid`, FK -> `tenants`)
- `customer_code` (`text`, auto-generated per tenant e.g. `CUST-0001`)
- `customer_name` (`text`, required)
- `school_or_organization` (`text`)
- `udise_code` (`text`, optional for schools)
- `contact_person` (`text`)
- `phone` (`text`), `alternate_phone` (`text`), `email` (`text`)
- `address` (`text`), `city` (`text`), `district` (`text`), `state` (`text`), `pincode` (`text`)
- `gstin` (`text`, optional)
- `opening_balance` (`numeric(14,2)`, default `0.00`)
- `notes` (`text`), `is_active` (`boolean`, default `true`)
- Unique `(tenant_id, customer_code)`.

### 5. `custom_billing_fields` & `service_item_presets`
- `custom_billing_fields`: Admin-configurable optional fields (`starting_class`, `ending_class`, `total_classes`, `periods_per_class`, `extra_periods`, `total_periods`, `service_year`, `examination_name`, `examination_year`, `examination_category`, `affiliation_type`, `academic_year`, etc.).
- `service_item_presets`: Reusable billing descriptions/rates (e.g., `School Timetable Design`, `NMMS Examination 2026`, `School Affiliation Fee`).

### 6. `invoice_templates`
Supports the 4 required categories + future custom templates:
1. `school_timetable` — School Timetable Invoice
2. `school_examination` — School Examination Invoice
3. `school_affiliation` — School Affiliation Fee Invoice
4. `general_service` — General School Service Invoice
- Stores `visible_fields` (`jsonb`), `layout_style` (`text`), `color_palette` (`jsonb`), `is_default` (`boolean`).

### 7. `invoices` & `invoice_items`
- `invoices`:
  - `id`, `tenant_id`, `financial_year_id`, `customer_id`, `template_id`
  - `invoice_number` (unique per `(tenant_id, financial_year_id)` once issued; `DRAFT-...` while draft)
  - `status`: `'draft' | 'issued' | 'partial' | 'paid' | 'cancelled'`
  - `invoice_date`, `due_date`
  - `subtotal`, `discount_type`, `discount_value`, `discount_amount`, `taxable_amount`, `tax_rate`, `tax_amount`, `additional_charges`, `grand_total`
  - `received_amount`, `outstanding_amount` (maintained transactionally)
  - `custom_fields_data` (`jsonb`) — stores timetable/exam/affiliation specific fields
  - `template_snapshot` (`jsonb`) & `business_snapshot` (`jsonb`) — guarantees previously issued invoices never change if templates or business profile change
- `invoice_items`:
  - `id`, `tenant_id`, `invoice_id`, `sort_order`
  - `description`, `rate`, `quantity`, `is_taxable`, `amount`, `remarks`, `metadata` (`jsonb`)

### 8. `payments` & `credit_notes`
- `payments`: `payment_number`, `payment_date`, `amount`, `payment_method` (`cash | upi | bank_transfer | cheque`), `transaction_reference`, `remarks`, `is_advance`, optional `invoice_id`.
- `credit_notes`: `credit_note_number`, `issue_date`, `amount`, `reason`, `invoice_id`, `customer_id`.

### 9. `ledger_entries` & `audit_logs`
- `ledger_entries`: Append-only double-entry-style customer statement rows (`entry_date`, `source_type` (`opening_balance | invoice | payment | credit_note | adjustment`), `source_id`, `reference_number`, `description`, `debit`, `credit`).
- `audit_logs`: Immutable change history (`actor_id`, `entity_type`, `entity_id`, `action`, `before_data`, `after_data`, `created_at`).

---

## Transactional PostgreSQL RPC Functions

| RPC Name | Purpose |
| :--- | :--- |
| `create_tenant_workspace(...)` | Atomically creates tenant, owner membership, active FY (`2026-27`), and default 4 templates |
| `get_dashboard_summary(p_tenant_id, p_financial_year_id)` | Aggregates real billed, received, outstanding, overdue, customer count, and recent activity |
| `issue_invoice(p_invoice_id)` | Assigns FY sequence number, snapshots template/business, updates totals, writes ledger debit & audit log |
| `record_payment(...)` | Inserts payment, updates invoice received/outstanding/status, writes ledger credit & audit log |
| `cancel_invoice_with_credit_note(...)` | Creates offsetting credit note, marks invoice cancelled, writes ledger credit & audit log |
| `duplicate_invoice_as_draft(p_invoice_id)` | Clones an existing invoice and its items into a fresh draft |
| `get_customer_ledger(p_tenant_id, p_customer_id, p_financial_year_id)` | Returns carried-forward opening balance, chronological transactions, and closing balance |
