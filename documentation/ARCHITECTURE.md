# System Architecture — School Bill & Payment Management SaaS

## 1. Architectural Overview

This application is a **Multi-Tenant Cloud SaaS** built for **RushiRaj Multiservices** (and future tenant schools/service businesses) to manage customers, dynamic school service invoices (Timetable, Examination, Affiliation, General Services), payments, customer ledgers, financial year accounting, and print-ready bilingual (Marathi + English) A4 PDFs.

### Core Technology Stack
- **Frontend**: React + TypeScript + Vite (`frontend/`), responsive across Desktop, Tablet, and Mobile.
- **Database & Auth**: **Supabase PostgreSQL 15+** with **Row Level Security (RLS)**, **Supabase Auth**, and **Supabase Storage**.
- **Transactional Integrity**: PostgreSQL Stored Procedures (`SECURITY INVOKER` / guarded `SECURITY DEFINER` RPCs) execute invoice issuance, payment allocation, credit notes, and ledger updates atomically inside a single database transaction.
- **Backend & Automation (`backend/`)**: Node.js/TypeScript CLI & verification utilities, database migration/check scripts, and export/backup helpers.
- **PDF & Unicode Rendering**: Browser-native print-to-PDF / `@react-pdf` / Noto Sans Devanagari + Noto Sans Unicode font pipeline so Marathi (Devanagari) and English text render cleanly without glyph corruption.

---

## 2. Multi-Tenant SaaS Isolation Model

Every business/organization is a **Tenant** (`tenants` table).

```
auth.users (Supabase Auth)
   └──< tenant_users (user_id, tenant_id, role: owner | admin | accountant | viewer)
           └──> tenants (id, business_name, logo_url, brand_colors, upi_id, bank_details, tax_config, subscription_plan)
                   ├──< financial_years (id, tenant_id, code e.g. '2026-27', start_date, end_date, is_active)
                   ├──< customers (id, tenant_id, customer_code, name, school_name, phone, email, address, gstin, ...)
                   ├──< invoice_templates (id, tenant_id, slug, category, schema_fields, layout_config, is_default)
                   ├──< invoices (id, tenant_id, financial_year_id, customer_id, template_id, status, totals...)
                   ├──< invoice_items (id, tenant_id, invoice_id, description, rate, qty, taxable, amount, metadata)
                   ├──< payments (id, tenant_id, financial_year_id, customer_id, invoice_id, method, amount, ...)
                   ├──< credit_notes (id, tenant_id, financial_year_id, customer_id, invoice_id, amount, reason)
                   ├──< ledger_entries (id, tenant_id, financial_year_id, customer_id, source_type, debit, credit, ...)
                   └──< audit_logs (id, tenant_id, actor_id, entity_type, entity_id, action, before_data, after_data)
```

### Tenant Security Guarantees
1. **Row Level Security (RLS)** is enabled on **every** tenant-owned table.
2. Helper SQL function `public.is_tenant_member(p_tenant_id uuid)` verifies `auth.uid()` belongs to `tenant_users` for that `tenant_id` with `is_active = true`.
3. Role checks (`owner`, `admin`, `accountant`, `viewer`) enforce write vs read-only permissions.
4. **No cross-tenant leakage**: Queries without membership return zero rows at the PostgreSQL engine level.

---

## 3. Single Source of Truth & Transactional Data Flow

### Rule: Draft vs Issued Invoices
- **Draft (`status = 'draft'`)**: Saved in `invoices` and `invoice_items`, **never** creates `ledger_entries`, **never** increments dashboard receivables, and **never** consumes a final issued sequence if kept in draft numbering (`DRAFT-...`) until issued.
- **Issue Invoice (`issue_invoice` RPC)**:
  Inside one PostgreSQL transaction:
  1. Lock the financial year & tenant sequence row (`FOR UPDATE`).
  2. Assign permanent year-wise invoice number (e.g., `INV/2026-27/0001`).
  3. Snapshot `template_snapshot` and `business_snapshot` onto the invoice so future template edits **never** mutate historical issued invoices.
  4. Recompute and validate `subtotal`, `discount_amount`, `taxable_amount`, `tax_amount`, `additional_charges`, and `grand_total` server-side from `invoice_items`.
  5. Update `invoices.status = 'issued'`, `outstanding_amount = grand_total`, `received_amount = 0`.
  6. Insert a debit row in `ledger_entries` (`source_type = 'invoice'`, `debit = grand_total`, `credit = 0`).
  7. Insert an immutable `audit_logs` record.

### Rule: Payment Recording (`record_payment` RPC)
- Generating an invoice **never** marks money as received.
- Recording a payment executes atomically:
  1. Validate `amount > 0` and lock target invoice (if linked) or customer advance balance.
  2. Insert into `payments` (date, method: `cash | upi | bank_transfer | cheque`, reference_no, remarks, `is_advance`).
  3. Update `invoices.received_amount`, `invoices.outstanding_amount`, and `invoices.status` (`issued` -> `partial` -> `paid`).
  4. Insert a credit row in `ledger_entries` (`source_type = 'payment'`, `debit = 0`, `credit = amount`).
  5. Insert an immutable `audit_logs` record.

### Rule: Immutability of Issued Invoices
- Once `status != 'draft'`, direct destructive updates or deletes on financial totals are blocked by database triggers and RLS.
- Adjustments or cancellations must go through `cancel_invoice` / `create_credit_note`, writing an offsetting `credit_notes` row + `ledger_entries` credit + `audit_logs` entry.

---

## 4. Financial Year Isolation

- Every `invoices`, `payments`, `credit_notes`, and `ledger_entries` record references a `financial_year_id`.
- Invoice numbering counters are scoped per `(tenant_id, financial_year_id)`.
- Dashboard summaries, sales reports, and payment collections filter strictly by `financial_year_id` (with a dedicated comparison query for multi-year analytics).
- Customer Ledger computes:
  - **Previous Financial Year(s) Carried-Forward Opening Balance** (sum of prior FY debits minus credits),
  - **Current FY Transactions** (invoices, payments, credit notes),
  - **Closing Outstanding Balance**.

---

## 5. Responsive & Bilingual UI Architecture

- **Desktop / Tablet / Mobile**: Adaptive sidebar + top financial-year & tenant switcher + responsive card/table views.
- **Marathi + English Support**: UTF-8 throughout PostgreSQL, React UI, Excel (XLSX/CSV with BOM), and A4 Print/PDF templates using `Noto Sans Devanagari` + `Inter`.
- **Logo Handling**: Resolves tenant `logo_url` from Supabase Storage -> falls back to `/rushiraj-logo.png` in `public/` if supplied -> falls back to `/rushiraj-logo-placeholder.svg` (RushiRaj Multiservices bell emblem).
