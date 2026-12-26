alter table public.job_openings
  alter column job_code drop default;

drop index if exists public.idx_job_openings_job_code;
create unique index idx_job_openings_job_code
  on public.job_openings (upper(job_code));

alter table public.candidate_leads
  add column if not exists external_candidate_id text not null default '',
  add column if not exists ai_call_details jsonb not null default '{}'::jsonb;
