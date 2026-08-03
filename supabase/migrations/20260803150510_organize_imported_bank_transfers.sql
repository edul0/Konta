create or replace function public.organize_imported_bank_transfers()
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_income public.transactions%rowtype;
  v_expense public.transactions%rowtype;
  v_group_id uuid;
  v_pairs integer := 0;
begin
  if v_user_id is null then raise exception 'authentication required'; end if;

  for v_income in
    select income_entry.*
    from public.transactions income_entry
    where income_entry.user_id = v_user_id
      and income_entry.direction = 'income'
      and income_entry.account_id is not null
      and income_entry.status = 'settled'
      and not income_entry.pending
      and income_entry.movement_type = 'regular'
      and income_entry.description ~* '(open[[:space:]-]?finance|transfer[eê]ncia entre contas)'
    order by income_entry.occurred_at
  loop
    select expense_entry.* into v_expense
    from public.transactions expense_entry
    where expense_entry.user_id = v_user_id
      and expense_entry.direction = 'expense'
      and expense_entry.account_id is not null
      and expense_entry.account_id <> v_income.account_id
      and expense_entry.amount = v_income.amount
      and expense_entry.status = 'settled'
      and not expense_entry.pending
      and expense_entry.movement_type = 'regular'
      and expense_entry.occurred_at between v_income.occurred_at - interval '2 days' and v_income.occurred_at + interval '2 days'
      and expense_entry.description ~* '(pix|transf|open[[:space:]-]?finance)'
    order by abs(extract(epoch from (expense_entry.occurred_at - v_income.occurred_at)))
    limit 1
    for update skip locked;

    if found then
      v_group_id := gen_random_uuid();
      update public.transactions
      set movement_type = 'transfer',
          transfer_group_id = v_group_id,
          category = 'Transferência entre contas',
          metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('auto_paired', true, 'paired_transaction_id', v_expense.id),
          updated_at = now()
      where id = v_income.id and user_id = v_user_id;

      update public.transactions
      set movement_type = 'transfer',
          transfer_group_id = v_group_id,
          category = 'Transferência entre contas',
          metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('auto_paired', true, 'paired_transaction_id', v_income.id),
          updated_at = now()
      where id = v_expense.id and user_id = v_user_id;

      v_pairs := v_pairs + 1;
    end if;
  end loop;

  return v_pairs;
end;
$$;

revoke all on function public.organize_imported_bank_transfers() from public, anon;
grant execute on function public.organize_imported_bank_transfers() to authenticated;
