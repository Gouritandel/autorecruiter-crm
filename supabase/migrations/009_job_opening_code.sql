alter table public.job_openings
  add column if not exists job_code text;

update public.job_openings
set job_code = 'AR-JOB-' || upper(substr(replace(id::text, '-', ''), 1, 16))
where job_code is null or job_code = '';

alter table public.job_openings
  alter column job_code set default (
    'AR-JOB-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16))
  ),
  alter column job_code set not null;

create unique index if not exists idx_job_openings_job_code
  on public.job_openings(job_code);
