-- AutoRecruiter CRM — Recruitment Management Portal
-- Migration 004: Client-Wise Teams, 3-Slot Pipeline, 2-Day Carryover & 30-45 Day Payout Vesting

alter table public.teams
  add column if not exists client_id uuid null references public.client_companies(id) on delete set null,
  add column if not exists job_opening_id uuid null references public.job_openings(id) on delete set null,
  add column if not exists daily_recruiter_quota integer not null default 10,
  add column if not exists carryover_days integer not null default 2;

alter table public.profiles
  add column if not exists notice_period_days integer not null default 30 check (notice_period_days between 30 and 45),
  add column if not exists notice_start_date timestamptz not null default now();

alter table public.candidate_leads
  add column if not exists slot text not null default 'unclassified' check (slot in ('unclassified', 'slot1_yes', 'slot2_reason', 'slot3_referral')),
  add column if not exists slot2_reason text not null default '',
  add column if not exists referred_by uuid null references public.profiles(id) on delete set null,
  add column if not exists client_id uuid null references public.client_companies(id) on delete set null,
  add column if not exists carryover_expires_at timestamptz null,
  add column if not exists circulation_count integer not null default 0,
  add column if not exists joined_company_at timestamptz null,
  add column if not exists vesting_days_required integer not null default 30 check (vesting_days_required between 30 and 45);

create table if not exists public.lead_circulations (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.candidate_leads(id) on delete cascade,
  from_team_id uuid null references public.teams(id) on delete set null,
  from_client_id uuid null references public.client_companies(id) on delete set null,
  to_team_id uuid not null references public.teams(id) on delete cascade,
  to_client_id uuid null references public.client_companies(id) on delete set null,
  to_job_id uuid null references public.job_openings(id) on delete set null,
  reason_summary text not null default '',
  circulated_by uuid null references public.profiles(id) on delete set null,
  circulated_by_name text not null default '',
  circulated_at timestamptz not null default now()
);

create table if not exists public.recruiter_earnings (
  id uuid primary key default gen_random_uuid(),
  recruiter_id uuid not null references public.profiles(id) on delete cascade,
  lead_id uuid not null unique references public.candidate_leads(id) on delete cascade,
  client_id uuid null references public.client_companies(id) on delete set null,
  job_opening_id uuid null references public.job_openings(id) on delete set null,
  conversion_type text not null check (conversion_type in ('normal', 'referral')),
  amount integer not null check (amount in (500, 1000)),
  candidate_joined_at timestamptz not null default now(),
  vesting_days_required integer not null default 30 check (vesting_days_required between 30 and 45),
  recruiter_notice_completed boolean not null default false,
  candidate_tenure_completed boolean not null default false,
  status text not null default 'pending_vesting' check (status in ('pending_vesting', 'eligible', 'paid')),
  paid_at timestamptz null,
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.lead_circulations enable row level security;
alter table public.recruiter_earnings enable row level security;

create policy "circulations_admin_lead" on public.lead_circulations
  for all using (public.current_user_role() in ('admin', 'team_lead'));

create policy "earnings_admin_all" on public.recruiter_earnings
  for all using (public.current_user_role() = 'admin')
  with check (public.current_user_role() = 'admin');

create policy "earnings_recruiter_own" on public.recruiter_earnings
  for select using (
    public.current_user_role() = 'recruiter' and recruiter_id = auth.uid()
  );

create policy "earnings_lead_team" on public.recruiter_earnings
  for select using (
    public.current_user_role() = 'team_lead'
    and exists (
      select 1 from public.profiles p
      where p.id = recruiter_id and public.is_lead_of_team(p.team_id)
    )
  );
