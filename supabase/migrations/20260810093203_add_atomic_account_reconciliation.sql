create or replace function public.reconcile_financial_account(
  p_account_id uuid,
  p_informed_balance numeric,
  p_note text default null
)
returns table(previous_balance numeric, informed_balance numeric, difference numeric, reconciled_at timestamptz)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_account public.financial_accounts%rowtype;
  v_calculated_balance numeric;
  v_reconciled_at timestamptz := now();
begin
  if v_user_id is null then raise exception 'authentication required'; end if;
  if p_informed_balance is null then raise exception 'informed balance required'; end if;
  if char_length(coalesce(p_note, '')) > 240 then raise exception 'note too long'; end if;

  select * into v_account
  from public.financial_accounts
  where id = p_account_id and user_id = v_user_id and account_type <> 'credit'
  for update;
  if not found then raise exception 'account not found'; end if;

  select v_account.current_balance + coalesce(sum(
    case when transaction.direction = 'income' then transaction.amount else -transaction.amount end
  ), 0)
  into v_calculated_balance
  from public.transactions transaction
  where transaction.user_id = v_user_id
    and transaction.account_id = p_account_id
    and transaction.status = 'settled'
    and not transaction.pending
    and transaction.status <> 'cancelled'
    and transaction.occurred_at > v_account.balance_updated_at;

  update public.financial_accounts
  set current_balance = p_informed_balance,
      balance_updated_at = v_reconciled_at,
      updated_at = v_reconciled_at
  where id = p_account_id and user_id = v_user_id;

  insert into public.account_reconciliations (
    user_id, account_id, previous_balance, informed_balance, difference, reconciled_at, note
  ) values (
    v_user_id, p_account_id, v_calculated_balance, p_informed_balance,
    p_informed_balance - v_calculated_balance, v_reconciled_at,
    nullif(trim(coalesce(p_note, '')), '')
  );

  return query select v_calculated_balance, p_informed_balance,
    p_informed_balance - v_calculated_balance, v_reconciled_at;
end;
$$;

revoke all on function public.reconcile_financial_account(uuid, numeric, text) from public, anon;
grant execute on function public.reconcile_financial_account(uuid, numeric, text) to authenticated;
