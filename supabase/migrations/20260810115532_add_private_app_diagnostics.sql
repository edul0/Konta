alter table public.bank_imports
  add column if not exists institution_name text,
  add column if not exists account_label text,
  add column if not exists period_start date,
  add column if not exists period_end date,
  add column if not exists incoming_rows integer not null default 0 check (incoming_rows >= 0),
  add column if not exists outgoing_rows integer not null default 0 check (outgoing_rows >= 0),
  add column if not exists incoming_total numeric(18,2) not null default 0 check (incoming_total >= 0),
  add column if not exists outgoing_total numeric(18,2) not null default 0 check (outgoing_total >= 0),
  add column if not exists organized_transfer_pairs integer not null default 0 check (organized_transfer_pairs >= 0),
  add column if not exists warnings jsonb not null default '[]'::jsonb check (jsonb_typeof(warnings) = 'array');

create table if not exists public.app_error_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  error_code text not null check (error_code ~ '^[A-Z0-9_]{3,64}$'),
  area text not null check (char_length(area) between 2 and 64),
  platform text not null check (platform in ('web', 'android', 'ios')),
  app_version text not null check (char_length(app_version) between 1 and 40),
  context jsonb not null default '{}'::jsonb check (jsonb_typeof(context) = 'object' and pg_column_size(context) <= 2048),
  occurred_at timestamptz not null default now()
);

create index if not exists app_error_events_user_occurred_idx
  on public.app_error_events (user_id, occurred_at desc);
create index if not exists app_error_events_code_occurred_idx
  on public.app_error_events (error_code, occurred_at desc);

alter table public.app_error_events enable row level security;

create policy "app_error_events_insert_own"
  on public.app_error_events for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "app_error_events_select_own"
  on public.app_error_events for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "app_error_events_delete_own"
  on public.app_error_events for delete to authenticated
  using ((select auth.uid()) = user_id);

revoke all on table public.app_error_events from anon;
grant select, insert, delete on table public.app_error_events to authenticated;
