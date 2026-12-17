# Neuro Transformers — Supabase Setup Guide

This application supports two database modes:
1. **Live Supabase Mode** (when `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are set in `.env`)
2. **Local SQLite API Mode** (zero-config Express + `node:sqlite` server in `server/` for immediate local full-stack execution and testing)

## Connecting to Your Supabase Project

1. Create a Supabase project at https://supabase.com/dashboard.
2. Open the **SQL Editor** and run the migrations in order:
   - `supabase/migrations/001_schema.sql`
   - `supabase/migrations/002_rls_policies.sql`
   - `supabase/migrations/003_functions_and_triggers.sql`
3. Create users in **Authentication → Users** (or via Admin invite) and insert matching rows in `public.profiles` with roles `'admin'`, `'team_lead'`, or `'recruiter'`.
4. Copy `.env.example` to `.env` and fill in:
   ```env
   VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
   VITE_SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_KEY
   ```
5. Restart the dev server (`npm run dev`). The header badge will switch from **Local SQLite DB** to **Supabase Live DB**.
