create table public.category_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  pattern text not null check (char_length(btrim(pattern)) between 2 and 80),
  category text not null check (char_length(btrim(category)) between 1 and 80),
  priority smallint not null default 100 check (priority between 0 and 1000),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index category_rules_user_pattern_unique
  on public.category_rules (user_id, lower(btrim(pattern)));
create index category_rules_user_active_priority_idx
  on public.category_rules (user_id, active, priority desc);

alter table public.category_rules enable row level security;

create policy "category_rules_select_own"
  on public.category_rules for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "category_rules_insert_own"
  on public.category_rules for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "category_rules_update_own"
  on public.category_rules for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "category_rules_delete_own"
  on public.category_rules for delete to authenticated
  using ((select auth.uid()) = user_id);

revoke all on table public.category_rules from anon;
grant select, insert, update, delete on table public.category_rules to authenticated;
alter publication supabase_realtime add table public.category_rules;

create or replace function public.apply_category_rules()
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_changed integer := 0;
begin
  if v_user_id is null then
    raise exception 'authentication required';
  end if;

  update public.transactions as transaction
  set category = (
        select rule.category
        from public.category_rules as rule
        where rule.user_id = v_user_id
          and rule.active
          and position(lower(btrim(rule.pattern)) in lower(transaction.description)) > 0
        order by rule.priority desc, char_length(btrim(rule.pattern)) desc, rule.created_at, rule.id
        limit 1
      ),
      updated_at = now()
  where transaction.user_id = v_user_id
    and coalesce(transaction.movement_type, 'regular') <> 'transfer'
    and coalesce(transaction.status, 'settled') <> 'cancelled'
    and exists (
      select 1 from public.category_rules as rule
      where rule.user_id = v_user_id
        and rule.active
        and position(lower(btrim(rule.pattern)) in lower(transaction.description)) > 0
    )
    and transaction.category is distinct from (
      select rule.category
      from public.category_rules as rule
      where rule.user_id = v_user_id
        and rule.active
        and position(lower(btrim(rule.pattern)) in lower(transaction.description)) > 0
      order by rule.priority desc, char_length(btrim(rule.pattern)) desc, rule.created_at, rule.id
      limit 1
    );

  get diagnostics v_changed = row_count;
  return v_changed;
end;
$$;

revoke all on function public.apply_category_rules() from public, anon;
grant execute on function public.apply_category_rules() to authenticated;
