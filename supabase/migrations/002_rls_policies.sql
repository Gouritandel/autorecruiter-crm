-- AutoRecruiter CRM — Recruitment Management Portal
-- Migration 002: Role-Based Row Level Security (RLS) Policies

-- Helper security-definer functions to avoid recursive RLS lookups
create or replace function public.current_user_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid() and is_active = true;
$$;

create or replace function public.current_user_team_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select team_id from public.profiles where id = auth.uid();
$$;

create or replace function public.is_lead_of_team(target_team_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.teams
    where id = target_team_id and lead_id = auth.uid()
  );
$$;

-- Enable RLS on all tables
alter table public.teams enable row level security;
alter table public.profiles enable row level security;
alter table public.client_companies enable row level security;
alter table public.job_openings enable row level security;
alter table public.candidate_leads enable row level security;
alter table public.lead_status_history enable row level security;
alter table public.lead_remarks enable row level security;
alter table public.follow_ups enable row level security;
alter table public.recruitment_targets enable row level security;
alter table public.notifications enable row level security;
alter table public.audit_logs enable row level security;

-- TEAMS
create policy "teams_admin_all" on public.teams
  for all using (public.current_user_role() = 'admin')
  with check (public.current_user_role() = 'admin');

create policy "teams_lead_read_own" on public.teams
  for select using (
    public.current_user_role() = 'team_lead' and lead_id = auth.uid()
  );

create policy "teams_lead_update_own" on public.teams
  for update using (
    public.current_user_role() = 'team_lead' and lead_id = auth.uid()
  )
  with check (
    public.current_user_role() = 'team_lead' and lead_id = auth.uid()
  );

create policy "teams_recruiter_read_own" on public.teams
  for select using (
    public.current_user_role() = 'recruiter' and id = public.current_user_team_id()
  );

-- PROFILES
create policy "profiles_admin_all" on public.profiles
  for all using (public.current_user_role() = 'admin')
  with check (public.current_user_role() = 'admin');

create policy "profiles_self_read" on public.profiles
  for select using (id = auth.uid());

create policy "profiles_lead_read_team" on public.profiles
  for select using (
    public.current_user_role() = 'team_lead'
    and (id = auth.uid() or public.is_lead_of_team(team_id))
  );

create policy "profiles_lead_update_team_recruiters" on public.profiles
  for update using (
    public.current_user_role() = 'team_lead'
    and role = 'recruiter'
    and public.is_lead_of_team(team_id)
  )
  with check (
    public.current_user_role() = 'team_lead'
    and role = 'recruiter'
    and public.is_lead_of_team(team_id)
  );

-- CLIENT COMPANIES & JOB OPENINGS (Read for active staff, Manage for Admin)
create policy "clients_admin_all" on public.client_companies
  for all using (public.current_user_role() = 'admin')
  with check (public.current_user_role() = 'admin');

create policy "clients_staff_read" on public.client_companies
  for select using (public.current_user_role() in ('team_lead', 'recruiter'));

create policy "jobs_admin_all" on public.job_openings
  for all using (public.current_user_role() = 'admin')
  with check (public.current_user_role() = 'admin');

create policy "jobs_staff_read" on public.job_openings
  for select using (public.current_user_role() in ('team_lead', 'recruiter'));

-- CANDIDATE LEADS (Strict isolation: Recruiter sees ONLY assigned_to = auth.uid(), zero DELETE)
create policy "leads_admin_all" on public.candidate_leads
  for all using (public.current_user_role() = 'admin')
  with check (public.current_user_role() = 'admin');

create policy "leads_team_lead_select" on public.candidate_leads
  for select using (
    public.current_user_role() = 'team_lead'
    and public.is_lead_of_team(team_id)
  );

create policy "leads_team_lead_insert" on public.candidate_leads
  for insert with check (
    public.current_user_role() = 'team_lead'
    and public.is_lead_of_team(team_id)
  );

create policy "leads_team_lead_update" on public.candidate_leads
  for update using (
    public.current_user_role() = 'team_lead'
    and public.is_lead_of_team(team_id)
  )
  with check (
    public.current_user_role() = 'team_lead'
    and public.is_lead_of_team(team_id)
  );

