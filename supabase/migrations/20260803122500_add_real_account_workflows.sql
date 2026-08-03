create policy "Users create their own financial accounts"
  on public.financial_accounts for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users update their own financial accounts"
  on public.financial_accounts for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users delete their own financial accounts"
  on public.financial_accounts for delete to authenticated
  using ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.financial_accounts to authenticated;

create or replace function public.pay_recurring_obligation(
  p_obligation_id uuid,
  p_account_id uuid default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_obligation public.recurring_obligations%rowtype;
  v_transaction_id uuid;
  v_account_id uuid;
  v_external_ref text;
  v_next_month date;
  v_next_due date;
begin
  if (select auth.uid()) is null then
    raise exception 'authentication required';
  end if;

  select * into v_obligation
  from public.recurring_obligations
  where id = p_obligation_id
    and user_id = (select auth.uid())
    and status = 'active'
  for update;

  if not found then
    raise exception 'obligation not found';
  end if;

  v_account_id := coalesce(p_account_id, v_obligation.account_id);
  if v_account_id is not null and not exists (
    select 1 from public.financial_accounts
    where id = v_account_id and user_id = (select auth.uid())
  ) then
    raise exception 'account not found';
  end if;

  v_external_ref := format('recurring:%s:%s', v_obligation.id, v_obligation.next_due_date);
  insert into public.transactions (
    user_id, account_id, external_ref, direction, source, amount,
    description, category, occurred_at, pending, metadata
  ) values (
    (select auth.uid()), v_account_id, v_external_ref, 'expense', 'system',
    v_obligation.amount, v_obligation.title, coalesce(v_obligation.category, 'Conta mensal'),
    now(), false, jsonb_build_object('registered_via', 'recurring_payment', 'obligation_id', v_obligation.id)
  )
  on conflict (user_id, external_ref) where external_ref is not null do nothing
  returning id into v_transaction_id;

  if v_transaction_id is null then
    select id into v_transaction_id from public.transactions
    where user_id = (select auth.uid()) and external_ref = v_external_ref;
    return v_transaction_id;
  end if;

  if v_obligation.frequency = 'weekly' then
    v_next_due := v_obligation.next_due_date + 7;
  elsif v_obligation.frequency = 'yearly' then
    v_next_due := (v_obligation.next_due_date + interval '1 year')::date;
  else
    v_next_month := (date_trunc('month', v_obligation.next_due_date) + interval '1 month')::date;
    v_next_due := v_next_month + (
      least(
        extract(day from v_obligation.next_due_date)::integer,
        extract(day from (v_next_month + interval '1 month - 1 day'))::integer
      ) - 1
    );
  end if;

  update public.recurring_obligations
  set next_due_date = v_next_due,
      account_id = v_account_id,
      updated_at = now()
  where id = v_obligation.id;

  return v_transaction_id;
end;
$$;

revoke all on function public.pay_recurring_obligation(uuid, uuid) from public, anon;
grant execute on function public.pay_recurring_obligation(uuid, uuid) to authenticated;
