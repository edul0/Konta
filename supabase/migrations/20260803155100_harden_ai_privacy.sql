create table if not exists public.ai_request_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  occurred_at timestamptz not null default now()
);

alter table public.ai_request_events enable row level security;
revoke all on table public.ai_request_events from anon, authenticated;

drop policy if exists "No client access to AI rate events" on public.ai_request_events;
create policy "No client access to AI rate events"
on public.ai_request_events for all to authenticated
using (false) with check (false);

create index if not exists ai_request_events_user_time_idx
on public.ai_request_events (user_id, occurred_at desc);

grant insert, update on table public.user_consents to authenticated;

drop policy if exists "consents_insert_own" on public.user_consents;
create policy "consents_insert_own"
on public.user_consents for insert to authenticated
with check ((select auth.uid()) = user_id);

drop policy if exists "consents_update_own" on public.user_consents;
create policy "consents_update_own"
on public.user_consents for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

create unique index if not exists user_consents_one_active_kind_idx
on public.user_consents (user_id, kind)
where revoked_at is null;
