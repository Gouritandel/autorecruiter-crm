-- Referral approval workflow: TL/Admin approve or reject personal referrals.
-- Only approved referrals are eligible for the self-referral incentive.
alter table public.candidate_leads
  add column if not exists referral_status text not null default 'pending'
  check (referral_status in ('pending', 'approved', 'rejected'));
