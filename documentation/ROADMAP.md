# Development Roadmap & Phase Verification Gates

## Phase 1: Foundation, Auth, Dashboard & Customer Management (CURRENT)
- **Deliverables**:
  - Multi-Tenant SaaS project structure (`reference/`, `frontend/`, `backend/`, `database/`, `documentation/`, `backups/`).
  - Complete Supabase PostgreSQL schema + RLS policies + transactional RPCs in `database/migrations/`.
  - Supabase Auth (Sign In, Sign Up, Business Workspace Onboarding for RushiRaj Multiservices or new tenants).
  - Financial Year switcher & management (`FY 2026-27` default, plus create/switch FY).
  - Real-time Dashboard connected to Supabase (`total_billed`, `total_received`, `total_outstanding`, `invoice_count`, `customer_count`, recent transactions).
  - Complete Customer Management module: searchable list, add/edit customer modal, auto-generated `CUST-XXXX` IDs, school/UDISE details, opening balance, Marathi/English support.
  - Business Settings preview (branding, logo fallback, tax toggle disabled by default, UPI & bank details).
- **Phase 1 Verification Gate**:
  - TypeScript type-check & production Vite build pass cleanly.
  - Automated unit tests for financial math, FY helpers, and customer validation pass.
  - Supabase schema SQL & RLS verification passes.

---

## Phase 2: Dynamic Invoice Designer & Draft/Issue Engine
- **Deliverables**:
  - `Create New Invoice` full workspace with searchable Customer dropdown + inline "Add New Customer".
  - Editable unlimited dynamic line-item table (`Description`, `Rate`, `Quantity`, `Taxable/Non-Taxable`, `Amount`, `Remarks`).
  - Configurable Discount (flat/%), Additional Charges, and optional Tax (strictly off unless configured).
  - Custom Billing Fields manager & reusable Service Item Presets.
  - Transactional `Save Draft` vs `Issue Invoice` (via `issue_invoice` RPC) + `All Invoices` register (`View`, `Edit Draft`, `Duplicate as Draft`, `Cancel via Credit Note`).

---

## Phase 3: School Timetable, Examination & Affiliation Templates + A4 PDF Generator
- **Deliverables**:
  - Template Selector when selecting a school/customer:
    1. **School Timetable Invoice** (`Year of Timetable`, `Starting Class`, `Ending Class`, `Total Classes`, `Periods/Class`, `Extra Periods`, `Total Periods`)
    2. **School Examination Invoice** (`Examination Name`, `Examination Year`, `Examination Category`, e.g., `NMMS Examination 2026`)
    3. **School Affiliation Fee Invoice** (`School Name`, `Affiliation Type`, `Academic Year`, `Affiliation Fee`, `Additional Charges`)
    4. **General School Service Invoice**
  - Clean A4 Print & Download PDF generator with:
    - RushiRaj Multiservices bell logo & custom colors,
    - Marathi + English Unicode fonts (`Noto Sans Devanagari`),
    - Configurable UPI QR code, bank details, payment instructions, terms, authorized signature,
    - Zero third-party branding.
  - Reference-matched layout once `reference/school-timetable-invoice.png` and `reference/school-examination-invoice.png` are added.

---

## Phase 4: Payment Ledger, Installments & Automatic Accounting Updates
- **Deliverables**:
  - `Record Payment` modal on every issued invoice and customer profile (Full, Partial, Installments, Advance; Cash/UPI/Bank Transfer/Cheque + Txn Ref + Remarks).
  - Printable Payment Receipt PDF.
  - Dedicated **Customer Ledger** page showing Opening Balance, Issued Invoices, Payments, Credit Notes/Adjustments, Current Outstanding, Total Billed, Total Received.
  - Export Customer Statement to **PDF** and **Excel (.xlsx)**.
  - End-to-End Acceptance Test Suite (Customer -> ₹10,000 Invoice -> Issue -> ₹4,000 Payment -> ₹6,000 Outstanding -> ₹6,000 Payment -> Paid -> Multi-device Supabase sync check).

---

## Phase 5: Financial Reports, Backup & Restore
- **Deliverables**:
  - Year-wise Sales Reports, Payment Collection Reports, Outstanding Aging Reports, and Financial Year Comparison.
  - One-click Tenant JSON/Excel Backup export (`backups/` + Supabase Storage) and verified Restore workflow.

---

## Phase 6: Multi-Tenant SaaS & Subscription System
- **Deliverables**:
  - Super-admin Tenant onboarding, role-based access controls (`owner`, `admin`, `accountant`, `viewer`), plan limits/feature flags, and SaaS billing readiness.