create policy "leads_recruiter_select_own" on public.candidate_leads
  for select using (
    public.current_user_role() = 'recruiter'
    and assigned_to = auth.uid()
  );

create policy "leads_recruiter_update_own" on public.candidate_leads
  for update using (
    public.current_user_role() = 'recruiter'
    and assigned_to = auth.uid()
  )
  with check (
    public.current_user_role() = 'recruiter'
    and assigned_to = auth.uid()
  );

-- LEAD STATUS HISTORY
create policy "history_admin_read" on public.lead_status_history
  for select using (public.current_user_role() = 'admin');

create policy "history_lead_read" on public.lead_status_history
  for select using (
    public.current_user_role() = 'team_lead'
    and exists (
      select 1 from public.candidate_leads l
      where l.id = lead_id and public.is_lead_of_team(l.team_id)
    )
  );

create policy "history_recruiter_read" on public.lead_status_history
  for select using (
    public.current_user_role() = 'recruiter'
    and exists (
      select 1 from public.candidate_leads l
      where l.id = lead_id and l.assigned_to = auth.uid()
    )
  );

create policy "history_staff_insert" on public.lead_status_history
  for insert with check (
    public.current_user_role() in ('admin', 'team_lead', 'recruiter')
  );

-- LEAD REMARKS
create policy "remarks_admin_all" on public.lead_remarks
  for all using (public.current_user_role() = 'admin');

create policy "remarks_lead_read" on public.lead_remarks
  for select using (
    public.current_user_role() = 'team_lead'
    and exists (
      select 1 from public.candidate_leads l
      where l.id = lead_id and public.is_lead_of_team(l.team_id)
    )
  );

create policy "remarks_recruiter_own" on public.lead_remarks
  for all using (
    public.current_user_role() = 'recruiter'
    and exists (
      select 1 from public.candidate_leads l
      where l.id = lead_id and l.assigned_to = auth.uid()
    )
  )
  with check (
    public.current_user_role() = 'recruiter'
    and author_id = auth.uid()
    and exists (
      select 1 from public.candidate_leads l
      where l.id = lead_id and l.assigned_to = auth.uid()
    )
  );

-- FOLLOW UPS
create policy "followups_admin_all" on public.follow_ups
  for all using (public.current_user_role() = 'admin');

create policy "followups_lead_read" on public.follow_ups
  for select using (
    public.current_user_role() = 'team_lead'
    and exists (
      select 1 from public.candidate_leads l
      where l.id = lead_id and public.is_lead_of_team(l.team_id)
    )
  );

create policy "followups_recruiter_own" on public.follow_ups
  for all using (
    public.current_user_role() = 'recruiter'
    and recruiter_id = auth.uid()
  )
  with check (
    public.current_user_role() = 'recruiter'
    and recruiter_id = auth.uid()
  );

-- RECRUITMENT TARGETS
create policy "targets_admin_all" on public.recruitment_targets
  for all using (public.current_user_role() = 'admin')
  with check (public.current_user_role() = 'admin');

create policy "targets_lead_team" on public.recruitment_targets
  for all using (
    public.current_user_role() = 'team_lead'
    and public.is_lead_of_team(team_id)
  )
  with check (
    public.current_user_role() = 'team_lead'
    and public.is_lead_of_team(team_id)
  );

create policy "targets_recruiter_read" on public.recruitment_targets
  for select using (
    public.current_user_role() = 'recruiter'
    and (recruiter_id = auth.uid() or team_id = public.current_user_team_id() or scope = 'global')
  );

-- NOTIFICATIONS
create policy "notifications_own" on public.notifications
  for all using (user_id = auth.uid())
  with check (user_id = auth.uid() or public.current_user_role() in ('admin', 'team_lead'));

-- AUDIT LOGS (Admin reads all, Team Lead reads own team / self, Recruiter cannot browse others)
create policy "audit_admin_read" on public.audit_logs
  for select using (public.current_user_role() = 'admin');

create policy "audit_lead_read" on public.audit_logs
  for select using (
    public.current_user_role() = 'team_lead'
    and (
      actor_id = auth.uid()
      or (details->>'team_id')::uuid in (select id from public.teams where lead_id = auth.uid())
    )
  );

create policy "audit_insert_authenticated" on public.audit_logs
  for insert with check (auth.uid() is not null);
