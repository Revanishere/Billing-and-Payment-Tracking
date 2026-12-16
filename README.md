# School Bill & Payment Management SaaS — RushiRaj Multiservices

Multi-Tenant Cloud Billing, Dynamic Invoice Generator, Payment Tracking, Customer Ledger, and Financial Year Accounting built on **React + TypeScript + Supabase PostgreSQL (RLS)**.

## Workspace Layout
- `reference/` — Place `school-timetable-invoice.png`, `school-examination-invoice.png`, and `rushiraj-logo.png` here.
- `frontend/` — Vite + React + TypeScript application.
- `backend/` — Database verification and server-side automation scripts.
- `database/` — Supabase PostgreSQL migrations (`migrations/001`–`006`) and combined `schema_all.sql`.
- `documentation/` — `ARCHITECTURE.md`, `DATABASE_SCHEMA.md`, `ROADMAP.md`, and `SUPABASE_SETUP.md`.
- `backups/` — Local tenant backup exports.

## Quick Start (Phase 1)
1. Follow `documentation/SUPABASE_SETUP.md` to run `database/schema_all.sql` in Supabase and create `frontend/.env`.
2. Run the frontend:
   ```bash
   cd frontend
   npm install
   npm run dev
   ```
3. Run tests & verification:
   ```bash
   node backend/verify-schema.mjs
   cd frontend && npm test && npm run build
   ```
