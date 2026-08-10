create or replace function public.pay_credit_card_statement(
  p_card_account_id uuid,
  p_bank_account_id uuid,
  p_amount numeric,
  p_statement_close date
)
returns uuid
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_payment_group uuid := gen_random_uuid();
  v_card_label text;
  v_bank_label text;
begin
  if v_user_id is null then
    raise exception 'authentication required';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount > 999999999999.99 then
    raise exception 'invalid payment amount';
  end if;
  if p_statement_close is null then
    raise exception 'statement close is required';
  end if;

  select account_label into v_card_label
  from public.financial_accounts
  where id = p_card_account_id and user_id = v_user_id and account_type = 'credit';
  if v_card_label is null then raise exception 'credit card not found'; end if;

  select account_label into v_bank_label
  from public.financial_accounts
  where id = p_bank_account_id and user_id = v_user_id and account_type <> 'credit';
  if v_bank_label is null then raise exception 'bank account not found'; end if;

  insert into public.transactions (
    user_id, account_id, direction, source, amount, description, category,
    occurred_at, pending, status, movement_type, transfer_group_id, metadata
  ) values (
    v_user_id, p_bank_account_id, 'expense', 'manual', round(p_amount, 2),
    'Pagamento de fatura - ' || v_card_label, 'Pagamento de cartão',
    now(), false, 'settled', 'card_payment', v_payment_group,
    jsonb_build_object('card_account_id', p_card_account_id, 'statement_close', p_statement_close, 'counterparty_account', v_card_label)
  );

  insert into public.transactions (
    user_id, account_id, direction, source, amount, description, category,
    occurred_at, pending, status, movement_type, transfer_group_id, metadata
  ) values (
    v_user_id, p_card_account_id, 'income', 'manual', round(p_amount, 2),
    'Fatura paga por ' || v_bank_label, 'Pagamento de cartão',
    now(), false, 'settled', 'card_payment', v_payment_group,
    jsonb_build_object('bank_account_id', p_bank_account_id, 'statement_close', p_statement_close, 'counterparty_account', v_bank_label)
  );

  return v_payment_group;
end;
$$;

revoke all on function public.pay_credit_card_statement(uuid, uuid, numeric, date) from public, anon;
grant execute on function public.pay_credit_card_statement(uuid, uuid, numeric, date) to authenticated;
