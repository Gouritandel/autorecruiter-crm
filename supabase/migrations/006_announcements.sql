-- Announcements: admin broadcasts to chosen audiences; team leads post to their own team.
create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  message text not null,
  audience text not null default 'all' check (audience in ('all', 'team_lead', 'recruiter', 'team')),
  team_id uuid null references public.teams(id) on delete cascade,
  created_by uuid null references public.profiles(id) on delete set null,
  created_by_name text not null default '',
  created_by_role text not null default '',
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.announcements enable row level security;

create policy "announcements_admin_all" on public.announcements
  for all using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

create policy "announcements_select_visible" on public.announcements
  for select using (
    is_active = true
    and (
      audience = 'all'
      or (audience = 'team_lead' and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'team_lead'))
      or (audience = 'recruiter' and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'recruiter'))
      or (audience = 'team' and team_id is not null and exists (
        select 1 from public.profiles p
        where p.id = auth.uid()
          and (p.team_id = announcements.team_id
               or (p.role = 'team_lead' and exists (select 1 from public.teams t where t.id = announcements.team_id and t.lead_id = p.id)))
      ))
    )
  );

create policy "announcements_insert_staff" on public.announcements
  for insert with check (
    exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin', 'team_lead'))
  );
