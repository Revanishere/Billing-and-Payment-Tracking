# Supabase Cloud Setup Guide

Follow these steps to connect your application to a real Supabase PostgreSQL project.

## 1. Create a Supabase Project
1. Go to [https://supabase.com](https://supabase.com) and create a new project (e.g., `rushiraj-school-billing`).
2. Wait for the PostgreSQL database to finish provisioning.

## 2. Run Database Migrations (In Exact Order)
Open **Supabase Dashboard -> SQL Editor** and run each file in `database/migrations/` sequentially:
1. `database/migrations/001_core_multi_tenant.sql`
2. `database/migrations/002_customers_and_fy.sql`
3. `database/migrations/003_invoices_and_templates.sql`
4. `database/migrations/004_payments_ledger_and_rpcs.sql`
5. `database/migrations/005_rls_policies.sql`

*(Or run `database/schema_all.sql` if setting up a brand-new database in a single execution.)*

## 3. Configure Supabase Storage (Optional for Phase 1, Used for Custom Logos & Backups)
1. In **Storage**, create two private/authenticated buckets:
   - `tenant-assets` (for business logos and signatures)
   - `tenant-backups` (for JSON/Excel backup snapshots)

## 4. Configure Environment Variables
1. Copy `frontend/.env.example` to `frontend/.env`:
   ```env
   VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
   VITE_SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_KEY
   ```
2. Find these values in **Supabase Dashboard -> Project Settings -> API**.

## 5. Authentication Settings
In **Authentication -> Providers -> Email**:
- Ensure **Email** provider is enabled.
- For quick local testing, you may optionally disable "Confirm email" under Email Auth settings (or confirm your email via inbox after signing up).

## 6. Run the Frontend Locally
```bash
cd frontend
npm install
npm run dev
```
Open the URL shown by Vite (typically `http://localhost:5173`), create your account, and complete the 1-step **Organization / School Setup** (e.g., `RushiRaj Multiservices`) to initialize your isolated tenant workspace and `FY 2026-27`.
