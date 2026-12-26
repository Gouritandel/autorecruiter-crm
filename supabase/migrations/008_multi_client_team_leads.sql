create or replace function public.can_access_job(target_job_id uuid, target_client_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    join public.teams t on t.lead_id = p.id
    where p.id = auth.uid()
      and p.role = 'team_lead'
      and p.is_active = true
      and t.is_active = true
      and (t.client_id = target_client_id or t.job_opening_id = target_job_id)
  ) or exists (
    select 1
    from public.profiles p
    join public.teams t on t.id = p.team_id
    where p.id = auth.uid()
      and p.role = 'recruiter'
      and p.is_active = true
      and t.is_active = true
      and (t.client_id = target_client_id or t.job_opening_id = target_job_id)
  );
$$;

drop policy if exists "jobs_staff_read" on public.job_openings;
create policy "jobs_staff_read" on public.job_openings
  for select using (
    (
      public.current_user_role() = 'team_lead'
      and public.can_access_job(id, client_id)
    )
    or (
      public.current_user_role() = 'recruiter'
      and status = 'open'
      and public.can_access_job(id, client_id)
    )
  );

create policy "jobs_team_lead_insert" on public.job_openings
  for insert with check (
    public.current_user_role() = 'team_lead'
    and public.can_access_job(id, client_id)
  );

create policy "jobs_team_lead_update" on public.job_openings
  for update using (
    public.current_user_role() = 'team_lead'
    and public.can_access_job(id, client_id)
  )
  with check (
    public.current_user_role() = 'team_lead'
    and public.can_access_job(id, client_id)
  );

create policy "jobs_team_lead_delete" on public.job_openings
  for delete using (
    public.current_user_role() = 'team_lead'
    and public.can_access_job(id, client_id)
  );
