begin;

create table if not exists public.nth_cms_account_state (
  site text primary key,
  revision uuid not null,
  accounts jsonb not null check (jsonb_typeof(accounts) = 'array'),
  audit jsonb not null check (jsonb_typeof(audit) = 'array')
);

create table if not exists public.nth_cms_login_limit (
  site text not null,
  bucket text not null,
  expires_at timestamptz not null,
  attempts integer not null,
  primary key (site, bucket)
);

alter table public.nth_cms_account_state enable row level security;
alter table public.nth_cms_login_limit enable row level security;
revoke all on table public.nth_cms_account_state, public.nth_cms_login_limit from public, anon, authenticated, service_role;
grant select, insert, update on table public.nth_cms_account_state to service_role;
grant select, insert, update, delete on table public.nth_cms_login_limit to service_role;

create or replace function public.nth_cms_allow_login(p_site text, p_key text)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  current_timepoint timestamptz := statement_timestamp();
  count_attempts integer;
begin
  insert into public.nth_cms_login_limit as limits (site, bucket, expires_at, attempts)
  values (p_site, 'site', current_timepoint + interval '1 minute', 1)
  on conflict (site, bucket) do update set
    expires_at = case when limits.expires_at <= current_timepoint then excluded.expires_at else limits.expires_at end,
    attempts = case when limits.expires_at <= current_timepoint then 1 else least(limits.attempts + 1, 121) end
  returning attempts into count_attempts;
  if count_attempts > 120 then return false; end if;

  delete from public.nth_cms_login_limit where site = p_site and expires_at <= current_timepoint;
  insert into public.nth_cms_login_limit as limits (site, bucket, expires_at, attempts)
  values (p_site, p_key, current_timepoint + interval '10 minutes', 1)
  on conflict (site, bucket) do update set attempts = least(limits.attempts + 1, 13)
  returning attempts into count_attempts;
  return count_attempts <= 12;
end;
$$;

revoke all on function public.nth_cms_allow_login(text, text) from public, anon, authenticated;
grant execute on function public.nth_cms_allow_login(text, text) to service_role;

commit;
