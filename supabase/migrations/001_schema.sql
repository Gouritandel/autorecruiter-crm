-- AutoRecruiter CRM — Recruitment Management Portal
-- Migration 001: Core Relational Schema (PostgreSQL / Supabase)

create extension if not exists "pgcrypto";

-- 1. Teams
create table if not exists public.teams (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  region text not null default 'Pan India',
  description text not null default '',
  lead_id uuid null,
  daily_target integer not null default 50 check (daily_target >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. User Profiles (linked 1:1 with auth.users)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  email text not null unique,
  phone text not null default '',
  role text not null check (role in ('admin', 'team_lead', 'recruiter')),
  team_id uuid null references public.teams(id) on delete set null,
  languages text[] not null default '{}',
  daily_target integer not null default 20 check (daily_target >= 0),
  weekly_target integer not null default 100 check (weekly_target >= 0),
  monthly_target integer not null default 400 check (monthly_target >= 0),
  is_active boolean not null default true,
  last_active_at timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.teams
  add constraint teams_lead_id_fkey
  foreign key (lead_id) references public.profiles(id) on delete set null;

-- 3. Client Companies
create table if not exists public.client_companies (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  industry text not null,
  contact_person text not null,
  contact_email text not null,
  contact_phone text not null,
  city text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- 4. Job Openings
create table if not exists public.job_openings (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.client_companies(id) on delete cascade,
  title text not null,
  department text not null,
  city text not null,
  required_languages text[] not null default '{}',
  min_education text not null default 'Graduate',
  salary_range text not null,
  positions_total integer not null default 1 check (positions_total > 0),
  positions_filled integer not null default 0 check (positions_filled >= 0),
  status text not null default 'open' check (status in ('open', 'paused', 'closed')),
  created_at timestamptz not null default now()
);

-- 5. Candidate Leads
create table if not exists public.candidate_leads (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  phone text not null,
  normalized_phone text not null unique,
  education text not null default '',
  city text not null default '',
  preferred_language text not null,
  status text not null default 'New Lead' check (
    status in (
      'New Lead',
      'Contacted',
      'Not Reachable',
      'Interested',
      'Not Interested',
      'Follow-up',
      'Interview Scheduled',
      'Selected',
      'Offer Released',
      'Joined',
      'Rejected'
    )
  ),
  team_id uuid null references public.teams(id) on delete set null,
  assigned_to uuid null references public.profiles(id) on delete set null,
  job_opening_id uuid null references public.job_openings(id) on delete set null,
  source_batch text not null default 'Manual Entry',
  last_remark text not null default '',
  last_contacted_at timestamptz null,
  next_follow_up_at timestamptz null,
  assigned_at timestamptz null,
  created_by uuid null references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_leads_assigned_status on public.candidate_leads(assigned_to, status);
create index if not exists idx_leads_team_status on public.candidate_leads(team_id, status);
create index if not exists idx_leads_language on public.candidate_leads(lower(preferred_language));
create index if not exists idx_leads_followup on public.candidate_leads(next_follow_up_at) where next_follow_up_at is not null;

-- 6. Lead Status History (Immutable Audit Trail of Status Changes)
create table if not exists public.lead_status_history (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.candidate_leads(id) on delete cascade,
  old_status text null,
  new_status text not null,
  remark text not null default '',
  changed_by uuid null references public.profiles(id) on delete set null,
  changed_by_name text not null,
  changed_at timestamptz not null default now()
);

create index if not exists idx_status_history_lead on public.lead_status_history(lead_id, changed_at desc);

-- 7. Call Remarks / Activity Notes
create table if not exists public.lead_remarks (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.candidate_leads(id) on delete cascade,
  author_id uuid null references public.profiles(id) on delete set null,
  author_name text not null,
  call_outcome text not null default 'Call Logged',
  remark text not null,
  created_at timestamptz not null default now()
);

-- 8. Follow-up Reminders
create table if not exists public.follow_ups (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.candidate_leads(id) on delete cascade,
  recruiter_id uuid not null references public.profiles(id) on delete cascade,
  scheduled_at timestamptz not null,
  note text not null default '',
  is_completed boolean not null default false,
  completed_at timestamptz null,
  created_at timestamptz not null default now()
);

create index if not exists idx_followups_recruiter on public.follow_ups(recruiter_id, is_completed, scheduled_at);

-- 9. Recruitment Targets
create table if not exists public.recruitment_targets (
  id uuid primary key default gen_random_uuid(),
  scope text not null check (scope in ('global', 'team', 'recruiter')),
  team_id uuid null references public.teams(id) on delete cascade,
  recruiter_id uuid null references public.profiles(id) on delete cascade,
  period text not null check (period in ('daily', 'weekly', 'monthly')),
  calls_target integer not null default 20,
  conversions_target integer not null default 3,
  joined_target integer not null default 1,
  effective_date date not null default current_date,
  updated_by uuid null references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- 10. Notifications
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  type text not null check (type in ('lead_assigned', 'follow_up', 'target', 'system')),
  title text not null,
  message text not null,
  lead_id uuid null references public.candidate_leads(id) on delete set null,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_notifications_user on public.notifications(user_id, is_read, created_at desc);

-- 11. System Audit Logs
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid null references public.profiles(id) on delete set null,
  actor_name text not null,
  actor_role text not null,
  action text not null,
  entity_type text not null,
  entity_id text not null default '',
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_logs_created on public.audit_logs(created_at desc);
