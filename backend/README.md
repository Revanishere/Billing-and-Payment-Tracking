# Backend Services & Verification Tools

This directory holds server-side automation, database verification scripts, and (in Phases 4-5) backup/export helpers using the Supabase service/anon client.

## Included Scripts (Phase 1)
- `verify-schema.mjs` — Validates that all SQL migration files (`001`–`006`) and `database/schema_all.sql` define all required multi-tenant tables, RLS policies, and transactional RPCs.
