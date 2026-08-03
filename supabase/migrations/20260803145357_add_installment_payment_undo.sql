create or replace function public.set_installment_payment_status(
  p_installment_id uuid,
  p_paid boolean
)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_installment public.installments%rowtype;
  v_all_paid boolean;
begin
  if v_user_id is null then raise exception 'authentication required'; end if;

  select * into v_installment
  from public.installments
  where id = p_installment_id and user_id = v_user_id
  for update;

  if not found then raise exception 'installment not found'; end if;

  if p_paid then
    update public.installments
    set status = 'paid', paid_at = coalesce(paid_at, now()), updated_at = now()
    where id = v_installment.id and user_id = v_user_id;
  else
    update public.installments
    set status = 'pending', paid_at = null, transaction_id = null, updated_at = now()
    where id = v_installment.id and user_id = v_user_id;

    if v_installment.transaction_id is not null then
      delete from public.transactions
      where id = v_installment.transaction_id and user_id = v_user_id;
    end if;
  end if;

  select coalesce(bool_and(status = 'paid'), false) into v_all_paid
  from public.installments
  where plan_id = v_installment.plan_id and user_id = v_user_id and status <> 'cancelled';

  update public.installment_plans
  set status = case when v_all_paid then 'completed' else 'active' end,
      updated_at = now()
  where id = v_installment.plan_id and user_id = v_user_id;

  return case when p_paid then 'paid' else 'pending' end;
end;
$$;

revoke all on function public.set_installment_payment_status(uuid, boolean) from public, anon;
grant execute on function public.set_installment_payment_status(uuid, boolean) to authenticated;
