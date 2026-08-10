create table public.financial_audit_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  actor_id uuid,
  entity_type text not null,
  entity_id uuid,
  action text not null check (action in ('created', 'updated', 'deleted')),
  before_data jsonb,
  after_data jsonb,
  occurred_at timestamptz not null default now()
);

create index financial_audit_user_time_idx
  on public.financial_audit_events (user_id, occurred_at desc);

alter table public.financial_audit_events enable row level security;

create policy "Users read own financial history"
  on public.financial_audit_events for select to authenticated
  using ((select auth.uid()) = user_id);

grant select on public.financial_audit_events to authenticated;
revoke insert, update, delete on public.financial_audit_events from anon, authenticated;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create or replace function private.capture_financial_audit()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  old_row jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) else null end;
  new_row jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) else null end;
  owner_id uuid := coalesce((new_row ->> 'user_id')::uuid, (old_row ->> 'user_id')::uuid);
  record_id uuid := coalesce((new_row ->> 'id')::uuid, (old_row ->> 'id')::uuid);
  session_user_id uuid := (select auth.uid());
begin
  if owner_id is null then
    raise exception 'Financial audit requires a row owner';
  end if;

  if session_user_id is not null and session_user_id <> owner_id then
    raise exception 'Financial audit owner mismatch';
  end if;

  insert into public.financial_audit_events (
    user_id, actor_id, entity_type, entity_id, action, before_data, after_data
  ) values (
    owner_id,
    session_user_id,
    tg_table_name,
    record_id,
    case tg_op when 'INSERT' then 'created' when 'UPDATE' then 'updated' else 'deleted' end,
    old_row - 'user_id',
    new_row - 'user_id'
  );

  return coalesce(new, old);
end;
$$;

revoke all on function private.capture_financial_audit() from public, anon, authenticated;

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'transactions', 'financial_accounts', 'financial_goals',
    'recurring_obligations', 'monthly_budgets', 'installment_plans',
    'installments', 'bank_imports', 'income_profiles'
  ] loop
    if to_regclass('public.' || table_name) is not null then
      execute format('drop trigger if exists audit_financial_changes on public.%I', table_name);
      execute format(
        'create trigger audit_financial_changes after insert or update or delete on public.%I for each row execute function private.capture_financial_audit()',
        table_name
      );
    end if;
  end loop;
end;
$$;
