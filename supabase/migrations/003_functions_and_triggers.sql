-- AutoRecruiter CRM — Recruitment Management Portal
-- Migration 003: Postgres RPC Functions & Audit Triggers

create or replace function public.normalize_phone_number(raw_phone text)
returns text
language plpgsql
immutable
as $$
declare
  digits text;
begin
  digits := regexp_replace(coalesce(raw_phone, ''), '[^0-9]', '', 'g');
  if length(digits) = 12 and left(digits, 2) = '91' then
    return substring(digits from 3);
  elsif length(digits) = 11 and left(digits, 1) = '0' then
    return substring(digits from 2);
  end if;
  return digits;
end;
$$;

-- Trigger: Automatically log status and assignment changes on candidate_leads
create or replace function public.on_candidate_lead_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_name text;
  v_actor_role text;
begin
  select full_name, role into v_actor_name, v_actor_role
  from public.profiles where id = auth.uid();

  v_actor_name := coalesce(v_actor_name, 'System');
  v_actor_role := coalesce(v_actor_role, 'system');

  if tg_op = 'UPDATE' then
    new.updated_at := now();

    if new.status is distinct from old.status then
      insert into public.lead_status_history (lead_id, old_status, new_status, remark, changed_by, changed_by_name)
      values (new.id, old.status, new.status, coalesce(new.last_remark, ''), auth.uid(), v_actor_name);

      insert into public.audit_logs (actor_id, actor_name, actor_role, action, entity_type, entity_id, details)
      values (
        auth.uid(), v_actor_name, v_actor_role,
        'LEAD_STATUS_CHANGED', 'candidate_lead', new.id::text,
        jsonb_build_object(
          'candidate_name', new.full_name,
          'old_status', old.status,
          'new_status', new.status,
          'team_id', new.team_id
        )
      );
    end if;

    if new.assigned_to is distinct from old.assigned_to and new.assigned_to is not null then
      new.assigned_at := now();
      insert into public.notifications (user_id, type, title, message, lead_id)
      values (
        new.assigned_to,
        'lead_assigned',
        'New Lead Assigned',
        format('%s (%s, %s) has been assigned to you.', new.full_name, new.preferred_language, new.city),
        new.id
      );
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_candidate_lead_change on public.candidate_leads;
create trigger trg_candidate_lead_change
before update on public.candidate_leads
for each row execute function public.on_candidate_lead_change();

-- RPC: Detect duplicate normalized phones
create or replace function public.detect_duplicate_phones(p_phones text[])
returns table(normalized_phone text, existing_lead_id uuid, existing_name text)
language sql
stable
security definer
set search_path = public
as $$
  select cl.normalized_phone, cl.id, cl.full_name
  from public.candidate_leads cl
  where cl.normalized_phone = any(
    select public.normalize_phone_number(p) from unnest(p_phones) as p
  );
$$;

-- RPC: Language-compatible equal lead distribution (Round-Robin balanced by existing workload)
create or replace function public.distribute_leads_by_language(
  p_team_id uuid,
  p_lead_ids uuid[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_actor_name text;
  v_lead record;
  v_recruiter_ids uuid[];
  v_recruiter_count integer;
  v_idx integer;
  v_assigned_count integer := 0;
  v_unmatched_count integer := 0;
  v_breakdown jsonb := '{}'::jsonb;
  v_target_recruiter uuid;
begin
  select role, full_name into v_role, v_actor_name from public.profiles where id = auth.uid();
  if v_role not in ('admin', 'team_lead') then
    raise exception 'Unauthorized: only Admin or Team Lead can distribute leads';
  end if;
  if v_role = 'team_lead' and not public.is_lead_of_team(p_team_id) then
    raise exception 'Unauthorized: cannot distribute leads for another team';
  end if;

  for v_lead in
    select id, preferred_language
    from public.candidate_leads
    where team_id = p_team_id
      and assigned_to is null
      and (p_lead_ids is null or id = any(p_lead_ids))
    order by preferred_language, created_at
    for update skip locked
  loop
    select array_agg(p.id order by (
      select count(*) from public.candidate_leads cl where cl.assigned_to = p.id
    ) asc, p.id asc)
    into v_recruiter_ids
    from public.profiles p
    where p.team_id = p_team_id
      and p.role = 'recruiter'
      and p.is_active = true
      and exists (
        select 1 from unnest(p.languages) lang
        where lower(trim(lang)) = lower(trim(v_lead.preferred_language))
      );

    v_recruiter_count := coalesce(array_length(v_recruiter_ids, 1), 0);
    if v_recruiter_count = 0 then
      v_unmatched_count := v_unmatched_count + 1;
      continue;
    end if;

    -- Pick the recruiter with lowest current assigned count (re-evaluated each step for exact equality)
    v_target_recruiter := v_recruiter_ids[1];

    update public.candidate_leads
    set assigned_to = v_target_recruiter,
        assigned_at = now()
    where id = v_lead.id and assigned_to is null;

    v_assigned_count := v_assigned_count + 1;
    v_breakdown := jsonb_set(
      v_breakdown,
      array[v_target_recruiter::text],
      to_jsonb(coalesce((v_breakdown->>v_target_recruiter::text)::int, 0) + 1)
    );
  end loop;

  insert into public.audit_logs (actor_id, actor_name, actor_role, action, entity_type, entity_id, details)
  values (
    auth.uid(), coalesce(v_actor_name, 'Team Lead'), coalesce(v_role, 'team_lead'),
    'AUTO_DISTRIBUTE_LEADS', 'team', p_team_id::text,
    jsonb_build_object('assigned_count', v_assigned_count, 'unmatched_count', v_unmatched_count, 'team_id', p_team_id)
  );

  return jsonb_build_object(
    'assigned_count', v_assigned_count,
    'unmatched_count', v_unmatched_count,
    'per_recruiter', v_breakdown
  );
end;
$$;
