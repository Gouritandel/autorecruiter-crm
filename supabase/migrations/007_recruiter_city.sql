alter table public.profiles
  add column if not exists city text not null default '',
  add column if not exists region text not null default '';
