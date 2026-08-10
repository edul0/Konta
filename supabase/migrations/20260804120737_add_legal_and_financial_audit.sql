create table public.legal_acceptances (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  terms_version text not null,
  privacy_version text not null,
  source text not null default 'web' check (source in ('web', 'android', 'ios')),
  accepted_at timestamptz not null default now(),
  unique (user_id, terms_version, privacy_version)
);

create index legal_acceptances_user_time_idx on public.legal_acceptances (user_id, accepted_at desc);
alter table public.legal_acceptances enable row level security;
create policy "Users read own legal acceptances" on public.legal_acceptances
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Users record own legal acceptances" on public.legal_acceptances
  for insert to authenticated with check ((select auth.uid()) = user_id);
grant select, insert on public.legal_acceptances to authenticated;
